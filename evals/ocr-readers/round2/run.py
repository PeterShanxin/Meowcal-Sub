"""Wait for a quiet native Windows host and acquire whole ABBA comparisons."""
import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time

from quiet import Monitor
from text_identity import text_ids
from workload import incomplete_legs

HERE = Path(__file__).resolve().parent


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def matrix(root):
    windows = {}
    for tag in load(root / "installed.json")["windows"]:
        language = tag.split("-")[0]
        if language == "zh":
            language = "zh-Hant" if any(x in tag for x in ("Hant","TW","HK","MO")) else "zh-Hans"
        windows.setdefault(language, []).append("windows:"+tag)
    pins = load(HERE.parents[2] / "core/config/ocr-packs.v1.json")
    packs = {tag: "pack:"+p["id"] for p in pins for tag in p["tags"]}
    embedded = {"pt","it","nl","cs","ms","fil","tr","pl","id","yue","vi"}
    for fixture in load(root / "round2-media/media.json"):
        tag = fixture["tag"]
        readers = windows.get(tag, []).copy()
        if tag in packs:
            readers.append(packs[tag])
        elif tag in embedded:
            readers.append("embedded")
        for reader in readers:
            yield tag, reader


def dump(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2)+"\n", encoding="utf-8")
    tmp.replace(path)


@contextmanager
def owned_player(command, attempt):
    with (attempt/"driver.log").open("w", encoding="utf-8") as log:
        proc = subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT)
        try:
            yield proc
        finally:
            if proc.poll() is None:
                for signal in ("stop-after-leg","start-comparison","close-sessions"):
                    (attempt/signal).touch()
                try:
                    proc.wait(timeout=45)
                except subprocess.TimeoutExpired:
                    subprocess.run(["taskkill.exe","/pid",str(proc.pid),"/t","/f"],
                                   capture_output=True, check=False)
                    proc.wait(timeout=10)


def record_workload(attempt, audit):
    expected = load(HERE.parent / "gate.json")["amendment"]["linesPerClip"]
    missing = incomplete_legs(attempt / "native", expected)
    if missing:
        audit["violations"]["incomplete-translation-load"] = missing
        dump(attempt / "load.json", audit)
    return not missing


def reusable(directory):
    receipt = directory / "accepted.json"
    if not receipt.exists():
        return False
    attempt = directory / load(receipt)["attempt"]
    if record_workload(attempt, load(attempt / "load.json")):
        return True
    receipt.replace(attempt / "invalidated-receipt.json")
    return False


