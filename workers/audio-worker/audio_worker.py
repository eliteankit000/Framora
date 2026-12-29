#!/usr/bin/env python3
"""FRAMORA Desktop supervised audio worker (`AppContainerZeroCap`, offline-only).

Supports two explicit modes without silent substitution:
- `kokoro_tts`: local Kokoro-ONNX speech synthesis to WAV inside `scratchDir`.
- `faster_whisper_stt`: local offline Whisper speech-to-text (`local_files_only=True`).
"""
import hashlib
import json
import os
import secrets
import sys
import tempfile
import wave
from pathlib import Path

PROTOCOL_VERSION = 1
MAX_LINE_BYTES = 1_048_576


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


def safe_scratch_path(scratch_dir: Path, rel_name: str) -> Path:
    if not rel_name or "\x00" in rel_name or ":" in rel_name or rel_name.startswith(("/", "\\")):
        raise ValueError(f"Unsafe scratch path rejected: {rel_name}")
    if ".." in Path(rel_name).parts:
        raise ValueError(f"Path traversal rejected: {rel_name}")
    root = scratch_dir.resolve()
    target = (root / rel_name).resolve()
    if root not in target.parents:
        raise ValueError(f"Path escapes scratchDir: {rel_name}")
    return target


def safe_model_path(models_root: Path, rel_name: str) -> Path:
    if not rel_name or "\x00" in rel_name or ":" in rel_name or rel_name.startswith(("/", "\\")):
        raise ValueError(f"Unsafe model path rejected: {rel_name}")
    if ".." in Path(rel_name).parts:
        raise ValueError(f"Path traversal rejected: {rel_name}")
    root = models_root.resolve()
    target = (root / rel_name).resolve()
    if root != target and root not in target.parents:
        raise ValueError(f"Model path escapes modelsDir: {rel_name}")
    return target


def append_extra_python_dirs(config: dict) -> None:
    for raw_dir in config.get("extraPythonDirs") or []:
        p = Path(str(raw_dir))
        if p.is_dir() and str(p) not in sys.path:
            sys.path.append(str(p))


def enable_appcontainer_mkdtemp(scratch_dir: Path) -> None:
    """Python 3.13+ os.mkdir(..., 0o700) on Windows sets SE_DACL_PROTECTED without AppContainer SIDs.
    Create temporary subdirs strictly inside `scratch_dir` with default inherited ACLs."""
    if os.name != "nt":
        return
    root = scratch_dir.resolve()

    def _safe_ac_mkdtemp(suffix=None, prefix=None, dir=None):
        sfx = "" if suffix is None else str(suffix)
        pfx = "tmp" if prefix is None else str(prefix)
        base = root if dir is None else Path(dir).resolve()
        if base != root and root not in base.parents:
            base = root
        for _ in range(64):
            cand = base / f"{pfx}{secrets.token_hex(4)}{sfx}"
            try:
                os.mkdir(cand)
                return str(cand)
            except FileExistsError:
                continue
        raise RuntimeError("Failed creating AppContainer-inherited temp directory")

    tempfile.mkdtemp = _safe_ac_mkdtemp


