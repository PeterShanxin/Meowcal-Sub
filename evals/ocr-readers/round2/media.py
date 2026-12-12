"""Create four independently playable authored clips, then join them for native playback."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import csv
from functools import partial
import hashlib
import json
from pathlib import Path
import subprocess

from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
FPS = 12


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def backdrop(clip):
    colors = [("#7994a4", "#765744"), ("#98bcca", "#52734b"),
              ("#b5a082", "#695d54"), ("#445279", "#705766")]
    sky, floor = colors[max(0, clip-1)]
    image = Image.new("RGB", (960, 540), sky)
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 330, 960, 540), fill=floor)
    if clip <= 1:
        for x in range(40, 930, 115):
            draw.rectangle((x, 85, x+90, 295), fill="#67534b", outline="#daba91", width=6)
            draw.line((x+20, 180, x+70, 180), fill="#dbbf98", width=4)
    elif clip == 2:
        for x in range(20, 960, 100):
            draw.rectangle((x+38, 150, x+46, 340), fill="#7f6346")
            draw.ellipse((x, 96, x+88, 220), fill="#477954")
    elif clip == 3:
        for x in range(30, 920, 134):
            draw.ellipse((x, 110, x+105, 215), fill="#e7dac0", outline="#705843", width=6)
            draw.line((x+50, 140, x+52, 165, x+78, 175), fill="#493c3c", width=5)
    else:
        for x in range(-40, 920, 160):
            draw.rectangle((x+22, 150, x+135, 333), fill="#b37c55")
            draw.polygon(((x, 178), (x+27, 119), (x+125, 119), (x+154, 178)), fill="#934c53")
    for y in range(350, 540, 18):
        draw.line((0, y, 959, y), fill=sky, width=1)
    return image


def encode(root, tag, clip):
    count = 10 if clip else 1
    scene = backdrop(clip)
    path = root / f"{tag}-{clip}.webm"
    command = ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
               "-s", "960x540", "-r", str(FPS), "-i", "pipe:0", "-an", "-c:v", "libvpx-vp9",
               "-threads", "2", "-deadline", "realtime", "-cpu-used", "8", "-crf", "30",
               "-b:v", "0", "-pix_fmt", "yuv420p", "-fflags", "+bitexact", str(path)]
    with subprocess.Popen(command, stdin=subprocess.PIPE) as proc:
        for line in range(1, count+1):
            key = f"{clip}-{line}" if clip else "practice-0-32"
            with Image.open(root / "captions" / f"{tag}-{key}.png") as source:
                caption = source.convert("RGBA")
            alpha = caption.getchannel("A")
            masks = [alpha.point(lambda p, gain=g: round(p*gain/4)) for g in (1, 2, 3, 4)]
            for frame in range(24):
                image = scene.copy()
                x = (90*clip + ((line-1)*24+frame)*3) % 1000 - 40
                draw = ImageDraw.Draw(image)
                draw.ellipse((x, 359, x+46, 410), fill="#b49972")
                draw.line((x, 412, x+80, 490), fill="#574f4a", width=6)
                mask = masks[min(frame, 23-frame, 3)] if clip else alpha
                image.paste(caption, (0, 420), mask)
                proc.stdin.write(image.tobytes())
        proc.stdin.close()
        if proc.wait():
            raise RuntimeError(f"Encoding failed for {tag}, clip {clip}")
    return dict(file=path.name, sha256=digest(path))


def render(root, tag):
    clips = [encode(root, tag, clip) for clip in range(5)]
    playlist = root / f"{tag}.ffconcat"
    playlist.write_text("".join(f"file '{c['file']}'\n" for c in clips), encoding="ascii")
    combined = root / f"{tag}.webm"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "1", "-i",
                    playlist, "-c", "copy", "-fflags", "+bitexact", combined], check=True)
    return dict(tag=tag, clip=combined.name, sha256=digest(combined), clips=clips)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--jobs", type=int, default=2)
    parser.add_argument("--tags", help="Comma-separated language tags to encode; the manifest lists only these")
    args = parser.parse_args()
    root = args.output.resolve()
    corpus = HERE / "dialogue.tsv"
    with corpus.open(encoding="utf-8") as stream:
        tags = sorted({r["tag"] for r in csv.DictReader(stream, delimiter="\t")})
    if args.tags is not None:
        wanted = {tag.strip() for tag in args.tags.split(",")}
        if "" in wanted:
            parser.error("Expected a nonempty list of language tags")
        if unknown := set(wanted) - set(tags):
            parser.error(f"Unknown tags: {', '.join(sorted(unknown))}")
        tags = sorted(wanted)
    subprocess.run(["pwsh", "-NoProfile", "-STA", "-File", HERE.parent / "render.ps1",
                    root / "captions", corpus], check=True)
    with ThreadPoolExecutor(args.jobs) as pool:
        records = list(pool.map(partial(render, root), tags))
    (root / "media.json").write_text(json.dumps(records, indent=2)+"\n", encoding="utf-8")
