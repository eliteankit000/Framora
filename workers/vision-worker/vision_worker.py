#!/usr/bin/env python3
"""FRAMORA Desktop supervised vision/shot-detection worker (`AppContainerZeroCap`).

Runs real OpenCV frame analysis (`cv2`) and real `PySceneDetect` shot boundary detection
on local video files strictly confined to `scratchDir`. Fails closed if either package is missing.
"""
import hashlib
import json
import sys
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


def append_extra_python_dirs(config: dict) -> None:
    for raw_dir in config.get("extraPythonDirs") or []:
        p = Path(str(raw_dir))
        if p.is_dir() and str(p) not in sys.path:
            sys.path.append(str(p))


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

        try:
            import cv2
        except Exception as exc:
            emit({"type": "job.error", "jobId": job_id, "code": "OPENCV_MISSING", "message": f"cv2 unavailable: {exc}", "retryable": False})
            sys.exit(2)

        try:
            import scenedetect
            from scenedetect import ContentDetector, SceneManager, open_video
        except Exception as exc:
            emit({"type": "job.error", "jobId": job_id, "code": "PYSCENEDETECT_MISSING", "message": f"scenedetect unavailable: {exc}", "retryable": False})
            sys.exit(2)

        video_rel = str(inputs.get("videoFile") or "").strip()
        video_path = safe_path(scratch_dir, video_rel)
        if not video_path.is_file():
            raise FileNotFoundError(f"Video missing in scratchDir: {video_rel}")
        out_name = str(config.get("outputFile") or "vision_report.json")
        out_path = safe_path(scratch_dir, out_name)

        emit({"type": "progress", "jobId": job_id, "phase": "opencv_analyze", "current": 1, "total": 3, "pct": 30, "etaMs": None})
        cap = cv2.VideoCapture(str(video_path))
        if not cap.isOpened():
            raise RuntimeError(f"OpenCV failed to open video: {video_rel}")

        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        frame_count = 0
        sharpness_vals = []
        luma_vals = []
        motion_vals = []
        prev_gray = None
        while True:
            ok, frame = cap.read()
            if not ok or frame is None:
                break
            frame_count += 1
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            luma_vals.append(float(gray.mean()) / 255.0)
            sharpness_vals.append(float(cv2.Laplacian(gray, cv2.CV_64F).var()))
            if prev_gray is not None:
                diff = cv2.absdiff(gray, prev_gray)
                motion_vals.append(float(diff.mean()) / 255.0)
            prev_gray = gray
        cap.release()
        if frame_count == 0:
            raise RuntimeError("OpenCV decoded 0 frames")

        emit({"type": "progress", "jobId": job_id, "phase": "pyscenedetect", "current": 2, "total": 3, "pct": 75, "etaMs": None})
        threshold = float(inputs.get("sceneThreshold") or 18.0)
        min_scene_len = max(3, int(inputs.get("minSceneLenFrames") or 10))
        video = open_video(str(video_path))
        scene_manager = SceneManager()
        scene_manager.add_detector(ContentDetector(threshold=threshold, min_scene_len=min_scene_len))
        scene_manager.detect_scenes(video, show_progress=False)
        scene_list = scene_manager.get_scene_list(start_in_scene=True)
        scenes = [
            {
                "index": idx,
                "startFrame": int(start.get_frames()),
                "endFrame": int(end.get_frames()),
                "startSec": round(float(start.get_seconds()), 3),
                "endSec": round(float(end.get_seconds()), 3),
            }
            for idx, (start, end) in enumerate(scene_list)
        ]

        report = {
            "opencvVersion": cv2.__version__,
            "scenedetectVersion": scenedetect.__version__,
            "width": width,
            "height": height,
            "fps": round(fps, 3),
            "decodedFrames": frame_count,
            "meanLuma": round(sum(luma_vals) / len(luma_vals), 4),
            "meanSharpnessVar": round(sum(sharpness_vals) / len(sharpness_vals), 3),
            "maxMotionDelta": round(max(motion_vals), 4) if motion_vals else 0.0,
            "meanMotionDelta": round(sum(motion_vals) / len(motion_vals), 4) if motion_vals else 0.0,
            "sceneThreshold": threshold,
            "sceneCount": len(scenes),
            "scenes": scenes,
        }
        out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
        digest, size = sha256_file(out_path)
        emit({"type": "artifact", "jobId": job_id, "path": out_name, "sha256": digest, "bytes": size, "kind": "vision_report_json"})
        emit({"type": "progress", "jobId": job_id, "phase": "complete", "current": 3, "total": 3, "pct": 100, "etaMs": 0})
        emit({
            "type": "job.done",
            "jobId": job_id,
            "status": "ok",
            "metrics": {
                "decodedFrames": frame_count,
                "sceneCount": len(scenes),
                "meanSharpnessVar": report["meanSharpnessVar"],
                "maxMotionDelta": report["maxMotionDelta"],
                "licenses": {"opencv": "Apache-2.0", "scenedetect": "BSD-3-Clause"},
            },
        })
    except Exception as exc:
        emit({
            "type": "job.error",
            "jobId": job_id,
            "code": "VISION_WORKER_FAILED",
            "message": str(exc)[:2000],
            "retryable": False,
        })
        sys.exit(1)


if __name__ == "__main__":
    main()
