"""Check generated practice images with the release example. Use native playback for admission."""
import argparse
import csv
import json
import os
from pathlib import Path
import subprocess
import unicodedata

from PIL import Image

from media import HERE, digest


def run(root, native_run, example, core):
    plan = json.loads((native_run / "run.json").read_text(encoding="utf-8"))
    if digest(core) != plan["core"]:
        raise ValueError("Core must match the native run")
    media = json.loads((root / "media/media.json").read_text(encoding="utf-8"))
    truth = {r["tag"]:r["practice"] for r in csv.DictReader(
        (HERE / "dialogue.tsv").read_text(encoding="utf-8").splitlines(), delimiter="\t")}
    work = native_run / "synthetic"
    work.mkdir(exist_ok=True)
    env = {**os.environ, "MEOWCAL_CORE_EXECUTABLE":str(core),"MEOWCAL_BENCH_STORAGE":str(root/"store"),
           "LOCALAPPDATA":str(root/"local"),"APPDATA":str(root/"roaming")}
    scores = []
    measured = set()
    for pair in plan["plan"]:
        tag = pair["tag"]
        frames = next(item["frames"] for item in media if item["tag"] == tag)
        for reader in sorted({pair["baseline"],pair["candidate"]}-{None}):
            if (tag, reader) in measured:
                continue
            passed = []
            for frame in frames:
                png = root / "media" / frame["file"]
                if digest(png) != frame["sha256"]:
                    raise ValueError("Practice image digest mismatch")
                with Image.open(png) as image:
                    band = image.crop((0,420,960,516)).convert("RGBA")
                pixels = work / "strip.bgra"
                pixels.write_bytes(band.tobytes("raw","BGRA"))
                output = work / "reading.json"
                command = [example, pixels, "960", "96", reader.removeprefix("windows:"), "raw", "1", "1", output]
                subprocess.run(command, env=env, stdout=subprocess.DEVNULL, check=True, timeout=90)
                result = json.loads(output.read_text(encoding="utf-8"))["outputs"][0]["text"]
                passed.append(unicodedata.normalize("NFC", result) == unicodedata.normalize("NFC", truth[tag]))
            scores.append(dict(tag=tag,reader=reader,frames=len(passed),exact=sum(passed)))
            measured.add((tag, reader))
    return dict(example=digest(example),core=plan["core"],readings=scores)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for argument in ("root","run","example","core","output"):
        parser.add_argument(argument,type=Path)
    args = parser.parse_args()
    report = run(args.root.resolve(),args.run.resolve(),args.example.resolve(),args.core.resolve())
    args.output.write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
