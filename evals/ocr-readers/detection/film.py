"""Compare Core builds on a stretch of a real film with authored subtitles.

    python film.py FILM --start 28 --seconds 40 BEFORE.exe AFTER.exe

Each build reads the same strips, one every 250 ms or as soon as the last read
is done, in the order given and then in reverse. The CPU time covers the whole
Core process. Replies are
compared with the first build's, read by read. Needs FFmpeg on the path and
the `numpy`, `pillow` and `psutil` packages.
"""

import argparse
import json
import os
import re
import subprocess
import time
from pathlib import Path

import numpy as np
import psutil
from PIL import Image, ImageDraw, ImageFont

STEP = 0.25
LINES = [
    "Did you bring the map?",
    "Then we follow the river\nand hope the bridge still stands.",
    "Quiet. Someone is coming.",
    "It was only the wind.",
    "Not yet.",
    "Turn left at the old station,\nthen keep going until you see water.",
    "Hold on to the rope.",
]
FONT = "arial.ttf" if os.name == "nt" else "LiberationSans-Regular.ttf"


def strips(args):
    """BGRA strips from the lower part of the picture on a 2560 pixel wide screen."""
    width, height = args.width, args.height
    place = f"scale=2560:-2:flags=bicubic,crop={width}:{height}:(in_w-out_w)/2:in_h-out_h-20"
    command = ["ffmpeg", "-v", "error", "-ss", str(args.start), "-t", str(args.seconds)]
    command += ["-i", args.film, "-an", "-vf", f"fps={1 / STEP},{place}"]
    command += ["-pix_fmt", "bgra", "-f", "rawvideo", "-"]
    raw = subprocess.run(command, stdout=subprocess.PIPE, check=True).stdout
    frames = np.frombuffer(raw, np.uint8).reshape(-1, height, width, 4)
    font = ImageFont.truetype(args.font, args.size)
    for index, frame in enumerate(frames):
        picture = Image.fromarray(frame.copy())
        cue, within = divmod(index, 10)
        # 1.75 seconds of dialogue, then 0.75 seconds without.
        if within < 7:
            ImageDraw.Draw(picture).multiline_text(
                (width / 2, height / 2), LINES[cue % len(LINES)], anchor="mm", align="center",
                font=font, fill=(255, 255, 255, 255), stroke_width=3, stroke_fill=(0, 0, 0, 255),
            )
        yield picture.tobytes()


class Core:
    def __init__(self, path, storage):
        env = {**os.environ, "TOKIO_WORKER_THREADS": "2"}
        self.child = psutil.Popen(
            [path], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env
        )
        manifest = Path(__file__).parents[3] / "core/Cargo.toml"
        version = re.search(r'^version = "(.+)"', manifest.read_text("utf-8"), re.M)[1]
        hello = {"client": "sub1", "profile": "development", "expectedVersion": version}
        reply = self.ask("hello", {**hello, "forceCpu": True, "storageRoot": storage})
        self.area = {"subtitleArea": 1} if "ocrSubtitleArea" in reply["capabilities"] else {}
        self.ask("ocrInitialize", {"engine": "ppOcrV6", "maxThreads": 4})

    def ask(self, method, params, pixels=b""):
        request = {"api": 1, "id": 1, "method": method, "params": params, "payloadBytes": len(pixels)}
        self.child.stdin.write(json.dumps(request).encode() + b"\n" + pixels)
        self.child.stdin.flush()
        reply = json.loads(self.child.stdout.readline())
        if reply.get("result") is None:
            raise SystemExit(f"{method} failed: {reply.get('error')}")
        return reply["result"]

    def cpu(self):
        times = self.child.cpu_times()
        return times.user + times.system


def play(path, frames, args):
    core = Core(path, str(Path(args.storage).resolve()))
    size = {"width": args.width, "height": args.height, "stride": args.width * 4}
    params = {"engine": "ppOcrV6", "maxThreads": 4, "timeoutMs": 30000, **size, **core.area}
    try:
        for _ in range(3):
            core.ask("ocrRecognizeBgra", params, frames[0])
        waits, replies = [], []
        spent, start = core.cpu(), time.perf_counter()
        for index, frame in enumerate(frames):
            time.sleep(max(0, start + index * STEP - time.perf_counter()))
            asked = time.perf_counter()
            replies.append(core.ask("ocrRecognizeBgra", params, frame))
            waits.append(1000 * (time.perf_counter() - asked))
        return core.cpu() - spent, time.perf_counter() - start, waits, replies
    finally:
        core.child.stdin.close()
        core.child.wait()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("film")
    parser.add_argument("cores", nargs="+")
    parser.add_argument("--start", type=float, default=0)
    parser.add_argument("--seconds", type=float, default=40)
    parser.add_argument("--width", type=int, default=1600)
    parser.add_argument("--height", type=int, default=220)
    parser.add_argument("--size", type=int, default=54, help="font size in pixels")
    parser.add_argument("--font", default=FONT)
    parser.add_argument("--storage", default="isolated-core")
    args = parser.parse_args()
    frames = list(strips(args))
    first = None
    for path in args.cores + args.cores[::-1]:
        cpu, elapsed, waits, replies = play(path, frames, args)
        first = first or replies
        different = sum(a != b for a, b in zip(first, replies))
        p50, p95 = np.percentile(waits, [50, 95])
        print(
            f"{path}: {cpu:.1f} s CPU for {len(frames)} reads in {elapsed:.0f} s, "
            f"p50 {p50:.0f} ms, p95 {p95:.0f} ms, {different} replies differ"
        )


if __name__ == "__main__":
    main()
