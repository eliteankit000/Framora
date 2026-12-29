#!/usr/bin/env python3
"""FRAMORA Desktop supervised Blender 3D worker (`AppContainerZeroCap` only per ADR-001 Amendment 1 §2).

Executes Blender in headless factory mode (`--background --factory-startup --disable-autoexec`)
driven strictly by a declarative JSON scene spec inside `scratchDir`. Never evaluates arbitrary
code strings passed from projects, web pages, or LLMs.
"""
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

PROTOCOL_VERSION = 1
MAX_LINE_BYTES = 1_048_576
ALLOWED_ENGINES = {"CYCLES", "BLENDER_EEVEE_NEXT"}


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


BLENDER_SCENE_TEMPLATE = r'''import json
import math
import sys
import bpy

spec_path = sys.argv[sys.argv.index("--") + 1]
with open(spec_path, "r", encoding="utf-8") as fh:
    spec = json.load(fh)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
engine = spec["renderEngine"]
scene.render.engine = engine

if engine == "CYCLES":
    scene.cycles.device = "CPU"
    scene.cycles.samples = int(spec["samples"])
    scene.cycles.use_denoising = False
elif engine == "BLENDER_EEVEE_NEXT":
    scene.eevee.taa_render_samples = int(spec["samples"])

scene.render.resolution_x = int(spec["width"])
scene.render.resolution_y = int(spec["height"])
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGB"
scene.render.filepath = spec["outputPath"]

# World background (light-neutral / configurable RGB)
world = bpy.data.worlds.new("FramoraWorld")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes.get("Background")
if bg:
    bg.inputs[0].default_value = (*spec["bgColor"], 1.0)
    bg.inputs[1].default_value = 1.0

# Camera looking at origin
bpy.ops.object.camera_add(location=(0.0, -4.6, 1.35), rotation=(math.radians(76.0), 0.0, 0.0))
cam = bpy.context.active_object
cam.data.lens = 38.0
scene.camera = cam

# Three-point / key sun light
bpy.ops.object.light_add(type="AREA", location=(2.6, -2.8, 3.2))
key = bpy.context.active_object
key.data.energy = 260.0
key.data.size = 2.0

bpy.ops.object.light_add(type="AREA", location=(-2.8, -1.8, 2.0))
fill = bpy.context.active_object
fill.data.energy = 110.0

# Stylized hero bevelled cube
bpy.ops.mesh.primitive_cube_add(size=1.25, location=(0.0, 0.0, 0.25), rotation=(0.35, 0.25, 0.65))
cube = bpy.context.active_object
mat_accent = bpy.data.materials.new("FramoraViolet")
mat_accent.use_nodes = True
bsdf = mat_accent.node_tree.nodes.get("Principled BSDF")
if bsdf:
    bsdf.inputs["Base Color"].default_value = (*spec["accentColor"], 1.0)
    bsdf.inputs["Roughness"].default_value = 0.28
    bsdf.inputs["Metallic"].default_value = 0.15
cube.data.materials.append(mat_accent)

# Ground plane
bpy.ops.mesh.primitive_plane_add(size=14.0, location=(0.0, 0.0, -0.75))
plane = bpy.context.active_object
mat_floor = bpy.data.materials.new("FramoraFloor")
mat_floor.use_nodes = True
pbsdf = mat_floor.node_tree.nodes.get("Principled BSDF")
if pbsdf:
    pbsdf.inputs["Base Color"].default_value = (0.94, 0.93, 0.90, 1.0)
    pbsdf.inputs["Roughness"].default_value = 0.85
plane.data.materials.append(mat_floor)

# Stylized extruded 3D headline caption below cube
bpy.ops.object.text_add(location=(0.0, -0.8, -0.45), rotation=(math.radians(82.0), 0.0, 0.0))
txt = bpy.context.active_object
txt.data.body = spec["titleText"]
txt.data.align_x = "CENTER"
txt.data.extrude = 0.04
txt.data.size = 0.36
mat_ink = bpy.data.materials.new("FramoraInk")
mat_ink.use_nodes = True
ibsdf = mat_ink.node_tree.nodes.get("Principled BSDF")
if ibsdf:
    ibsdf.inputs["Base Color"].default_value = (0.149, 0.149, 0.141, 1.0)
txt.data.materials.append(mat_ink)

bpy.ops.render.render(write_still=True)
'''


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

        blender_bin = str(config.get("blenderBin") or "").strip()
        if not blender_bin or not Path(blender_bin).is_file():
            emit({"type": "job.error", "jobId": job_id, "code": "BLENDER_MISSING", "message": f"Blender executable not found: {blender_bin}", "retryable": False})
            sys.exit(2)

        render_engine = str(inputs.get("renderEngine") or "CYCLES").upper()
        if render_engine not in ALLOWED_ENGINES:
            raise ValueError(f"Unsupported renderEngine: {render_engine}")

        width = max(64, min(3840, int(inputs.get("width") or 540)))
        height = max(64, min(3840, int(inputs.get("height") or 960)))
        samples = max(1, min(64, int(inputs.get("samples") or 8)))
        raw_title = str(inputs.get("titleText") or "FRAMORA 3D")[:60]
        clean_title = "".join(ch for ch in raw_title if 32 <= ord(ch) <= 126) or "FRAMORA 3D"
        out_name = str(config.get("outputFile") or "blender_shot_000.png")
        out_path = safe_path(scratch_dir, out_name)

        spec_path = scratch_dir / "blender_scene_spec.json"
        script_path = scratch_dir / "blender_scene_render.py"
        spec = {
            "renderEngine": render_engine,
            "width": width,
            "height": height,
            "samples": samples,
            "titleText": clean_title,
            "bgColor": inputs.get("bgColor") or [0.980, 0.976, 0.965],
            "accentColor": inputs.get("accentColor") or [0.384, 0.267, 0.773],
            "outputPath": str(out_path),
        }
        spec_path.write_text(json.dumps(spec, indent=2), encoding="utf-8")
        script_path.write_text(BLENDER_SCENE_TEMPLATE, encoding="utf-8")

        emit({"type": "progress", "jobId": job_id, "phase": "blender_prepare", "current": 1, "total": 3, "pct": 20, "etaMs": None})

        cmd = [
            blender_bin,
            "--background",
            "--factory-startup",
            "--disable-autoexec",
            "--python-exit-code",
            "1",
            "--python",
            str(script_path),
            "--",
            str(spec_path),
        ]
        emit({"type": "progress", "jobId": job_id, "phase": "blender_render", "current": 2, "total": 3, "pct": 55, "etaMs": None})
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=240)
        if proc.returncode != 0 or not out_path.is_file():
            err_tail = ((proc.stderr or "") + "\n" + (proc.stdout or "")).strip()[-1000:]
            raise RuntimeError(f"Blender failed (rc={proc.returncode}): {err_tail}")

        raw_png = out_path.read_bytes()
        if not raw_png.startswith(b"\x89PNG\r\n\x1a\n") or len(raw_png) < 1024:
            raise RuntimeError(f"Blender output invalid PNG ({len(raw_png)} bytes)")

        digest, size = sha256_file(out_path)
        emit({"type": "artifact", "jobId": job_id, "path": out_name, "sha256": digest, "bytes": size, "kind": "frame_png"})
        emit({"type": "progress", "jobId": job_id, "phase": "complete", "current": 3, "total": 3, "pct": 100, "etaMs": 0})
        emit({
            "type": "job.done",
            "jobId": job_id,
            "status": "ok",
            "metrics": {
                "engine": "blender",
                "renderEngine": render_engine,
                "width": width,
                "height": height,
                "samples": samples,
                "license": "GPL-3.0-or-later",
            },
        })
    except Exception as exc:
        emit({
            "type": "job.error",
            "jobId": job_id,
            "code": "BLENDER_RENDER_FAILED",
            "message": str(exc)[:2000],
            "retryable": False,
        })
        sys.exit(1)


if __name__ == "__main__":
    main()
