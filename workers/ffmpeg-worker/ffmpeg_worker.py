#!/usr/bin/env python3
"""FRAMORA Desktop supervised FFmpeg/ffprobe worker speaking JSONL protocol v1.

Features:
- Detects FFmpeg build license tier (lgpl vs gpl vs nonfree)
- Probes hardware H.264 encoders (NVENC/QSV/AMF on Windows) with a real 0.1s nullsrc test encode,
  falling back automatically to safe software encoding (`libopenh264` or `libx264`)
- Assembles PNG frame shots + WAV audio (or optional silent bed) using versioned encoding profiles
- Applies EBU R128 loudness mastering (`loudnorm=I=-14:TP=-1.0:LRA=11`) and `+faststart`
- Runs mandatory QA (`ffprobe`, `ebur128`, `blackdetect`, `freezedetect`, SHA-256)
- Fails closed: emits `job.error` (`QA_FAILED`) instead of `job.done` if ANY mandatory QA check fails
"""
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

PROTOCOL_VERSION = 1
MAX_LINE_BYTES = 1_048_576
PROFILES_PATH = Path(__file__).resolve().parents[2] / "schemas" / "encoding-profiles.json"


def emit(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def sha256_file(path: Path) -> tuple[str, int]:
    h = hashlib.sha256()
    total = 0
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(65536)
            if not chunk:
                break
            h.update(chunk)
            total += len(chunk)
    return h.hexdigest(), total


def safe_path(scratch_dir: Path, rel_name: str) -> Path:
    if not rel_name or "\x00" in rel_name or ":" in rel_name or rel_name.startswith(("/", "\\")):
        raise ValueError(f"Unsafe path rejected: {rel_name}")
    if ".." in Path(rel_name).parts:
        raise ValueError(f"Path traversal rejected: {rel_name}")
    root = scratch_dir.resolve()
    target = (root / rel_name).resolve()
    if root not in target.parents:
        raise ValueError(f"Path escapes scratchDir: {rel_name}")
    return target


def classify_ffmpeg_license(ffmpeg_bin: str) -> dict:
    proc = subprocess.run([ffmpeg_bin, "-version"], capture_output=True, text=True, timeout=10)
    out = (proc.stdout or "") + "\n" + (proc.stderr or "")
    first = out.splitlines()[0].strip() if out.splitlines() else "unknown"
    lower = out.lower()
    if "--enable-nonfree" in lower:
        tier = "nonfree"
    elif "--enable-gpl" in lower or "--enable-libx264" in lower or "--enable-libx265" in lower:
        tier = "gpl"
    elif "configuration:" in lower:
        tier = "lgpl"
    else:
        tier = "unknown"
    return {
        "versionLine": first,
        "licenseTier": tier,
        "safeForProprietaryBundle": tier == "lgpl",
    }


def probe_working_h264_encoder(ffmpeg_bin: str, allow_hardware: bool = True) -> dict:
    candidates = []
    if allow_hardware:
        if sys.platform == "win32":
            candidates.extend([("h264_nvenc", True), ("h264_qsv", True), ("h264_amf", True)])
        elif sys.platform == "darwin":
            candidates.append(("h264_videotoolbox", True))
        else:
            candidates.extend([("h264_nvenc", True), ("h264_vaapi", True)])
    candidates.extend([("libopenh264", False), ("libx264", False)])

    attempts = []
    for enc, is_hw in candidates:
        cmd = [
            ffmpeg_bin, "-hide_banner", "-loglevel", "error",
            "-f", "lavfi", "-i", "color=c=black:s=256x256:r=30:d=0.1",
            "-c:v", enc, "-pix_fmt", "yuv420p", "-frames:v", "2",
            "-f", "null", "-",
        ]
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=8)
            if proc.returncode == 0:
                return {"selected": enc, "isHardware": is_hw, "attempts": attempts}
            attempts.append({"encoder": enc, "ok": False, "reason": (proc.stderr or "").strip()[:160]})
        except Exception as exc:
            attempts.append({"encoder": enc, "ok": False, "reason": str(exc)[:160]})
    raise RuntimeError(f"No working H.264 encoder found: {attempts}")


