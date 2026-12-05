"""Replay authored frames through Core API 1 and compare complete raw results."""

import argparse
import hashlib
import json
import subprocess
import tempfile
import time
from pathlib import Path

from PIL import Image

from benchmark_launch import snapshot


def frames(root):
    fixtures = root / "core/tests/fixtures/ocr"
    english = Image.open(fixtures / "subtitle-en.png").convert("RGB")
    chinese = Image.open(fixtures / "subtitle-zh.png").convert("RGB")
    blank = Image.new("RGB", english.size, (8, 10, 12))
    wide = english.resize((1440, 144))
    pair = Image.new("RGB", (1440, 288))
    pair.paste(wide)
    pair.paste(chinese.resize((1440, 144)), (0, 144))
    result = {}
    for name, image in [
        ("blank", blank),
        ("english", english),
        ("chinese", chinese),
        ("fade", Image.blend(blank, english, 0.30)),
        ("two-lines", pair),
    ]:
        result[name] = (
            image.width,
            image.height,
            image.convert("RGBA").tobytes("raw", "BGRA"),
        )
    return result


def expected_signatures(reference):
    if reference is None:
        return {}
    signatures = {}
    for line in reference.read_text(encoding="utf-8").splitlines():
        row = json.loads(line)
        if (
            "case" in row
            and signatures.setdefault(row["case"], row["signature"]) != row["signature"]
        ):
            raise ValueError(f"Unstable reference output for {row['case']}")
    return signatures


def replay(core, version, root, repeats, client, threads, output, reference=None):
    signatures = expected_signatures(reference)
    with (
        tempfile.TemporaryDirectory() as store,
        output.open("x", encoding="utf-8") as out,
    ):
        cases = frames(root)
        if reference and signatures.keys() != cases.keys():
            raise ValueError("Reference fixture set differs from the replay")
        child = subprocess.Popen(
            [core],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        sequence = 0

        def invoke(method, params, payload=b""):
            nonlocal sequence
            sequence += 1
            msg = {"id": sequence, "api": 1, "method": method, "params": params}
            if payload:
                msg["payloadBytes"] = len(payload)
            child.stdin.write(json.dumps(msg).encode() + b"\n")
            if payload:
                child.stdin.write(payload)
            child.stdin.flush()
            response = json.loads(child.stdout.readline())
            if response.get("id") != sequence or "error" in response:
                raise RuntimeError(response)
            return response["result"]

        def record(data):
            out.write(json.dumps(data, ensure_ascii=False) + "\n")
            out.flush()

        try:
            invoke(
                "hello",
                {
                    "client": client,
                    "profile": "development",
                    "expectedVersion": version,
                    "storageRoot": store,
                },
            )
            options = {"engine": "ppOcrV6", "maxThreads": threads}
            stamp = time.perf_counter()
            invoke("ocrInitialize", options)
            init_ms = round(1000 * (time.perf_counter() - stamp), 2)
            with core.open("rb") as binary:
                digest = hashlib.file_digest(binary, "sha256").hexdigest()
            record(
                {
                    "init_ms": init_ms,
                    "sha256": digest,
                    "version": version,
                    "client": client,
                    "threads": threads,
                    "ready": snapshot(child),
                }
            )
            for cycle in range(repeats + 1):
                for case, (width, height, payload) in cases.items():
                    before = snapshot(child)
                    start = time.perf_counter()
                    response = invoke(
                        "ocrRecognizeBgra",
                        dict(
                            **options,
                            width=width,
                            height=height,
                            stride=width * 4,
                            timeoutMs=10000,
                        ),
                        payload,
                    )
                    ms = (time.perf_counter() - start) * 1000
                    after = snapshot(child)
                    signature = hashlib.sha256(
                        json.dumps(response, sort_keys=True).encode()
                    ).hexdigest()
                    record(
                        {
                            "cycle": cycle,
                            "case": case,
                            "ms": round(ms, 2),
                            "signature": signature,
                            "line_count": len(response["lines"]),
                            "cpu_s": round(after["cpu_s"] - before["cpu_s"], 6),
                            "private_mib": after["private_mib"],
                            "peak_ws_mib": after["peak_ws_mib"],
                            "peak_commit_mib": after["peak_commit_mib"],
                        }
                    )
                    if reference and signature != signatures[case]:
                        raise ValueError(
                            f"OCR result differs for {case}, cycle {cycle}"
                        )
            invoke("shutdown", {})
            child.stdin.close()
            if child.wait(timeout=10) != 0:
                raise RuntimeError("Core shutdown failed")
        finally:
            if child.poll() is None:
                child.kill()
                child.wait(timeout=10)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--core", required=True, type=Path)
    parser.add_argument("--repo", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument(
        "--version", required=True, help="Expected Core version for the API handshake"
    )
    parser.add_argument("--client", default="sub1", choices=["sub1", "sub2"])
    parser.add_argument("--threads", type=int, choices=range(1, 5), default=2)
    parser.add_argument("--repeats", type=int, default=10)
    parser.add_argument(
        "--reference",
        type=Path,
        help="Require complete OCR result parity with this baseline JSONL",
    )
    args = parser.parse_args()
    if args.repeats < 1:
        parser.error("--repeats must be positive")
    replay(
        args.core,
        args.version,
        args.repo,
        args.repeats,
        args.client,
        args.threads,
        args.output,
        args.reference,
    )
