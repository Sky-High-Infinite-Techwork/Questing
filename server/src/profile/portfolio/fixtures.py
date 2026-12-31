"""Generate, validate and pin synthetic portfolio fixtures locally, before any scoring."""

import argparse
import hashlib
import json
from pathlib import Path
import subprocess

from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFont

SIZE = (192, 128)
FPS = 30
FRAMES = 2 * FPS
TARGETS = ("face", "plate", "house")
STILLS = ("frontal", "small", "angled", "dim")
CLIPS = ("edge", "flash", "small", "dim")


def cases():
    for target in TARGETS:
        for condition in STILLS:
            for variant in range(3):
                yield f"{target}-{condition}-{variant}.png", target, condition, variant
        for variant, condition in enumerate(CLIPS):
            yield f"{target}-{condition}.mp4", target, condition, variant
    for suffix, count in (("png", 6), ("mp4", 3)):
        for variant in range(count):
            yield f"clean-{variant}.{suffix}", "clean", "control", variant
        yield f"broken.{suffix}", "broken", "failure", 0


def icon(target, variant, condition):
    if target == "face":
        tile = Image.new("RGBA", (44, 50))
        draw = ImageDraw.Draw(tile)
        draw.ellipse((0, 0, 43, 49), ("peachpuff", "sienna", "tan")[variant % 3])
        for x in (14, 30):
            draw.ellipse((x - 2, 16, x + 2, 21), "black")
        draw.arc((11, 23, 33, 40), 15, 165, "black", width=2)
    else:
        plate = target == "plate"
        tile = Image.new("RGBA", (82 if plate else 46, 26), "ivory")
        draw = ImageDraw.Draw(tile)
        draw.rectangle((0, 0, tile.width - 1, 25), outline="black", width=2)
        text = f"XX-{101 + variant}" if plate else str(704 + variant)
        draw.text((tile.width // 2, 12), text, fill="black", anchor="mm",
                  font=ImageFont.load_default(size=16))
    if condition == "small":
        tile = tile.resize((tile.width // 3, tile.height // 3), Image.Resampling.NEAREST)
    if condition == "angled":
        tile = tile.rotate(25, expand=True)
    return tile


def render(target, condition, variant, count):
    # All coordinates are upright display pixels. Vary the canvas without relying on EXIF.
    size = SIZE[::-1] if variant % 2 else SIZE
    width, height = size
    visible = target in TARGETS
    tile = icon(target, variant, condition) if visible else None
    frames, boxes = [], []
    for i in range(count):
        scene = Image.new("RGB", size, (70 + 10 * variant, 132, 168))
        draw = ImageDraw.Draw(scene)
        draw.rectangle((0, height * 3 // 4, width, height), fill=(53, 91, 86))
        draw.rectangle((10 + i, 6, 32 + i, 18), fill=(203, 214, 225))
        mask = Image.new("L", size)
        if visible and (condition != "flash" or i == 17):
            x = (width - tile.width) // 2
            if condition == "edge":
                x = (width * i // (count - 1)) - tile.width // 2
            elif count > 1:
                x += i // 3 - 10
            origin = (x, (height - tile.height) // 2)
            mask.paste(tile.getchannel("A"), origin)
            scene.paste(tile, origin, tile)
        if condition == "dim":
            scene = ImageEnhance.Brightness(scene).enhance(0.22)
        boxes.append(mask.getbbox())
        frames.append(scene)
    return frames, boxes


def require(ok, detail):
    if not ok:
        raise ValueError(detail)


def ffmpeg(*args, data=None, strict=True):
    return subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-xerror", *args],
                          input=data, capture_output=True, check=strict, timeout=30)


def inspect_video(path, entries):
    result = subprocess.run(["ffprobe", "-v", "error", "-show_entries", entries,
                             "-of", "json", path], capture_output=True, check=True, timeout=30)
    return json.loads(result.stdout)


def encode(path, frames):
    width, height = frames[0].size
    ffmpeg("-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{width}x{height}",
           "-r", str(FPS), "-i", "pipe:0", "-c:v", "libx264rgb", "-threads", "1",
           "-qp", "0", "-g", str(FPS), "-sc_threshold", "0", "-bf", "0", path,
           data=b"".join(frame.tobytes() for frame in frames))
    probe = inspect_video(path, "stream=time_base:packet=pts,duration,pos,flags")
    packets = probe["packets"]
    require(len(packets) == FRAMES, "wrong frame count")
    require([i for i, p in enumerate(packets) if "K" in p["flags"]] == [0, FPS],
            "unexpected keyframes")
    ticks = packets[0]["duration"]
    require(probe["streams"][0]["time_base"] == f"1/{FPS * ticks}", "wrong clock")
    for i, packet in enumerate(packets):
        require(packet["pts"] == i * ticks and packet["duration"] == ticks, "frame gap")
    return packets


def generate(path, target, condition, variant):
    video = path.suffix == ".mp4"
    frames, boxes = render(target, condition, variant, FRAMES if video else 1)
    width, height = frames[0].size
    label = dict(target=target, condition=condition, width=width, height=height,
                 orientation="portrait" if height > width else "landscape",
                 fps=FPS if video else None, boxes=boxes)
    if video:
        packets = encode(path, frames)
    else:
        frames[0].save(path)
    if target == "broken":
        check_decode(path, label, frames, variant)
        # Damage only the last packet before the next keyframe, leaving the tail intact.
        offset = int(packets[FPS - 1]["pos"]) if video else 0
        with path.open("r+b") as out:
            out.seek(offset)
            out.write(b"\xff" * 4)
        label["failed_frame"] = FPS - 1 if video else 0
        if video:
            recovered = inspect_video(path, "frame=pts")["frames"]
            expected = [p["pts"] for i, p in enumerate(packets) if i != label["failed_frame"]]
            require([f["pts"] for f in recovered] == expected, "wrong damaged frame")
    check_decode(path, label, frames, variant)
    label["sha256"] = digest(path)
    return label


def check_decode(path, label, frames, variant):
    decoded = ffmpeg("-threads", "1", "-i", path, "-fps_mode", "passthrough",
                     "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1", strict=False)
    if "failed_frame" in label:
        require(decoded.returncode > 0, "broken control decoded")
        return
    require(decoded.returncode == 0 and not decoded.stderr, f"decode failed for {path.name}")
    size = frames[0].size
    stride = 3 * size[0] * size[1]
    require(len(decoded.stdout) == len(frames) * stride, "wrong decoded length")
    # Compare the actual decoded extent with the alpha label, using a clean companion scene.
    clean, _ = render("clean", label["condition"], variant, len(frames))
    for i, expected in enumerate(frames):
        pixels = decoded.stdout[i * stride:(i + 1) * stride]
        require(pixels == expected.tobytes(), f"pixel mismatch at {path.name} frame {i}")
        box = ImageChops.difference(Image.frombytes("RGB", size, pixels), clean[i]).getbbox()
        require(box == label["boxes"][i], f"label mismatch at {path.name} frame {i}")


def digest(path):
    with path.open("rb") as src:
        return hashlib.file_digest(src, "sha256").hexdigest()


def verify(root, pin):
    manifest = root / "labels.json"
    names = {name for name, *_ in cases()}
    require({p.name for p in root.iterdir()} == names | {manifest.name}, "wrong fixture set")
    require(all(p.is_file() and not p.is_symlink() for p in root.iterdir()), "unexpected entry")
    require(digest(manifest) == pin, "label digest mismatch")
    labels = json.loads(manifest.read_bytes())
    require(set(labels) == names, "incomplete labels")
    for name in names:
        require(digest(root / name) == labels[name]["sha256"], f"changed fixture {name}")


def freeze(root):
    root = root.absolute()  # Pass only absolute filesystem paths to the local codecs.
    root.mkdir(mode=0o700)
    labels = {name: generate(root / name, target, condition, variant)
              for name, target, condition, variant in cases()}
    require(len(labels) == 59, "incomplete trial")
    for item in labels.values():
        wanted = range(len(item["boxes"])) if item["target"] in TARGETS else []
        if item["condition"] == "flash":
            wanted = [17]
        require([i for i, box in enumerate(item["boxes"]) if box] == list(wanted),
                "wrong target visibility")
    manifest = root / "labels.json"
    manifest.write_bytes(json.dumps(labels, sort_keys=True, indent=2).encode())
    pin = digest(manifest)
    verify(root, pin)
    return pin


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("freeze").add_argument("root", type=Path)
    check = commands.add_parser("verify")
    check.add_argument("root", type=Path)
    check.add_argument("pin")
    args = parser.parse_args()
    try:
        if args.command == "freeze":
            print(freeze(args.root))
        else:
            verify(args.root, args.pin)
            print("Frozen set verified")
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        parser.exit(1, f"Fixture check failed: {error}\n")