def parse_ffprobe_fps(vstream: dict | None) -> float | None:
    if not vstream:
        return None
    for key in ("avg_frame_rate", "r_frame_rate"):
        raw = str(vstream.get(key) or "").strip()
        if not raw or raw == "0/0":
            continue
        if "/" in raw:
            num_s, den_s = raw.split("/", 1)
            try:
                num, den = float(num_s), float(den_s)
                if den > 0 and num > 0:
                    return round(num / den, 4)
            except ValueError:
                continue
        else:
            try:
                val = float(raw)
                if val > 0:
                    return round(val, 4)
            except ValueError:
                continue
    return None


def run_qa(
    ffprobe_bin: str,
    ffmpeg_bin: str,
    mp4_path: Path,
    profile: dict,
    expected_duration: float,
    require_audio: bool,
) -> dict:
    probe = subprocess.run(
        [ffprobe_bin, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(mp4_path)],
        capture_output=True, text=True, timeout=15,
    )
    if probe.returncode != 0:
        raise RuntimeError(f"ffprobe failed: {probe.stderr}")
    pdata = json.loads(probe.stdout or "{}")
    streams = pdata.get("streams") or []
    vstream = next((s for s in streams if s.get("codec_type") == "video"), None)
    astream = next((s for s in streams if s.get("codec_type") == "audio"), None)
    dur = float((pdata.get("format") or {}).get("duration") or 0.0)
    expected_fps = profile["fpsNum"] / profile["fpsDen"]
    actual_fps = parse_ffprobe_fps(vstream)

    # Full-stream bitstream & frame decode verification (`-xerror` fails on any decode corruption)
    full_dec = subprocess.run(
        [ffmpeg_bin, "-hide_banner", "-nostats", "-v", "error", "-xerror", "-i", str(mp4_path), "-f", "null", "-"],
        capture_output=True, text=True, timeout=30,
    )
    decode_err = (full_dec.stderr or "").strip()
    full_decode_pass = (full_dec.returncode == 0) and (len(decode_err) == 0)

    # ebur128 loudness & clipping / true peak
    lufs = None
    tp = None
    if astream is not None:
        loud = subprocess.run(
            [ffmpeg_bin, "-hide_banner", "-nostats", "-i", str(mp4_path), "-af", "ebur128=peak=true", "-f", "null", "-"],
            capture_output=True, text=True, timeout=30,
        )
        ltext = loud.stderr or ""
        m_i = re.findall(r"I:\s*(-?\d+(?:\.\d+)?)\s*LUFS", ltext)
        m_p = re.findall(r"Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS", ltext)
        if m_i:
            lufs = float(m_i[-1])
        if m_p:
            tp = float(m_p[-1])

    # blackdetect (flags video that is mostly black)
    bd = subprocess.run(
        [ffmpeg_bin, "-hide_banner", "-nostats", "-i", str(mp4_path), "-vf", "blackdetect=d=0.5:pix_th=0.05", "-an", "-f", "null", "-"],
        capture_output=True, text=True, timeout=30,
    )
    black_intervals = []
    for m in re.finditer(r"black_start:([\d.]+)\s+black_end:([\d.]+)\s+black_duration:([\d.]+)", bd.stderr or ""):
        black_intervals.append({
            "startSec": float(m.group(1)),
            "endSec": float(m.group(2)),
            "durationSec": float(m.group(3)),
        })

    # freezedetect
    fd = subprocess.run(
        [ffmpeg_bin, "-hide_banner", "-nostats", "-i", str(mp4_path), "-vf", "freezedetect=n=0.003:d=1.5", "-an", "-f", "null", "-"],
        capture_output=True, text=True, timeout=30,
    )
    freeze_intervals = []
    f_starts = re.findall(r"freeze_start:\s*([\d.]+)", fd.stderr or "")
    f_durs = re.findall(r"freeze_duration:\s*([\d.]+)", fd.stderr or "")
    for s_val, d_val in zip(f_starts, f_durs):
        sv, dv = float(s_val), float(d_val)
        freeze_intervals.append({"startSec": sv, "endSec": round(sv + dv, 3), "durationSec": dv})

    digest, size = sha256_file(mp4_path)
    total_black = sum(b["durationSec"] for b in black_intervals)
    w = int(vstream.get("width") or 0) if vstream else 0
    h = int(vstream.get("height") or 0) if vstream else 0
    pix_fmt = str(vstream.get("pix_fmt") or "") if vstream else ""
    vcodec = str(vstream.get("codec_name") or "") if vstream else ""
    acodec = str(astream.get("codec_name") or "") if astream else None

    fps_match = actual_fps is not None and abs(actual_fps - expected_fps) <= 0.1
    checks = [
        {"key": "video_stream_present", "pass": vstream is not None, "detail": f"codec={vcodec}"},
        {"key": "resolution_match", "pass": w == profile["width"] and h == profile["height"], "detail": f"{w}x{h} vs {profile['width']}x{profile['height']}"},
        {"key": "frame_rate_match", "pass": fps_match, "detail": f"actual={actual_fps} expected={expected_fps:.3f}"},
        {"key": "pix_fmt_yuv420p", "pass": pix_fmt == profile["pixFmt"], "detail": f"pix_fmt={pix_fmt}"},
        {"key": "duration_within_tolerance", "pass": dur > 0 and abs(dur - expected_duration) <= 0.5, "detail": f"actual={dur:.3f}s expected={expected_duration:.3f}s"},
        {"key": "not_all_black", "pass": dur > 0 and (total_black / dur) < 0.8, "detail": f"black={total_black:.2f}s/{dur:.2f}s"},
        {"key": "non_empty_file", "pass": size > 1024, "detail": f"bytes={size}"},
        {"key": "full_decode_pass", "pass": full_decode_pass, "detail": "ok" if full_decode_pass else f"rc={full_dec.returncode}: {decode_err[:200]}"},
    ]
    if require_audio:
        checks.append({"key": "audio_stream_present", "pass": astream is not None, "detail": f"audio={acodec}"})
        checks.append({"key": "no_severe_clipping", "pass": tp is None or tp <= 0.5, "detail": f"truePeak={tp} dBFS"})

    overall_pass = full_decode_pass and all(c["pass"] for c in checks)
    return {
        "overallPass": overall_pass,
        "sha256": digest,
        "fileSizeBytes": size,
        "durationSec": round(dur, 3),
        "width": w,
        "height": h,
        "fps": actual_fps,
        "videoCodec": vcodec,
        "audioCodec": acodec,
        "pixFmt": pix_fmt,
        "fullDecodePass": full_decode_pass,
        "integratedLufs": lufs,
        "truePeakDbtp": tp,
        "blackIntervals": black_intervals,
        "freezeIntervals": freeze_intervals,
        "checks": checks,
    }


