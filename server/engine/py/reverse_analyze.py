#!/usr/bin/env python3
"""FRAMORA Reverse Engineering Forensic Media Analyzer (isolated worker workspace).

Uses only verified local libraries (Pillow, NumPy, SciPy).
Never invents OCR text, font names, or optical-flow telemetry when unavailable.
"""
import json
import math
import os
import sys
import wave
from collections import Counter

import numpy as np
from PIL import Image, ImageDraw, ImageFont

try:
    from scipy.signal import find_peaks
    HAS_SCIPY = True
except Exception:
    HAS_SCIPY = False


def load_font(size):
    for candidate in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "C:/Windows/Fonts/arialbd.ttf",
        "C:/Windows/Fonts/segoeui.ttf",
    ):
        try:
            if os.path.exists(candidate):
                return ImageFont.truetype(candidate, size)
        except Exception:
            pass
    return ImageFont.load_default()


def quantize_palette_np(img, colors=6):
    small = img.convert("RGB").resize((128, 128))
    q = small.quantize(colors=colors, method=Image.Quantize.MEDIANCUT)
    pal = q.getpalette() or []
    counts = Counter(q.getdata())
    total = sum(counts.values()) or 1
    out = []
    for idx, cnt in counts.most_common(colors):
        base = idx * 3
        if base + 2 < len(pal):
            r, g, b = pal[base:base + 3]
            out.append({"hex": "#%02X%02X%02X" % (r, g, b), "share": round(cnt / total, 4)})
    return out


def compute_frame_metrics(img):
    rgb = img.convert("RGB")
    small = rgb.resize((160, 160))
    arr = np.asarray(small, dtype=np.float32) / 255.0  # (160, 160, 3)

    # Rec.709 luminance
    luma = 0.2126 * arr[:, :, 0] + 0.7152 * arr[:, :, 1] + 0.0722 * arr[:, :, 2]
    brightness_mean = float(np.mean(luma))
    contrast_rms = float(np.std(luma))

    cmax = np.max(arr, axis=2)
    cmin = np.min(arr, axis=2)
    sat = np.where(cmax > 1e-5, (cmax - cmin) / np.maximum(cmax, 1e-5), 0.0)
    sat_mean = float(np.mean(sat))

    # Warm/cool bias: positive warm (red/amber), negative cool (blue)
    warmth = float(np.mean(arr[:, :, 0] - arr[:, :, 2]))

    # Sharpness / edge energy via discrete Laplacian & Sobel gradients
    gx = np.abs(luma[:, 2:] - luma[:, :-2])
    gy = np.abs(luma[2:, :] - luma[:-2, :])
    edge_density = float((np.mean(gx) + np.mean(gy)) * 0.5)
    lap = (
        -4.0 * luma[1:-1, 1:-1]
        + luma[:-2, 1:-1]
        + luma[2:, 1:-1]
        + luma[1:-1, :-2]
        + luma[1:-1, 2:]
    )
    sharpness = float(np.var(lap))

    # Vignette: center patch vs 4 corner patches luminance delta
    center = luma[48:112, 48:112]
    corners = np.concatenate([
        luma[:24, :24].ravel(),
        luma[:24, -24:].ravel(),
        luma[-24:, :24].ravel(),
        luma[-24:, -24:].ravel(),
    ])
    center_luma = float(np.mean(center))
    corner_luma = float(np.mean(corners))
    vignette_delta = max(0.0, center_luma - corner_luma)

    # Letterbox / pillarbox dark border check
    top_dark = float(np.mean(luma[:12, :])) < 0.06
    bottom_dark = float(np.mean(luma[-12:, :])) < 0.06
    left_dark = float(np.mean(luma[:, :12])) < 0.06
    right_dark = float(np.mean(luma[:, -12:])) < 0.06

    # Split-screen seam likelihood along middle row / col
    mid_h_seam = float(np.mean(np.abs(luma[80, :] - luma[79, :])))
    mid_v_seam = float(np.mean(np.abs(luma[:, 80] - luma[:, 79])))

    # Subtitle / graphic activity heuristic by vertical band
    lower_edge = float(np.mean(gx[108:148, :]))
    center_edge = float(np.mean(gx[54:108, :]))
    top_edge = float(np.mean(gx[12:54, :]))

    # 3x16 HSV-like coarse histogram for shot boundary diffing
    hist_r, _ = np.histogram(arr[:, :, 0], bins=16, range=(0.0, 1.0))
    hist_g, _ = np.histogram(arr[:, :, 1], bins=16, range=(0.0, 1.0))
    hist_b, _ = np.histogram(arr[:, :, 2], bins=16, range=(0.0, 1.0))
    hist = np.concatenate([hist_r, hist_g, hist_b]).astype(np.float32)
    hist /= max(1.0, float(np.sum(hist)))

    rgb32 = np.asarray(rgb.resize((64, 64)), dtype=np.float32) / 255.0
    black_p05 = float(np.percentile(luma, 5))
    white_p95 = float(np.percentile(luma, 95))
    dhash_arr = np.asarray(img.convert("L").resize((9, 8)), dtype=np.float32)
    dhash_bits = (dhash_arr[:, 1:] > dhash_arr[:, :-1]).ravel()
    dhash_int = 0
    for b_idx, bit in enumerate(dhash_bits):
        if bit:
            dhash_int |= (1 << b_idx)

    return {
        "brightness": brightness_mean,
        "contrast": contrast_rms,
        "saturation": sat_mean,
        "warmth": warmth,
        "blackP05": black_p05,
        "whiteP95": white_p95,
        "edgeDensity": edge_density,
        "sharpness": sharpness,
        "vignetteDelta": vignette_delta,
        "letterbox": bool(top_dark and bottom_dark),
        "pillarbox": bool(left_dark and right_dark),
        "splitH": mid_h_seam > max(0.22, edge_density * 3.5),
        "splitV": mid_v_seam > max(0.22, edge_density * 3.5),
        "bandEdges": {"top": top_edge, "center": center_edge, "lower": lower_edge},
        "hist": hist,
        "rgb32": rgb32,
        "dhash": dhash_int,
    }


