"""Real fixture window, shipped Core OCR and a test subtitle label. Windows only."""

import ctypes
import json
import os
import subprocess
import time
from ctypes import wintypes
from pathlib import Path

from PIL import ImageGrab
from tokenizers import Tokenizer


def canonical(text):
    return "".join(c for c in text.casefold() if c.isalnum())


def run(args, generate):
    root = args.output.with_suffix(".playback")
    root.mkdir(exist_ok=False)
    probe = json.loads(args.probe.read_text(encoding="utf-8-sig"))
    screens = [s for s in probe["Screens"] if s["Internal"]]
    if probe["InputDesktop"] != "Default" or len(screens) != 1:
        raise RuntimeError(
            "Expected an unlocked desktop with one identified internal screen"
        )
    screen = screens[0]
    left, top = screen["X"] + 64, screen["Y"] + 120
    if screen["Width"] < 1400 or screen["Height"] < 900:
        raise RuntimeError("Insufficient internal display area")
    u = ctypes.windll.user32
    u.SetThreadDpiAwarenessContext(ctypes.c_void_p(-4))
    tokenizer = Tokenizer.from_file(str(args.tokenizer))
    scenario = json.loads(
        (args.video.parent / "scenario.json").read_text(encoding="utf-8-sig")
    )
    cues = scenario["segments"]
    if len(cues) != 30 or any(
        c["duration"] != 1 or c["onset"] != i for i, c in enumerate(cues)
    ):
        raise ValueError("Expected the rapid-dialogue-30s fixture")
    flags = subprocess.CREATE_NO_WINDOW
    core = subprocess.Popen(
        [args.core],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        creationflags=flags,
    )
    seq = 0

    def invoke(method, params, pixels=b""):
        nonlocal seq
        seq += 1
        header = {"id": seq, "api": 1, "method": method, "params": params}
        if pixels:
            header["payloadBytes"] = len(pixels)
        core.stdin.write(json.dumps(header).encode() + b"\n" + pixels)
        core.stdin.flush()
        reply = json.loads(core.stdout.readline())
        if reply.get("id") != seq or "error" in reply:
            raise RuntimeError(str(reply.get("error", "Core reply mismatch")))
        return reply["result"]

    player = None
    results = []
    try:
        invoke(
            "hello",
            {
                "client": "sub1",
                "profile": "development",
                "expectedVersion": "0.2.3",
                "storageRoot": str(root / "ocr"),
            },
        )
        options = {"engine": "ppOcrV6", "maxThreads": 2}
        invoke("ocrInitialize", options)
        player = subprocess.Popen(
            [
                "pwsh",
                "-NoProfile",
                "-STA",
                "-File",
                Path(__file__).with_name("playback-window.ps1"),
                "-Video",
                args.video.resolve(),
                "-Run",
                root.resolve(),
                "-Left",
                str(left),
                "-Top",
                str(top),
            ],
            creationflags=flags,
        )
        deadline = time.monotonic() + 52
        clock = root / "clock.jsonl"
        last = -1
        while time.monotonic() < deadline and player.poll() is None:
            if not clock.exists():
                time.sleep(0.04)
                continue
            rows = clock.read_bytes().splitlines()
            if not rows or not rows[-1].endswith(b"}"):
                time.sleep(0.01)
                continue
            state = json.loads(rows[-1])
            pos = state["stageMs"]
            if state["ended"] or pos >= 29980:
                break
            case = int(pos // 1000)
            if state["width"] != 1280 or case == last or pos % 1000 < 120:
                time.sleep(0.015)
                continue
            last = case
            hwnd = wintypes.HWND(state["hwnd"])
            owner, rect = wintypes.DWORD(), wintypes.RECT()
            u.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
            if owner.value != player.pid or not u.GetWindowRect(
                hwnd, ctypes.byref(rect)
            ):
                raise RuntimeError("Test window ownership lost")
            if (rect.left, rect.top, rect.right, rect.bottom) != (
                left,
                top,
                left + 1280,
                top + 720,
            ):
                raise RuntimeError("Test window left its verified bounds")
            start = time.perf_counter()
            image = ImageGrab.grab(window=state["hwnd"])
            if image.size != (1280, 720):
                raise RuntimeError(f"Test window capture geometry {image.size}")
            crop = image.crop((32, 495, 1248, 710)).resize((912, 161))
            result = invoke(
                "ocrRecognizeBgra",
                dict(
                    options,
                    width=crop.width,
                    height=crop.height,
                    stride=crop.width * 4,
                    timeoutMs=4000,
                ),
                crop.convert("RGBA").tobytes("raw", "BGRA"),
            )
            source = result["text"].strip()
            matched = canonical(source) == canonical(" ".join(cues[case]["lines"]))
            row = {
                "id": case,
                "capture_phase_ms": pos - 1000 * case,
                "ocr_match": matched,
                "capture_ocr_ms": (time.perf_counter() - start) * 1000,
            }
            results.append(row)
            if not matched:
                continue
            prompt = (
                "<｜hy_begin▁of▁sentence｜><｜hy_User｜>Translate the following segment into Chinese, without additional explanation.\n\n"
                + source
                + "<｜hy_Assistant｜>"
            )
            tokens = tokenizer.encode(prompt, add_special_tokens=False).ids
            _, text, first, total = generate(tokens)
            row.update(first_ms=first, model_ms=total, text=text)
            update = root / "pending.json"
            update.write_text(json.dumps({"id": case, "text": text}), encoding="utf-8")
            os.replace(update, root / "translation.json")
        timeline = [
            json.loads(s) for s in clock.read_bytes().splitlines() if s.endswith(b"}")
        ]
        furthest = max(
            (s["stageMs"] for s in timeline if s["width"] == 1280), default=0
        )
        if furthest < 29500 or not any(r["ocr_match"] for r in results):
            raise RuntimeError(
                f"Invalid playback: reached {furthest} ms, {sum(r['ocr_match'] for r in results)} OCR matches"
            )
        for row in results:
            displayed = next(
                (s["stageMs"] for s in timeline if s["shown"] == row["id"]), None
            )
            row["shown_after_onset_ms"] = (
                None if displayed is None else displayed - row["id"] * 1000
            )
        return {
            "fixture": scenario["id"],
            "furthest_video_ms": furthest,
            "cues": 30,
            "rows": results,
        }
    finally:
        if player:
            (root / "quit").touch()
            try:
                player.wait(timeout=5)
            except subprocess.TimeoutExpired:
                player.terminate()
                player.wait(timeout=5)
        core.stdin.close()
        try:
            core.wait(timeout=5)
        except subprocess.TimeoutExpired:
            core.kill()
            core.wait()