def run_kokoro_tts(job_id: str, scratch_dir: Path, inputs: dict, config: dict) -> None:
    enable_appcontainer_mkdtemp(scratch_dir)
    try:
        import numpy as np
        import soundfile as sf
        from kokoro_onnx import Kokoro
    except Exception as exc:
        emit({"type": "job.error", "jobId": job_id, "code": "KOKORO_MISSING", "message": f"kokoro_onnx unavailable: {exc}", "retryable": False})
        sys.exit(2)

    models_root_raw = str(config.get("modelsDir") or "").strip()
    if not models_root_raw or not Path(models_root_raw).is_dir():
        emit({"type": "job.error", "jobId": job_id, "code": "KOKORO_MODEL_MISSING", "message": f"modelsDir missing: {models_root_raw}", "retryable": False})
        sys.exit(2)

    models_root = Path(models_root_raw)
    model_path = safe_model_path(models_root, str(config.get("modelFile") or "kokoro-v1.0.onnx"))
    voices_path = safe_model_path(models_root, str(config.get("voicesFile") or "voices-v1.0.bin"))
    if not model_path.is_file() or not voices_path.is_file():
        emit({"type": "job.error", "jobId": job_id, "code": "KOKORO_MODEL_MISSING", "message": f"Missing model/voices in {models_root}", "retryable": False})
        sys.exit(2)

    text = str(inputs.get("text") or "").strip()
    if not text:
        raise ValueError("inputs.text must be non-empty for kokoro_tts")
    voice = str(inputs.get("voice") or "af_bella")
    speed = max(0.5, min(2.0, float(inputs.get("speed") or 1.0)))
    lang = str(inputs.get("lang") or "en-us")
    out_name = str(config.get("outputFile") or "narration.wav")
    out_wav = safe_scratch_path(scratch_dir, out_name)

    emit({"type": "progress", "jobId": job_id, "phase": "kokoro_load", "current": 1, "total": 3, "pct": 25, "etaMs": None})
    kokoro = Kokoro(str(model_path), str(voices_path))
    emit({"type": "progress", "jobId": job_id, "phase": "kokoro_synth", "current": 2, "total": 3, "pct": 70, "etaMs": None})
    samples, sample_rate = kokoro.create(text, voice=voice, speed=speed, lang=lang)
    arr = np.asarray(samples, dtype=np.float32)
    rms = float(np.sqrt(np.mean(np.square(arr)))) if arr.size else 0.0
    dur = float(arr.size / float(sample_rate)) if sample_rate > 0 else 0.0
    if arr.size < 100 or rms < 1e-4 or dur < 0.2:
        raise RuntimeError(f"Kokoro synthesized invalid/silent audio (samples={arr.size}, rms={rms})")

    sf.write(str(out_wav), arr, int(sample_rate), subtype="PCM_16")
    with wave.open(str(out_wav), "rb") as wf:
        if wf.getnframes() <= 0 or wf.getframerate() <= 0:
            raise RuntimeError("Invalid WAV container written")

    digest, size = sha256_file(out_wav)
    emit({"type": "artifact", "jobId": job_id, "path": out_name, "sha256": digest, "bytes": size, "kind": "audio_wav"})
    emit({"type": "progress", "jobId": job_id, "phase": "complete", "current": 3, "total": 3, "pct": 100, "etaMs": 0})
    emit({
        "type": "job.done",
        "jobId": job_id,
        "status": "ok",
        "metrics": {
            "engine": "kokoro",
            "sampleRate": int(sample_rate),
            "durationSec": round(dur, 3),
            "rmsLevel": round(rms, 5),
            "voice": voice,
            "licenseNote": "kokoro-onnx (MIT/Apache-2.0); G2P phonemizer-fork/espeak-ng dependency carries GPL-3.0",
        },
    })