def make_contact_sheet(image_paths, timestamps, out_path, title="Reference Contact Sheet", cols=4, thumb=(240, 426)):
    if not image_paths:
        return False
    rows = max(1, math.ceil(len(image_paths) / cols))
    pad = 12
    header = 44
    W = cols * thumb[0] + pad * (cols + 1)
    H = header + rows * (thumb[1] + 26) + pad * rows + pad
    canvas = Image.new("RGB", (W, H), (18, 18, 20))
    draw = ImageDraw.Draw(canvas)
    font_title = load_font(16)
    font_lbl = load_font(11)
    draw.text((pad, 12), title[:72], fill=(244, 244, 240), font=font_title)

    for idx, p in enumerate(image_paths):
        r, c = divmod(idx, cols)
        x = pad + c * (thumb[0] + pad)
        y = header + r * (thumb[1] + 26 + pad)
        try:
            im = Image.open(p).convert("RGB")
            im.thumbnail(thumb)
            canvas.paste(im, (x + (thumb[0] - im.width) // 2, y + (thumb[1] - im.height) // 2))
        except Exception:
            pass
        draw.rectangle([x, y, x + thumb[0], y + thumb[1]], outline=(56, 56, 62))
        ts = timestamps[idx] if idx < len(timestamps) else idx
        draw.text((x + 2, y + thumb[1] + 4), f"#{idx + 1} @ {ts:.2f}s", fill=(185, 185, 190), font=font_lbl)

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    canvas.save(out_path, "PNG")
    return True


def make_motion_strip(image_paths, out_path):
    if not image_paths:
        return False
    strip_w = 120
    strip_h = 180
    sample_idx = np.linspace(0, len(image_paths) - 1, min(12, len(image_paths)), dtype=int)
    W = len(sample_idx) * strip_w
    canvas = Image.new("RGB", (max(strip_w, W), strip_h), (18, 18, 20))
    for i, idx in enumerate(sample_idx):
        try:
            im = Image.open(image_paths[int(idx)]).convert("RGB").resize((strip_w, strip_h))
            canvas.paste(im, (i * strip_w, 0))
        except Exception:
            pass
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    canvas.save(out_path, "PNG")
    return True


def analyze_video_frames(frames_dir, out_json, contact_out, motion_out, fps_sample=2.0, duration_sec=5.0, ffmpeg_cuts=None, title="Reference Analysis"):
    files = sorted(f for f in os.listdir(frames_dir) if f.lower().endswith((".png", ".jpg", ".jpeg")))
    if not files:
        raise SystemExit("no sampled frames available")

    abs_files = [os.path.join(frames_dir, f) for f in files]
    n = len(abs_files)
    timestamps = [round((i / max(1.0, fps_sample)), 3) for i in range(n)]
    if duration_sec > 0 and n > 1:
        timestamps = [round((i / max(1, n - 1)) * duration_sec, 3) for i in range(n)]

    frame_data = []
    palettes = []
    hist_diffs = []
    motion_series = []
    freeze_frame_count = 0
    cur_freeze_run = 0
    max_freeze_run = 0
    prev = None

    palette_stride = max(1, n // 6)
    for i, p in enumerate(abs_files):
        img = Image.open(p)
        m = compute_frame_metrics(img)
        if prev is not None:
            hist_l1 = float(np.sum(np.abs(m["hist"] - prev["hist"])))
            pixel_diff = float(np.mean(np.abs(m["rgb32"] - prev["rgb32"])))
            hist_diffs.append({"index": i, "timeSec": timestamps[i], "histDiff": hist_l1, "pixelDiff": pixel_diff})
            motion_series.append({"timeSec": timestamps[i], "energy": round(pixel_diff, 4)})
            if pixel_diff < 0.004:
                freeze_frame_count += 1
                cur_freeze_run += 1
                if cur_freeze_run > max_freeze_run:
                    max_freeze_run = cur_freeze_run
            else:
                cur_freeze_run = 0
        if i % palette_stride == 0:
            palettes.extend(quantize_palette_np(img, 5))
        prev = m
        frame_data.append({
            "index": i,
            "timeSec": timestamps[i],
            "brightness": m["brightness"],
            "contrast": m["contrast"],
            "saturation": m["saturation"],
            "warmth": m["warmth"],
            "blackP05": m["blackP05"],
            "whiteP95": m["whiteP95"],
            "edgeDensity": m["edgeDensity"],
            "sharpness": m["sharpness"],
            "vignetteDelta": m["vignetteDelta"],
            "letterbox": m["letterbox"],
            "pillarbox": m["pillarbox"],
            "splitH": m["splitH"],
            "splitV": m["splitV"],
            "bandEdges": m["bandEdges"],
            "dhash": m["dhash"],
        })

    # Combine ffmpeg scene cuts with numpy histogram cut spikes
    detected_cuts = []
    for t in (ffmpeg_cuts or []):
        try:
            tf = float(t)
            if 0.15 < tf < max(0.3, duration_sec - 0.15):
                detected_cuts.append((round(tf, 3), "ffmpeg_scene"))
        except Exception:
            pass

    if hist_diffs:
        vals = np.array([d["histDiff"] for d in hist_diffs], dtype=np.float32)
        med = float(np.median(vals))
        mad = float(np.median(np.abs(vals - med)))
        # Keep threshold bounded <= 0.72 so dense fast-cut reels never raise the cutoff above real cuts
        adaptive = min(0.72, max(0.36, med + 3.0 * max(mad, 0.04)))
        for d in hist_diffs:
            if (d["histDiff"] >= adaptive and d["pixelDiff"] >= 0.08) or (d["histDiff"] >= 0.55 and d["pixelDiff"] >= 0.08):
                detected_cuts.append((d["timeSec"], "hist_delta"))

    # Deduplicate cuts within 0.35s
    detected_cuts.sort(key=lambda x: x[0])
    merged_cuts = []
    for t, src in detected_cuts:
        if not merged_cuts or (t - merged_cuts[-1]["timeSec"]) >= 0.35:
            # Classify transition around cut timestamp
            nearest_idx = min(range(n), key=lambda idx: abs(timestamps[idx] - t))
            prev_b = frame_data[max(0, nearest_idx - 1)]["brightness"]
            cur_b = frame_data[nearest_idx]["brightness"]
            if prev_b < 0.08 or cur_b < 0.08:
                trans_type = "fade_black"
            elif cur_b > 0.90 or prev_b > 0.90:
                trans_type = "flash_cut"
            else:
                trans_type = "hard_cut"
            merged_cuts.append({"timeSec": t, "transitionType": trans_type, "detector": src})

    # Build explicit shots segment list
    boundaries = [0.0] + [c["timeSec"] for c in merged_cuts] + [round(float(duration_sec), 3)]
    shots = []
    for s_idx in range(len(boundaries) - 1):
        st = round(boundaries[s_idx], 3)
        en = round(boundaries[s_idx + 1], 3)
        dur = round(max(0.05, en - st), 3)
        in_shot = [fd for fd in frame_data if st <= fd["timeSec"] <= en] or [frame_data[min(n - 1, s_idx)]]
        avg_luma = float(np.mean([x["brightness"] for x in in_shot]))
        avg_motion = 0.0
        in_motion = [ms["energy"] for ms in motion_series if st <= ms["timeSec"] <= en]
        if in_motion:
            avg_motion = float(np.mean(in_motion))
        trans_in = "start" if s_idx == 0 else merged_cuts[s_idx - 1]["transitionType"]
        shots.append({
            "shotIndex": s_idx + 1,
            "startSec": st,
            "endSec": en,
            "durationSec": dur,
            "transitionIn": trans_in,
            "avgBrightness": round(avg_luma, 4),
            "avgMotionEnergy": round(avg_motion, 4),
        })

    # Aggregate global palette & framing
    pal_counter = Counter()
    for p in palettes:
        pal_counter[p["hex"]] += p["share"]
    pal_total = sum(pal_counter.values()) or 1.0
    global_palette = [{"hex": h, "share": round(v / pal_total, 4)} for h, v in pal_counter.most_common(6)]

    shot_durs = [s["durationSec"] for s in shots]
    avg_shot = float(np.mean(shot_durs)) if shot_durs else duration_sec
    med_shot = float(np.median(shot_durs)) if shot_durs else duration_sec
    p90_shot = float(np.percentile(shot_durs, 90)) if shot_durs else duration_sec
    cut_count = len(merged_cuts)
    cuts_per_min = round((cut_count / max(1.0, duration_sec)) * 60.0, 2)
    hook_dur = shots[0]["durationSec"] if shots else min(3.0, duration_sec)

    mean_bright = float(np.mean([x["brightness"] for x in frame_data]))
    mean_contrast = float(np.mean([x["contrast"] for x in frame_data]))
    mean_sat = float(np.mean([x["saturation"] for x in frame_data]))
    mean_warm = float(np.mean([x["warmth"] for x in frame_data]))
    mean_sharp = float(np.mean([x["sharpness"] for x in frame_data]))
    mean_vig = float(np.mean([x["vignetteDelta"] for x in frame_data]))
    mean_motion = float(np.mean([x["energy"] for x in motion_series])) if motion_series else 0.0
    mean_black_p05 = float(np.mean([x["blackP05"] for x in frame_data]))
    mean_white_p95 = float(np.mean([x["whiteP95"] for x in frame_data]))
    grade_consistency_std = float(np.std([x["brightness"] for x in frame_data]) + np.std([x["warmth"] for x in frame_data])) * 0.5
    monochrome_detected = bool(mean_sat < 0.04)

    flash_events_count = sum(1 for c in merged_cuts if c["transitionType"] == "flash_cut")
    step_sec = (duration_sec / max(1, n - 1)) if n > 1 else (1.0 / max(1.0, fps_sample))
    max_freeze_run_sec = round(max_freeze_run * step_sec, 3)

    shot_hashes = []
    for sh in shots[:60]:
        in_sh = [fd["dhash"] for fd in frame_data if sh["startSec"] <= fd["timeSec"] <= sh["endSec"]]
        if in_sh:
            shot_hashes.append(in_sh[len(in_sh) // 2])
    repeated_shot_pairs = 0
    for si in range(len(shot_hashes)):
        for sj in range(si + 2, len(shot_hashes)):
            if (shot_hashes[si] ^ shot_hashes[sj]).bit_count() <= 10:
                repeated_shot_pairs += 1

    letterbox_ratio = float(np.mean([1.0 if x["letterbox"] else 0.0 for x in frame_data]))
    pillarbox_ratio = float(np.mean([1.0 if x["pillarbox"] else 0.0 for x in frame_data]))
    split_ratio = float(np.mean([1.0 if (x["splitH"] or x["splitV"]) else 0.0 for x in frame_data]))

    lower_edge = float(np.mean([x["bandEdges"]["lower"] for x in frame_data]))
    center_edge = float(np.mean([x["bandEdges"]["center"] for x in frame_data]))
    top_edge = float(np.mean([x["bandEdges"]["top"] for x in frame_data]))
    dominant_text_band = (
        "lower_third" if lower_edge >= center_edge and lower_edge >= top_edge else
        "center" if center_edge >= top_edge else
        "top"
    )

    make_contact_sheet(abs_files[:16], timestamps[:16], contact_out, title=title)
    make_motion_strip(abs_files, motion_out)

    summary = {
        "frameCount": n,
        "durationSec": round(float(duration_sec), 3),
        "cuts": merged_cuts,
        "shots": shots,
        "pacing": {
            "cutCount": cut_count,
            "cutsPerMin": cuts_per_min,
            "avgShotSec": round(avg_shot, 3),
            "medianShotSec": round(med_shot, 3),
            "p90ShotSec": round(p90_shot, 3),
            "hookDurationSec": round(hook_dur, 3),
            "label": "fast_social" if avg_shot <= 1.8 else ("balanced_modern" if avg_shot <= 3.5 else "cinematic_deliberate"),
        },
        "visual": {
            "brightnessMean": round(mean_bright, 4),
            "contrastMean": round(mean_contrast, 4),
            "saturationMean": round(mean_sat, 4),
            "warmthBias": round(mean_warm, 4),
            "sharpnessMean": round(mean_sharp, 5),
            "vignetteStrength": round(mean_vig, 4),
            "motionEnergyMean": round(mean_motion, 4),
            "blackPointP05": round(mean_black_p05, 4),
            "whitePointP95": round(mean_white_p95, 4),
            "gradeConsistencyStd": round(grade_consistency_std, 4),
            "monochromeDetected": monochrome_detected,
            "letterboxDetected": letterbox_ratio >= 0.4,
            "pillarboxDetected": pillarbox_ratio >= 0.4,
            "splitScreenDetected": split_ratio >= 0.4,
            "palette": global_palette,
        },
        "timefx": {
            "freezeFramesCount": int(freeze_frame_count),
            "maxFreezeRunSec": max_freeze_run_sec,
            "flashEventsCount": int(flash_events_count),
            "repeatedShotPairsCount": int(repeated_shot_pairs),
        },
        "typographyHeuristic": {
            "status": "inferred",
            "needsReview": True,
            "ocrAvailable": False,
            "likelyTextZone": dominant_text_band,
            "bandActivity": {
                "top": round(top_edge, 4),
                "center": round(center_edge, 4),
                "lowerThird": round(lower_edge, 4),
            },
        },
        "motionSeries": motion_series[:80],
    }

    os.makedirs(os.path.dirname(out_json), exist_ok=True)
    with open(out_json, "w", encoding="utf-8") as fh:
        json.dump(summary, fh, indent=2)
    print(json.dumps({"ok": True, "frames": n, "cuts": cut_count}))


def analyze_audio_wav(wav_path, out_json):
    with wave.open(wav_path, "rb") as wf:
        sr = wf.getframerate()
        n_channels = wf.getnchannels()
        n_frames = wf.getnframes()
        raw = wf.readframes(n_frames)
    if n_frames == 0 or sr <= 0:
        raise SystemExit("empty audio stream")

    samples = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    if n_channels > 1:
        samples = samples.reshape(-1, n_channels).mean(axis=1)

    duration_sec = float(len(samples) / sr)

    # 60-bin waveform envelope for timeline scrubber visualization
    bins = min(64, max(8, len(samples)))
    chunk_size = max(1, len(samples) // bins)
    envelope = []
    for b in range(bins):
        seg = samples[b * chunk_size:(b + 1) * chunk_size]
        if len(seg) > 0:
            envelope.append(round(float(np.sqrt(np.mean(seg ** 2))), 4))

    # 16-bin energy curve + energy spikes + dynamic range in dB
    curve_bins = min(16, max(4, len(samples)))
    curve_chunk = max(1, len(samples) // curve_bins)
    energy_curve = []
    for b in range(curve_bins):
        seg = samples[b * curve_chunk:(b + 1) * curve_chunk]
        if len(seg) > 0:
            energy_curve.append(round(float(np.sqrt(np.mean(seg ** 2))), 4))

    energy_spikes_sec = []
    if envelope:
        env_arr = np.array(envelope, dtype=np.float32)
        env_thr = float(np.mean(env_arr) + 1.5 * np.std(env_arr))
        for b_idx, val in enumerate(envelope):
            if val > env_thr and val > 0.05:
                energy_spikes_sec.append(round((b_idx / max(1, len(envelope))) * duration_sec, 3))
    env_nonzero = [v for v in envelope if v > 1e-4]
    if len(env_nonzero) >= 2:
        p95_rms = float(np.percentile(env_nonzero, 95))
        p10_rms = max(1e-4, float(np.percentile(env_nonzero, 10)))
        dynamic_range_db = round(max(0.0, min(60.0, 20.0 * math.log10(p95_rms / p10_rms))), 2)
    else:
        dynamic_range_db = 0.0

    # Spectral flux onset envelope using Hann-windowed STFT (hop=512 @ 16kHz -> ~31.25 Hz frames)
    win_len = 1024
    hop = 512
    window = np.hanning(win_len)
    mags = []
    for start in range(0, max(1, len(samples) - win_len), hop):
        frame = samples[start:start + win_len]
        if len(frame) < win_len:
            break
        spec = np.abs(np.fft.rfft(frame * window))
        mags.append(spec)

    bpm_estimate = None
    bpm_confidence = 0.0
    sub_bass_ratio = 0.0
    mid_ratio = 0.0
    presence_ratio = 0.0
    onset_count = 0
    onset_timestamps_sec = []

    if len(mags) >= 4:
        mag_mat = np.stack(mags, axis=0)  # (T, F)
        freqs = np.fft.rfftfreq(win_len, d=1.0 / sr)
        total_pow = float(np.sum(mag_mat ** 2)) + 1e-8
        sub_mask = (freqs >= 20) & (freqs < 160)
        mid_mask = (freqs >= 160) & (freqs < 2000)
        pres_mask = (freqs >= 2000) & (freqs <= 7500)
        sub_bass_ratio = round(float(np.sum(mag_mat[:, sub_mask] ** 2) / total_pow), 4)
        mid_ratio = round(float(np.sum(mag_mat[:, mid_mask] ** 2) / total_pow), 4)
        presence_ratio = round(float(np.sum(mag_mat[:, pres_mask] ** 2) / total_pow), 4)

        flux = np.maximum(0.0, np.diff(mag_mat, axis=0)).sum(axis=1)
        flux_norm = (flux - np.mean(flux)) / (np.std(flux) + 1e-6)
        if HAS_SCIPY and len(flux_norm) >= 16:
            peaks, _ = find_peaks(flux_norm, height=0.8, distance=max(2, int((sr / hop) * 0.22)))
            onset_count = int(len(peaks))
            frame_rate = sr / hop
            onset_timestamps_sec = [round(float(p / frame_rate), 3) for p in peaks[:120]]
            # Autocorrelation BPM in 70..175 BPM range
            ac = np.correlate(flux_norm, flux_norm, mode="full")[len(flux_norm) - 1:]
            min_lag = max(2, int(frame_rate * 60.0 / 175.0))
            max_lag = min(len(ac) - 1, int(frame_rate * 60.0 / 70.0))
            if max_lag > min_lag and ac[0] > 0:
                sub_ac = ac[min_lag:max_lag + 1]
                best_idx = int(np.argmax(sub_ac))
                best_lag = min_lag + best_idx
                bpm_estimate = round(float(60.0 * frame_rate / best_lag), 1)
                bpm_confidence = round(float(max(0.0, min(0.95, sub_ac[best_idx] / max(1e-6, ac[0])))), 3)

    result = {
        "durationSec": round(duration_sec, 3),
        "sampleRate": sr,
        "waveformEnvelope": envelope,
        "energyCurve": energy_curve,
        "energySpikesSec": energy_spikes_sec[:24],
        "dynamicRangeDb": dynamic_range_db,
        "spectralBands": {
            "subBassRatio": sub_bass_ratio,
            "midSpeechRatio": mid_ratio,
            "presenceRatio": presence_ratio,
        },
        "rhythm": {
            "status": "inferred" if bpm_estimate is not None else "unavailable",
            "needsReview": True,
            "bpmEstimate": bpm_estimate,
            "bpmConfidence": bpm_confidence,
            "onsetCount": onset_count,
            "onsetTimestampsSec": onset_timestamps_sec,
        },
    }
    os.makedirs(os.path.dirname(out_json), exist_ok=True)
    with open(out_json, "w", encoding="utf-8") as fh:
        json.dump(result, fh, indent=2)
    print(json.dumps({"ok": True, "durationSec": result["durationSec"], "bpm": bpm_estimate}))


def _sanitize_transcript_text(raw):
    clean = "".join(ch for ch in (raw or "") if ch >= " " and ch not in "<>`")
    return " ".join(clean.split())[:180]


def transcribe_audio_wav(wav_path, out_json, duration_sec=0.0):
    os.makedirs(os.path.dirname(out_json), exist_ok=True)
    try:
        from faster_whisper import WhisperModel
    except Exception as exc:
        out = {
            "available": False,
            "language": None,
            "wordCount": 0,
            "first3SecWordCount": 0,
            "speakingWpm": 0.0,
            "overallWpm": 0.0,
            "pauseCount": 0,
            "segments": [],
            "reason": f"faster_whisper import unavailable: {str(exc)[:140]}",
        }
        with open(out_json, "w", encoding="utf-8") as fh:
            json.dump(out, fh, indent=2)
        print(json.dumps({"ok": True, "available": False}))
        return

    try:
        # Strictly offline: local_files_only=True prevents any outbound network download
        model = WhisperModel("tiny", device="cpu", compute_type="int8", local_files_only=True)
        seg_iter, info = model.transcribe(wav_path, beam_size=1, vad_filter=False)
        segments = []
        word_count = 0
        first_3s_words = 0
        active_sec = 0.0
        pause_count = 0
        prev_end = None
        for seg in seg_iter:
            txt = _sanitize_transcript_text(getattr(seg, "text", ""))
            st = round(float(getattr(seg, "start", 0.0)), 3)
            en = round(float(getattr(seg, "end", st)), 3)
            if not txt:
                continue
            words = txt.split()
            word_count += len(words)
            if st <= 3.0:
                first_3s_words += len(words)
            active_sec += max(0.05, en - st)
            if prev_end is not None and (st - prev_end) >= 0.45:
                pause_count += 1
            prev_end = en
            if len(segments) < 40:
                segments.append({"startSec": st, "endSec": en, "text": txt, "wordCount": len(words)})
        total_dur = max(float(duration_sec or 0.0), prev_end or 0.0, 0.5)
        speaking_wpm = round((word_count / max(0.5, active_sec)) * 60.0, 1) if word_count > 0 else 0.0
        overall_wpm = round((word_count / max(0.5, total_dur)) * 60.0, 1) if word_count > 0 else 0.0
        out = {
            "available": True,
            "language": getattr(info, "language", None),
            "languageProbability": round(float(getattr(info, "language_probability", 0.0)), 3) if getattr(info, "language_probability", None) is not None else None,
            "wordCount": int(word_count),
            "first3SecWordCount": int(first_3s_words),
            "speakingWpm": speaking_wpm,
            "overallWpm": overall_wpm,
            "pauseCount": int(pause_count),
            "segments": segments,
        }
    except Exception as exc:
        out = {
            "available": False,
            "language": None,
            "wordCount": 0,
            "first3SecWordCount": 0,
            "speakingWpm": 0.0,
            "overallWpm": 0.0,
            "pauseCount": 0,
            "segments": [],
            "reason": f"local whisper model unavailable: {str(exc)[:140]}",
        }
    with open(out_json, "w", encoding="utf-8") as fh:
        json.dump(out, fh, indent=2)
    print(json.dumps({"ok": True, "available": out["available"], "wordCount": out["wordCount"]}))


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "frames":
        payload = json.loads(sys.argv[2])
        analyze_video_frames(
            frames_dir=payload["framesDir"],
            out_json=payload["outJson"],
            contact_out=payload["contactOut"],
            motion_out=payload["motionOut"],
            fps_sample=float(payload.get("fpsSample", 2.0)),
            duration_sec=float(payload.get("durationSec", 5.0)),
            ffmpeg_cuts=payload.get("ffmpegCuts", []),
            title=payload.get("title", "Reference Contact Sheet"),
        )
    elif cmd == "audio":
        payload = json.loads(sys.argv[2])
        analyze_audio_wav(payload["wavPath"], payload["outJson"])
    elif cmd == "transcribe":
        payload = json.loads(sys.argv[2])
        transcribe_audio_wav(
            payload["wavPath"],
            payload["outJson"],
            duration_sec=float(payload.get("durationSec", 0.0)),
        )
    else:
        raise SystemExit(f"unknown subcommand: {cmd}")
