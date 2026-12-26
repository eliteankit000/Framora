#!/usr/bin/env python3
"""FRAMORA Desktop supervised worker wrapper for `legacy-renderer@0.1.0`.

Wraps the existing `server/engine/py/render_shots.py` without modifying or deleting it.
Speaks the framed JSONL worker protocol v1 on stdin/stdout, confines outputs strictly
inside `scratchDir`, and resolves Windows system fonts when Linux DejaVu paths are absent.
"""
import hashlib
import json
import os
import sys
from pathlib import Path

PROTOCOL_VERSION = 1
MAX_LINE_BYTES = 1_048_576


def emit(obj: dict) -> None:
    line = json.dumps(obj, separators=(",", ":"))
    sys.stdout.write(line + "\n")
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


def safe_output_path(scratch_dir: Path, rel_name: str) -> Path:
    if not rel_name or "\x00" in rel_name or ":" in rel_name or rel_name.startswith(("/", "\\")):
        raise ValueError(f"Unsafe artifact filename rejected: {rel_name}")
    parts = Path(rel_name).parts
    if ".." in parts:
        raise ValueError(f"Path traversal rejected: {rel_name}")
    root = scratch_dir.resolve()
    target = (root / rel_name).resolve()
    if root not in target.parents:
        raise ValueError(f"Artifact path escapes scratchDir: {rel_name}")
    return target


def patch_windows_fonts(mod) -> None:
    if not os.path.exists(mod.FONT_REGULAR):
        for cand in [
            r"C:\Windows\Fonts\segoeui.ttf",
            r"C:\Windows\Fonts\arial.ttf",
        ]:
            if os.path.exists(cand):
                mod.FONT_REGULAR = cand
                break
    if not os.path.exists(mod.FONT_BOLD):
        for cand in [
            r"C:\Windows\Fonts\segoeuib.ttf",
            r"C:\Windows\Fonts\arialbd.ttf",
            mod.FONT_REGULAR,
        ]:
            if os.path.exists(cand):
                mod.FONT_BOLD = cand
                break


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
        emit({"type": "job.error", "jobId": job_id, "code": "INVALID_PROTOCOL", "message": "Expected job.start protocolVersion=1", "retryable": False})
        return

    try:
        scratch_dir = Path(msg["scratchDir"]).resolve()
        scratch_dir.mkdir(parents=True, exist_ok=True)
        inputs = msg.get("inputs") or {}
        shots = inputs.get("shots") or []
        if not isinstance(shots, list) or len(shots) == 0:
            raise ValueError("inputs.shots must be a non-empty array")

        repo_py_dir = Path(__file__).resolve().parents[2] / "server" / "engine" / "py"
        sys.path.insert(0, str(repo_py_dir))
        import render_shots  # noqa: E402

        patch_windows_fonts(render_shots)

        for idx, shot in enumerate(shots):
            shot = dict(shot)
            shot.setdefault("index", idx)
            shot.setdefault("duration", 2.0)
            shot.setdefault("totalShots", len(shots))
            out_name = shot.get("file") or f"shot_{idx:03d}.png"
            out_path = safe_output_path(scratch_dir, out_name)
            out_path.parent.mkdir(parents=True, exist_ok=True)
            render_shots.render_shot(shot, str(out_path))
            digest, size = sha256_file(out_path)
            pct = round(((idx + 1) / len(shots)) * 100, 1)
            emit({
                "type": "artifact",
                "jobId": job_id,
                "path": out_name,
                "sha256": digest,
                "bytes": size,
                "kind": "frame_png",
            })
            emit({
                "type": "progress",
                "jobId": job_id,
                "phase": "render_shots",
                "current": idx + 1,
                "total": len(shots),
                "pct": pct,
                "etaMs": None,
            })

        emit({
            "type": "job.done",
            "jobId": job_id,
            "status": "ok",
            "metrics": {"shotsRendered": len(shots), "engine": "legacy-renderer@0.1.0"},
        })
    except Exception as exc:  # pragma: no cover - structured error boundary
        emit({
            "type": "job.error",
            "jobId": job_id,
            "code": "LEGACY_RENDER_FAILED",
            "message": str(exc)[:2000],
            "retryable": False,
        })
        sys.exit(1)


if __name__ == "__main__":
    main()
