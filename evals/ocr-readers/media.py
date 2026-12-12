"""Render the author's animated ferry scene, synthetic frames and burned-in clips."""
import argparse
import csv
import hashlib
import json
import math
import random
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
WIDTH, HEIGHT, FPS = 960, 540, 12


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def harbor():
    scene = Image.new("RGB", (WIDTH, HEIGHT))
    draw = ImageDraw.Draw(scene)
    for y in range(HEIGHT):
        t = y / HEIGHT
        color = (int(84+110*t), int(136+61*t), int(184+24*t)) if y < 294 else (48, 100, 120)
        draw.line((0, y, WIDTH, y), fill=color)
    draw.ellipse((724, 68, 792, 136), fill=(241, 215, 158))
    for base, color in [(268, (112, 143, 151)), (287, (75, 111, 120))]:
        ridge = [(x, base-27*math.sin(x/75)-12*math.sin(x/29+base)) for x in range(0, WIDTH+5, 4)]
        draw.polygon([*ridge, (WIDTH, 299), (0, 299)], fill=color)
    return scene


def shot(scene, frame):
    image = scene.copy()
    draw = ImageDraw.Draw(image)
    for y in range(305, HEIGHT, 5):
        for x in range(-96, WIDTH, 96):
            dx = (frame * (1+y%3) + y*17) % 96
            draw.line((x+dx, y, x+dx+11+y%21, y), fill=(65+y%31, 127, 143), width=1+y%2)
    x = 35+frame*3
    draw.polygon([(x, 320), (x+142, 320), (x+122, 335), (x+16, 335)], fill=(51, 48, 56))
    draw.polygon([(x+69, 227), (x+69, 315), (x+14, 315)], fill=(226, 206, 168))
    draw.polygon([(x+74, 244), (x+125, 314), (x+74, 314)], fill=(177, 112, 86))
    return image


def make_media(root):
    captions = root / "captions"
    subprocess.run(["pwsh", "-NoProfile", "-STA", "-File", HERE / "render.ps1", captions], check=True)
    fonts = {r["tag"]: r["fonts"] for r in json.loads((captions / "fonts.json").read_text())}
    gate = json.loads((HERE / "gate.json").read_text())
    scene = harbor()
    noise = Image.frombytes("L", (WIDTH, HEIGHT), random.Random(481).randbytes(WIDTH*HEIGHT))
    noisy = Image.blend(scene, noise.convert("RGB"), .32)
    media = []
    for row in csv.DictReader((HERE / "dialogue.tsv").read_text(encoding="utf-8").splitlines(), delimiter="\t"):
        tag = row["tag"]
        records = []
        for index, family in enumerate(fonts[tag]):
            for size in (32, 48):
                caption = Image.open(captions / f"{tag}-practice-{index}-{size}.png").convert("RGBA")
                for name, bg in (("plain", Image.new("RGB", scene.size, "gray")), ("noisy", noisy)):
                    frame = bg.copy()
                    frame.paste(caption, (0, 420), caption)
                    path = root / f"{tag}-{index}-{size}-{name}.png"
                    frame.save(path)
                    records.append(dict(file=path.name, sha256=digest(path), font=family, size=size))
        path = root / f"{tag}.webm"
        keys = gate["development"] + gate["heldOut"]
        cmd = ["ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
               "-s", f"{WIDTH}x{HEIGHT}", "-r", str(FPS), "-i", "pipe:0", "-an", "-c:v", "libvpx-vp9",
               "-threads", "2", "-deadline", "realtime", "-cpu-used", "8", "-b:v", "0", "-crf", "30",
               "-pix_fmt", "yuv420p", "-fflags", "+bitexact", path]
        with subprocess.Popen(cmd, stdin=subprocess.PIPE) as encoder:
            for i, cue in enumerate(keys):
                suffix = "practice-0-32" if cue == "practice" else cue
                cap = Image.open(captions / f"{tag}-{suffix}.png").convert("RGBA")
                for j in range(gate["cueSeconds"]*FPS):
                    frame = shot(scene, i*gate["cueSeconds"]*FPS+j)
                    frame.paste(cap, (0, 420), cap)
                    encoder.stdin.write(frame.tobytes())
            encoder.stdin.close()
            if encoder.wait():
                raise RuntimeError(f"Encoding failed for {tag}")
        media.append(dict(tag=tag, fonts=fonts[tag], frames=records, clip=path.name, sha256=digest(path)))
    (root / "media.json").write_text(json.dumps(media, indent=2), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    make_media(parser.parse_args().output.resolve())
