"""Prepare the isolated development partition with the selected Core executable."""
import argparse
import json
import os
from pathlib import Path
import subprocess

LOCK = Path(__file__).resolve().parents[2] / "config" / "meowcal-core.lock.json"


def prepare(core, scratch, legacy_root=None):
    core_version = json.loads(LOCK.read_text(encoding="utf-8"))["coreVersion"]
    scratch.mkdir(parents=True, exist_ok=True)
    for directory in ("local", "roaming", "temp"):
        (scratch / directory).mkdir(exist_ok=True)
    env = {**os.environ, "LOCALAPPDATA": str(scratch / "local"), "APPDATA": str(scratch / "roaming")}
    with subprocess.Popen([core], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          text=True, encoding="utf-8", env=env) as proc:
        def call(method, **params):
            proc.stdin.write(json.dumps(dict(api=1, id=1, method=method, params=params)) + "\n")
            proc.stdin.flush()
            while line := proc.stdout.readline():
                reply = json.loads(line)
                if "error" in reply:
                    raise RuntimeError(f"{method}: {reply['error']}")
                if "result" in reply:
                    return reply["result"]
            raise RuntimeError(f"Core exited during {method}")

        try:
            hello = call("hello", client="sub1", profile="development", expectedVersion=core_version,
                         forceCpu=True, storageRoot=str(scratch / "store"),
                         legacyRoots=[str(legacy_root)] if legacy_root else [])
            if "ocrRecognizerPacks" not in hello["capabilities"]:
                raise RuntimeError("Core does not advertise pack support")
            installed = call("ocrLanguages")["languages"]
            print("Installed Windows OCR:", installed, flush=True)
            for pack in call("languages")["packs"]:
                print("Installing", pack["id"], flush=True)
                call("ocrPackInstall", id=pack["id"])
            catalog = call("languages")
            if not all(pack["installed"] for pack in catalog["packs"]):
                raise RuntimeError("Pack installation incomplete")
            print("Installing HY-MT", flush=True)
            status = call("install")
            return dict(windows=installed, packs=[p["id"] for p in catalog["packs"]],
                        storage=hello["storageRoot"], runtime=status["managedConfig"])
        finally:
            proc.stdin.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("core", type=Path)
    parser.add_argument("scratch", type=Path)
    parser.add_argument("--legacy-root", type=Path, help="Prepared scratch HY-MT import directory")
    args = parser.parse_args()
    root = args.scratch.resolve()
    result = prepare(args.core.resolve(strict=True), root,
                     args.legacy_root.resolve(strict=True) if args.legacy_root else None)
    (root / "installed.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