def run_faster_whisper_stt(job_id: str, scratch_dir: Path, inputs: dict, config: dict) -> None:
    try:
        from faster_whisper import WhisperModel
    except Exception as exc:
        emit({"type": "job.error", "jobId": job_id, "code": "WHISPER_MISSING", "message": f"faster_whisper unavailable: {exc}", "retryable": False})
        sys.exit(2)

    models_root_raw = str(config.get("modelsDir") or "").strip()
    if not models_root_raw or not Path(models_root_raw).is_dir():
        emit({"type": "job.error", "jobId": job_id, "code": "WHISPER_MODEL_MISSING", "message": f"modelsDir missing: {models_root_raw}", "retryable": False})
        sys.exit(2)

    model_dir = safe_model_path(Path(models_root_raw), str(config.get("modelSubdir") or ""))
    if not model_dir.is_dir() or not (model_dir / "model.bin").is_file():
        emit({"type": "job.error", "jobId": job_id, "code": "WHISPER_MODEL_MISSING", "message": f"Offline Whisper model.bin missing in {model_dir}", "retryable": False})
        sys.exit(2)

    audio_rel = str(inputs.get("audioFile") or "").strip()
    audio_path = safe_scratch_path(scratch_dir, audio_rel)
    if not audio_path.is_file():
        raise FileNotFoundError(f"Audio file missing in scratchDir: {audio_rel}")
    out_name = str(config.get("outputFile") or "transcript.json")
    out_path = safe_scratch_path(scratch_dir, out_name)

    emit({"type": "progress", "jobId": job_id, "phase": "whisper_load", "current": 1, "total": 3, "pct": 25, "etaMs": None})
    model = WhisperModel(str(model_dir), device="cpu", compute_type="int8", local_files_only=True)
    emit({"type": "progress", "jobId": job_id, "phase": "whisper_transcribe", "current": 2, "total": 3, "pct": 70, "etaMs": None})

    segments_iter, info = model.transcribe(str(audio_path), word_timestamps=True, language=inputs.get("language"))
    segments_out = []
    words_out = []
    full_parts = []
    for seg in segments_iter:
        txt = (seg.text or "").strip()
        if txt:
            full_parts.append(txt)
        seg_words = []
        for w in seg.words or []:
            w_obj = {
                "word": (w.word or "").strip(),
                "startSec": round(float(w.start), 3),
                "endSec": round(float(w.end), 3),
                "probability": round(float(w.probability), 4),
            }
            seg_words.append(w_obj)
            words_out.append(w_obj)
        segments_out.append({
            "startSec": round(float(seg.start), 3),
            "endSec": round(float(seg.end), 3),
            "text": txt,
            "words": seg_words,
        })

    full_text = " ".join(full_parts).strip()
    payload = {
        "language": getattr(info, "language", "unknown"),
        "languageProbability": round(float(getattr(info, "language_probability", 0.0)), 4),
        "durationSec": round(float(getattr(info, "duration", 0.0)), 3),
        "text": full_text,
        "segments": segments_out,
        "wordCount": len(words_out),
    }
    out_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    digest, size = sha256_file(out_path)
    emit({"type": "artifact", "jobId": job_id, "path": out_name, "sha256": digest, "bytes": size, "kind": "transcript_json"})
    emit({"type": "progress", "jobId": job_id, "phase": "complete", "current": 3, "total": 3, "pct": 100, "etaMs": 0})
    emit({
        "type": "job.done",
        "jobId": job_id,
        "status": "ok",
        "metrics": {
            "engine": "faster_whisper",
            "language": payload["language"],
            "wordCount": len(words_out),
            "segmentCount": len(segments_out),
            "text": full_text,
            "license": "MIT",
        },
    })


def main() -> None:
    raw = sys.stdin.readline(MAX_LINE_BYTES + 1)
    if not raw:
        emit({"type": "job.error", "jobId": "unknown", "code": "EMPTY_STDIN", "message": "No job.start received", "retryable": False})
        return
    if len(raw) > MAX_LINE_BYTES:
        emit({"type": "job.error", "jobId": "unknown", "code": "FRAME_TOO_LARGE", "message": "Protocol line exceeds 1 MiB", "retryable": False})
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
        append_extra_python_dirs(config)

        mode = str(inputs.get("mode") or "")
        if mode == "kokoro_tts":
            run_kokoro_tts(job_id, scratch_dir, inputs, config)
        elif mode == "faster_whisper_stt":
            run_faster_whisper_stt(job_id, scratch_dir, inputs, config)
        else:
            raise ValueError(f"Unsupported audio_worker mode: {mode}")
    except Exception as exc:
        emit({
            "type": "job.error",
            "jobId": job_id,
            "code": "AUDIO_WORKER_FAILED",
            "message": str(exc)[:2000],
            "retryable": False,
        })
        sys.exit(1)


if __name__ == "__main__":
    main()