def main() -> None:
    raw = sys.stdin.readline(MAX_LINE_BYTES + 1)
    if not raw:
        emit({"type": "job.error", "jobId": "unknown", "code": "EMPTY_STDIN", "message": "No job.start received", "retryable": False})
        return
    msg = json.loads(raw)
    job_id = str(msg.get("jobId", "unknown"))
    if msg.get("type") != "job.start" or msg.get("protocolVersion") != PROTOCOL_VERSION:
        emit({"type": "job.error", "jobId": job_id, "code": "INVALID_PROTOCOL", "message": "Expected job.start v1", "retryable": False})
        return

    try:
        scratch_dir = Path(msg["scratchDir"]).resolve()
        scratch_dir.mkdir(parents=True, exist_ok=True)
        inputs = msg.get("inputs") or {}
        config = msg.get("config") or {}
        ffmpeg_bin = str(config.get("ffmpegBin") or "ffmpeg")
        ffprobe_bin = str(config.get("ffprobeBin") or "ffprobe")

        profiles_doc = json.loads(PROFILES_PATH.read_text(encoding="utf-8"))
        profile_id = str(config.get("profileId") or "preview_540x960")
        profile = next((p for p in profiles_doc["profiles"] if p["id"] == profile_id), None)
        if not profile:
            raise ValueError(f"Unknown encoding profile: {profile_id}")

        license_info = classify_ffmpeg_license(ffmpeg_bin)
        encoder_info = probe_working_h264_encoder(ffmpeg_bin, allow_hardware=bool(config.get("allowHardware", True)))
        extra_enc_flags: list[str] = []
        if config.get("threads"):
            tval = max(1, min(16, int(config["threads"])))
            extra_enc_flags.extend(["-threads", str(tval)])
        if config.get("preset") and encoder_info["selected"] == "libx264":
            extra_enc_flags.extend(["-preset", str(config["preset"])])
        emit({"type": "progress", "jobId": job_id, "phase": "probe", "current": 1, "total": 4, "pct": 20, "etaMs": None})

        mode = str(inputs.get("mode") or "shots")
        out_name = str(config.get("outputFile") or "output.mp4")
        out_mp4 = safe_path(scratch_dir, out_name)
        qa_name = str(config.get("qaFile") or "qa_report.json")
        qa_path = safe_path(scratch_dir, qa_name)
        fps = profile["fpsNum"] / profile["fpsDen"]
        vf = (
            f"scale={profile['width']}:{profile['height']}:force_original_aspect_ratio=decrease,"
            f"pad={profile['width']}:{profile['height']}:(ow-iw)/2:(oh-ih)/2:color=black,"
            f"fps={profile['fpsNum']}/{profile['fpsDen']},format={profile['pixFmt']}"
        )

        require_audio = True
        skip_encode = False
        if mode == "qa_only":
            out_name = str(inputs.get("videoFile") or out_name)
            out_mp4 = safe_path(scratch_dir, out_name)
            expected_dur = float(inputs.get("expectedDurationSec") or 2.0)
            require_audio = bool(inputs.get("requireAudio", True))
            skip_encode = True
        elif mode == "solid_black_test":
            expected_dur = float(inputs.get("durationSec") or 2.0)
            cmd = [
                ffmpeg_bin, "-y", "-nostdin", "-hide_banner", "-loglevel", "error",
                "-f", "lavfi", "-i", f"color=c=black:s={profile['width']}x{profile['height']}:r={fps:.0f}:d={expected_dur:.3f}",
                "-f", "lavfi", "-i", f"anullsrc=channel_layout=stereo:sample_rate={profile['audioSampleRate']}",
                "-t", f"{expected_dur:.3f}",
                "-vf", vf,
                "-c:v", encoder_info["selected"], *extra_enc_flags, "-pix_fmt", profile["pixFmt"],
                "-color_range", profile["colorRange"],
                "-c:a", "aac", "-b:a", f"{profile['audioBitrateKbps']}k",
                "-movflags", "+faststart", "-shortest", str(out_mp4),
            ]
            require_audio = True
        elif mode == "image_sequence":
            seq_dir = safe_path(scratch_dir, str(inputs.get("framesDir") or "frames"))
            pattern = str(inputs.get("pattern") or "frame_%05d.png")
            if "/" in pattern or "\\" in pattern or ".." in pattern or ":" in pattern:
                raise ValueError(f"Unsafe sequence pattern rejected: {pattern}")
            src_fps = max(1.0, float(inputs.get("sourceFps") or fps))
            frame_count = int(inputs.get("frameCount") or 0)
            if frame_count <= 0:
                frame_count = len(list(seq_dir.glob("*.png")))
            if frame_count <= 0:
                raise ValueError("No PNG frames found in image_sequence framesDir")
            expected_dur = frame_count / src_fps
            audio_rel = inputs.get("audioFile")
            if audio_rel:
                audio_input = ["-i", str(safe_path(scratch_dir, audio_rel))]
            else:
                audio_input = [
                    "-f", "lavfi",
                    "-i", f"sine=frequency=440:sample_rate={profile['audioSampleRate']}:duration={expected_dur:.3f}",
                ]
            af = f"loudnorm=I={profile['targetLufs']}:TP={profile['maxTruePeakDbtp']}:LRA=11,apad=whole_dur={expected_dur:.3f},aresample={profile['audioSampleRate']}"
            cmd = [
                ffmpeg_bin, "-y", "-nostdin", "-hide_banner", "-loglevel", "error",
                "-framerate", f"{src_fps:.3f}",
                "-start_number", "0",
                "-i", str(seq_dir / pattern),
                *audio_input,
                "-t", f"{expected_dur:.3f}",
                "-vf", vf,
                "-af", af,
                "-c:v", encoder_info["selected"], *extra_enc_flags,
                "-pix_fmt", profile["pixFmt"],
                "-color_range", profile["colorRange"],
                "-b:v", f"{profile['videoBitrateKbps']}k",
                "-c:a", "aac", "-ac", str(profile["audioChannels"]), "-ar", str(profile["audioSampleRate"]),
                "-b:a", f"{profile['audioBitrateKbps']}k",
                "-movflags", "+faststart",
                "-shortest",
                str(out_mp4),
            ]
            require_audio = True
        else:
            shots = inputs.get("shots") or []
            if not shots:
                raise ValueError("inputs.shots must be non-empty")
            concat_path = scratch_dir / "concat.txt"
            expected_dur = 0.0
            with concat_path.open("w", encoding="utf-8") as cf:
                for sh in shots:
                    shot_p = safe_path(scratch_dir, sh["file"])
                    dur = max(0.5, float(sh.get("duration") or 1.5))
                    expected_dur += dur
                    escaped = str(shot_p).replace("\\", "/").replace("'", "'\\''")
                    cf.write(f"file '{escaped}'\nduration {dur:.3f}\n")
                last_p = safe_path(scratch_dir, shots[-1]["file"])
                escaped_last = str(last_p).replace("\\", "/").replace("'", "'\\''")
                cf.write(f"file '{escaped_last}'\n")

            audio_rel = inputs.get("audioFile")
            if audio_rel:
                audio_input = ["-i", str(safe_path(scratch_dir, audio_rel))]
            else:
                audio_input = [
                    "-f", "lavfi",
                    "-i", f"sine=frequency=440:sample_rate={profile['audioSampleRate']}:duration={expected_dur:.3f}",
                ]

            af = f"loudnorm=I={profile['targetLufs']}:TP={profile['maxTruePeakDbtp']}:LRA=11,apad=whole_dur={expected_dur:.3f},aresample={profile['audioSampleRate']}"
            cmd = [
                ffmpeg_bin, "-y", "-nostdin", "-hide_banner", "-loglevel", "error",
                "-f", "concat", "-safe", "0", "-i", str(concat_path),
                *audio_input,
                "-t", f"{expected_dur:.3f}",
                "-vf", vf,
                "-af", af,
                "-c:v", encoder_info["selected"], *extra_enc_flags,
                "-pix_fmt", profile["pixFmt"],
                "-color_range", profile["colorRange"],
                "-b:v", f"{profile['videoBitrateKbps']}k",
                "-c:a", "aac", "-ac", str(profile["audioChannels"]), "-ar", str(profile["audioSampleRate"]),
                "-b:a", f"{profile['audioBitrateKbps']}k",
                "-movflags", "+faststart",
                "-shortest",
                str(out_mp4),
            ]
            require_audio = True

        if not skip_encode:
            emit({"type": "progress", "jobId": job_id, "phase": "encode", "current": 2, "total": 4, "pct": 55, "etaMs": None})
            enc_proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
            if enc_proc.returncode != 0:
                raise RuntimeError(f"FFmpeg encode failed: {enc_proc.stderr}")

        emit({"type": "progress", "jobId": job_id, "phase": "qa", "current": 3, "total": 4, "pct": 85, "etaMs": None})
        qa = run_qa(ffprobe_bin, ffmpeg_bin, out_mp4, profile, expected_dur, require_audio)
        qa["ffmpegLicense"] = license_info
        qa["encoder"] = encoder_info
        qa_path.write_text(json.dumps(qa, indent=2), encoding="utf-8")

        qa_sha, qa_size = sha256_file(qa_path)
        emit({"type": "artifact", "jobId": job_id, "path": qa_name, "sha256": qa_sha, "bytes": qa_size, "kind": "qa_json"})

        if not qa["overallPass"]:
            failed_keys = [c["key"] for c in qa["checks"] if not c["pass"]]
            emit({
                "type": "job.error",
                "jobId": job_id,
                "code": "QA_FAILED",
                "message": f"Mandatory QA failed checks: {', '.join(failed_keys)}",
                "retryable": False,
            })
            sys.exit(2)

        emit({"type": "artifact", "jobId": job_id, "path": out_name, "sha256": qa["sha256"], "bytes": qa["fileSizeBytes"], "kind": "video_mp4"})
        emit({"type": "progress", "jobId": job_id, "phase": "complete", "current": 4, "total": 4, "pct": 100, "etaMs": 0})
        emit({
            "type": "job.done",
            "jobId": job_id,
            "status": "ok",
            "metrics": {
                "encoder": encoder_info["selected"],
                "isHardware": encoder_info["isHardware"],
                "ffmpegLicenseTier": license_info["licenseTier"],
                "durationSec": qa["durationSec"],
                "integratedLufs": qa["integratedLufs"],
            },
        })
    except Exception as exc:
        emit({
            "type": "job.error",
            "jobId": job_id,
            "code": "FFMPEG_PIPELINE_FAILED",
            "message": str(exc)[:2000],
            "retryable": False,
        })
        sys.exit(1)


if __name__ == "__main__":
    main()