def acquire(root, output, app, core, tag, reader, clip, backoff):
    directory = output / (tag+"_"+reader.replace(":", "-")) / f"clip-{clip}"
    directory.mkdir(parents=True, exist_ok=True)
    if (directory / "accepted.json").exists():
        return True
    owner = os.getpid()
    monitor = Monitor()
    number = len(list(directory.glob("attempt-*"))) + 1
    audit = dict(tag=tag, reader=reader, clip=clip, preflight=[], samples=0, peakForeignCores=0, violations={})
    quiet = 0
    clear_since = None
    wait_seconds = 60 if backoff or number > 1 else 0
    last = None
    while True:
        sample = monitor.sample(owner)
        classes = sample["classes"]
        if classes:
            quiet = 0
            clear_since = None
            wait_seconds = 60
            audit["preflight"].clear()
            for name in classes:
                audit.setdefault("waitSamples", {}).setdefault(name, 0)
                audit["waitSamples"][name] += 1
        else:
            quiet += 1
            if clear_since is None:
                clear_since = time.monotonic()
            audit["preflight"].append(sample)
            audit["preflight"] = audit["preflight"][-3:]
        if classes != last and classes:
            print("Waiting:", ", ".join(classes), flush=True)
        last = classes
        if quiet >= 3 and time.monotonic()-clear_since >= wait_seconds:
            break
        time.sleep(2)
    attempt = directory / f"attempt-{number:03d}"
    attempt.mkdir()
    print(tag, reader, "clip", clip, attempt.name, flush=True)
    command = ["node", HERE.parent / "run.mjs", "--round2", "--app", app, "--core", core,
               "--tag", tag, "--reader", reader, "--root", root,
               "--output", (attempt / "native").relative_to(root),
               "--guardStop", attempt / "stop-after-leg", "--staged", "--block", str(clip)]
    with owned_player(command, attempt) as proc:
        started = ended = False
        quiet_after_setup = []
        audit["setupWaitSamples"] = {}
        slots = []
        audit["peakParkedServerCores"] = 0
        while True:
            if not slots and (attempt/"staged.ready").exists():
                slots = load(attempt/"slots.json")
            active_file = attempt/"active-app"
            active = int(active_file.read_text()) if active_file.exists() else None
            sample = monitor.sample(owner, slots, active)
            if not started and (attempt / "staged.ready").exists():
                if sample["classes"]:
                    quiet_after_setup.clear()
                    for name in sample["classes"]:
                        audit["setupWaitSamples"][name] = audit["setupWaitSamples"].get(name, 0)+1
                else:
                    quiet_after_setup.append(sample)
                if len(quiet_after_setup) >= 3:
                    audit["preparationPreflight"] = audit["preflight"]
                    audit["preflight"] = quiet_after_setup[-3:]
                    (attempt / "start-comparison").touch()
                    started = True
            elif started and not ended:
                audit["samples"] += 1
                audit["peakForeignCores"] = max(audit["peakForeignCores"], sample["foreignCores"])
                audit["peakParkedServerCores"] = max(audit["peakParkedServerCores"], sample["parkedServerCores"])
                for name in sample["classes"]:
                    audit["violations"][name] = audit["violations"].get(name, 0) + 1
                if sample["classes"] and not (attempt / "stop-after-leg").exists():
                    (attempt / "stop-after-leg").touch()
                    print("Finishing current leg, then discarding comparison:", sample["classes"], flush=True)
                if (attempt / "measurement-ended").exists():
                    (attempt / "close-sessions").touch()
                    ended = True
            if proc.poll() is not None:
                break
            time.sleep(2)
    audit["exit"] = proc.returncode
    dump(attempt / "load.json", audit)
    if proc.returncode:
        raise RuntimeError(f"Native playback failed. See {attempt.name}/driver.log")
    if not audit["violations"] and ended and record_workload(attempt, audit):
        dump(directory / "accepted.json", dict(attempt=attempt.name))
        monitor.counters.close()
        return True
    if not ended:
        raise RuntimeError("Comparison did not finish its measured interval")
    print("Discarding comparison:", audit["violations"], flush=True)
    monitor.counters.close()
    return False


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("root","output","app","core"):
        parser.add_argument(arg, type=Path)
    args = parser.parse_args()
    root, output, app, core = (p.resolve() for p in (args.root,args.output,args.app,args.core))
    if not output.is_relative_to(root) or output == root:
        sys.exit("Output must be inside scratch")
    os.environ.update(LOCALAPPDATA=str(root/"local"), APPDATA=str(root/"roaming"),
                      TEMP=str(root/"temp"), TMP=str(root/"temp"))
    output.mkdir(exist_ok=True)
    plan = list(matrix(root))
    text_files = dict(corpus=HERE/"dialogue.tsv", gate=HERE.parent/"gate.json")
    header = dict(mode="clip-abba", app=digest(app), core=digest(core),
                  media=digest(root/"round2-media/blocks.json"),
                  windows=load(root/"installed.json")["windows"], plan=[list(p) for p in plan])
    header.update({key:text_ids(path)[0] for key,path in text_files.items()})
    marker = output / "identity.json"
    if marker.exists():
        saved = load(marker)
        for key,path in text_files.items():
            if saved[key] in text_ids(path):
                header[key] = saved[key]
        if saved != header:
            sys.exit("Run identity changed. Use a new output directory.")
    else:
        dump(marker, header)
    def folder(pair):
        return output / (pair[0]+"_"+pair[1].replace(":", "-")) / f"clip-{pair[2]}"

    blocks = [(tag, reader, clip) for tag, reader in plan for clip in range(1,5)]
    pending = [pair for pair in blocks if not reusable(folder(pair))]
    pending.sort(key=lambda pair:(len(list(folder(pair).glob("attempt-*"))), pair[0] != "ko"))
    backoff = any(output.glob("*/*/*/load.json"))
    while pending:
        tag, reader, clip = pending.pop(0)
        passed_load_check = acquire(root, output, app, core, tag, reader, clip, backoff)
        backoff = not passed_load_check
        if backoff:
            pending.append((tag, reader, clip))
