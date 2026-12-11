"""Prepend the same practice cue to each of the four original clip bitstreams."""
import argparse
import json
from pathlib import Path
import subprocess

from media import digest


def prepare(root):
    records = json.loads((root/"media.json").read_text(encoding="utf-8"))
    for row in records:
        tag = row["tag"]
        warmup, *clips = row["clips"]
        row["blocks"] = []
        for i, clip in enumerate(clips, 1):
            playlist = root / f"{tag}-block{i}.ffconcat"
            sources = (warmup, clip)
            for source in sources:
                if digest(root/source["file"]) != source["sha256"]:
                    raise ValueError("Source clip changed")
            playlist.write_text("".join(f"file '{s['file']}'\n" for s in sources), encoding="ascii")
            video = root / f"{tag}-block{i}.webm"
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "1",
                            "-i", playlist, "-c", "copy", "-fflags", "+bitexact", video], check=True)
            row["blocks"].append(dict(clip=video.name,sha256=digest(video)))
    (root/"blocks.json").write_text(json.dumps(records, indent=2)+"\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("media", type=Path)
    prepare(parser.parse_args().media)
