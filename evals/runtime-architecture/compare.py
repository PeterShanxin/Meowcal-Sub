"""Paired Windows inference probe. Only authored inputs enter the local worker."""

import argparse
import ctypes
import hashlib
import http.client
import json
import os
import queue
import secrets
import socket
import subprocess
import threading
import time
from ctypes import wintypes
from pathlib import Path

import psutil

HERE = Path(__file__).resolve().parent
CLOCK = time.perf_counter


def milliseconds(start):
    return round((CLOCK() - start) * 1000, 3)


def system_memory():
    # PERFORMANCE_INFORMATION uses SIZE_T page counts on 64-bit Windows.
    class Info(ctypes.Structure):
        _fields_ = (
            [("cb", wintypes.DWORD)]
            + [
                (k, ctypes.c_size_t)
                for k in (
                    "commit",
                    "limit",
                    "peak",
                    "physical",
                    "available",
                    "cache",
                    "kernel",
                    "paged",
                    "nonpaged",
                    "page",
                )
            ]
            + [(k, wintypes.DWORD) for k in ("handles", "processes", "threads")]
        )

    info = Info()
    info.cb = ctypes.sizeof(info)
    if not ctypes.windll.psapi.GetPerformanceInfo(ctypes.byref(info), info.cb):
        raise ctypes.WinError()
    return {
        "commit_mib": round(info.commit * info.page / 2**20, 1),
        "available_mib": round(info.available * info.page / 2**20, 1),
    }


def receive_lines(stream, events):
    try:
        for line in stream:
            events.put(line.strip())
    finally:
        events.put(None)


def query(port, key, route, payload=None, stream=False):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=45)
    start = CLOCK()
    try:
        data = (
            json.dumps(payload, ensure_ascii=False).encode()
            if payload is not None
            else None
        )
        conn.request(
            "POST" if data else "GET",
            route,
            data,
            {"Content-Type": "application/json", "Authorization": "Bearer " + key},
        )
        response = conn.getresponse()
        if response.status != 200:
            raise RuntimeError(f"{route} {response.status} {response.read(500)!r}")
        if not stream:
            return json.load(response)
        tokens = []
        parts = []
        first_ms = None
        for line in response:
            if not line.startswith(b"data: "):
                continue
            body = line[6:].strip()
            if body == b"[DONE]":
                break
            chunk = json.loads(body)
            if chunk.get("tokens") and first_ms is None:
                first_ms = milliseconds(start)
            tokens.extend(chunk.get("tokens", []))
            parts.append(chunk.get("content", ""))
        if not tokens or first_ms is None:
            raise RuntimeError("Server returned no generated token IDs")
        return tokens, "".join(parts), first_ms, milliseconds(start)
    finally:
        conn.close()


def run(args):
    cases = json.loads((HERE / "cases.json").read_text(encoding="utf-8"))
    sdk = args.backend in ("htp", "sdk-gpu", "sdk-cpu")
    direct = args.backend == "direct" or sdk
    runtime = args.runtime.resolve()
    key = secrets.token_hex(16)
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    env = dict(
        os.environ,
        PATH=str(runtime) + os.pathsep + os.environ["PATH"],
        LLAMA_API_KEY=key,
    )
    if sdk:
        lib = args.sdk.resolve() / "lib"
        env["PATH"] = os.pathsep.join(
            [str(lib), str(lib / "llama_cpp"), str(lib / "qairt"), os.environ["PATH"]]
        )
        env["GENIEX_PLUGIN_PATH"] = str(lib)
        env["ADSP_LIBRARY_PATH"] = str(lib / "llama_cpp")
        device = {"htp": "HTP0", "sdk-gpu": "GPUOpenCL", "sdk-cpu": "CPU"}[args.backend]
        command = [args.worker.resolve(), args.model.resolve(), device]
    elif direct:
        command = [
            args.worker.resolve(),
            runtime,
            args.model.resolve(),
            str(args.layers),
        ]
    else:
        command = [
            runtime / "llama-server.exe",
            "-m",
            args.model.resolve(),
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
            "-c",
            "2048",
            "-t",
            "8",
            "-tb",
            "8",
            "-ngl",
            str(args.layers),
            "-np",
            "1",
            "-b",
            "512",
            "-ub",
            str(args.microbatch),
            "--no-kv-offload",
            "--no-warmup",
            "--no-webui",
            "--jinja",
        ]
    if args.x64 and not direct:
        for flag in ("-t", "-tb"):
            at = command.index(flag)
            del command[at : at + 2]
        command.remove("--no-kv-offload")
    if args.device and not direct:
        command.extend(["--device", args.device])
    report = {
        "system_before": system_memory(),
        "backend": args.backend,
        "model": args.model.name,
        "gpu_layers_requested": args.layers,
        "rows": [],
        "tokenize_fresh_connection_ms": [],
    }
    with args.output.with_suffix(".log").open("wb") as log:
        start = CLOCK()
        child = subprocess.Popen(
            command,
            cwd=args.output.resolve().parent if sdk else runtime,
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE if direct else log,
            stderr=log,
            text=True,
            encoding="utf-8",
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        try:
            process = psutil.Process(child.pid)
            if direct:
                events = queue.Queue()
                threading.Thread(
                    target=receive_lines, args=(child.stdout, events), daemon=True
                ).start()
                if events.get(timeout=120) != "ready":
                    raise RuntimeError("Direct model load failed")
                ids = json.loads(args.tokens.read_text(encoding="utf-8"))
            else:
                while True:
                    if child.poll() is not None or CLOCK() - start > 120:
                        raise RuntimeError("Server model load failed")
                    try:
                        query(port, key, "/health")
                        break
                    except (OSError, RuntimeError):
                        time.sleep(0.05)
            report["process_to_ready_ms"] = milliseconds(start)
            if not direct:
                ids = {}
                for name, target, source, *history in cases:
                    instruction = f"Translate the following segment into {target}, without additional explanation.\n\n{source}"
                    if history:
                        instruction = f"{history[0]}\nBased on the information above, translate the text below into {target}. Do not translate the context or add explanations:\n{source}"
                    rendered = query(
                        port,
                        key,
                        "/apply-template",
                        {"messages": [{"role": "user", "content": instruction}]},
                    )["prompt"]
                    ids[name] = query(
                        port,
                        key,
                        "/tokenize",
                        {
                            "content": rendered,
                            "add_special": False,
                            "parse_special": True,
                        },
                    )["tokens"]
                if args.tokens.exists() and json.loads(args.tokens.read_text()) != ids:
                    raise ValueError("Input token IDs differ from baseline")
                args.tokens.write_text(json.dumps(ids), encoding="utf-8")
                for _ in range(40):
                    start = CLOCK()
                    query(port, key, "/tokenize", {"content": "Wait here for me."})
                    report["tokenize_fresh_connection_ms"].append(milliseconds(start))

            def generate(request_ids):
                start = CLOCK()
                if direct:
                    child.stdin.write(" ".join(map(str, request_ids)) + "\n")
                    child.stdin.flush()
                    sequence = []
                    pieces = bytearray()
                    first_ms = None
                    while True:
                        line = events.get(timeout=45)
                        if line is None:
                            raise RuntimeError("Direct worker exited")
                        if line == "done":
                            break
                        if first_ms is None:
                            first_ms = milliseconds(start)
                        if sdk:
                            if line != "piece" and not line.startswith("piece "):
                                raise ValueError(
                                    f"Invalid worker response: {line[:80]}"
                                )
                            pieces.extend(bytes.fromhex(line[5:]))
                        else:
                            sequence.append(int(line))
                    elapsed = milliseconds(start)
                    if not (sequence or pieces):
                        raise RuntimeError("Empty translation")
                    text = pieces.decode("utf-8") if sdk else None
                else:
                    sequence, text, first_ms, elapsed = query(
                        port,
                        key,
                        "/completion",
                        {
                            "prompt": request_ids,
                            "temperature": 0,
                            "repeat_penalty": 1.0,
                            "seed": 0,
                            "n_predict": 48,
                            "cache_prompt": args.backend == "server-cache",
                            "return_tokens": True,
                            "stream": True,
                        },
                        stream=True,
                    )
                return sequence, text, first_ms, elapsed

            for index, name in enumerate(
                [cases[0][0]] + [case[0] for case in cases] * args.rounds
            ):
                sequence, text, first_ms, elapsed = generate(ids[name])
                memory = process.memory_info()
                cpu = process.cpu_times()
                report["rows"].append(
                    {
                        "case": name,
                        "warmup": index == 0,
                        "first_ms": first_ms,
                        "total_ms": elapsed,
                        "private_mib": round(memory.private / 2**20, 1),
                        "working_set_mib": round(memory.rss / 2**20, 1),
                        "cpu_seconds": cpu.user + cpu.system,
                        "output_ids": sequence,
                        "shape_sha": hashlib.sha256(
                            text.encode() if sdk else str(sequence).encode()
                        ).hexdigest()[:16],
                        "text": text,
                    }
                )
            if args.energy_cues:
                from energy_meter import paced_trial

                report["energy"] = paced_trial(
                    cases, ids, generate, args.energy_cues, 2.0
                )
            report["system_warm"] = system_memory()
            if args.idle_seconds:
                idle_cpu = sum(process.cpu_times()[:2])
                time.sleep(args.idle_seconds)
                report["idle"] = {
                    "seconds": args.idle_seconds,
                    "cpu_s": sum(process.cpu_times()[:2]) - idle_cpu,
                    "private_mib": process.memory_info().private / 2**20,
                    "system": system_memory(),
                }
            if args.video:
                from playback import run as play_video

                report["playback"] = play_video(args, generate)
        finally:
            if direct:
                child.stdin.close()
            else:
                child.terminate()
            try:
                child.wait(timeout=8)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
    report["system_after_exit"] = system_memory()
    args.output.write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser(__doc__)
    p.add_argument(
        "backend",
        choices=("server", "server-cache", "direct", "htp", "sdk-cpu", "sdk-gpu"),
    )
    p.add_argument("--runtime", required=True, type=Path)
    p.add_argument("--model", required=True, type=Path)
    for arg in ("video", "probe", "tokenizer", "core"):
        p.add_argument("--" + arg, type=Path)
    p.add_argument("--sdk", type=Path)
    p.add_argument("--worker", type=Path)
    p.add_argument("--tokens", required=True, type=Path)
    p.add_argument("--output", required=True, type=Path)
    p.add_argument("--idle-seconds", type=int, default=0)
    p.add_argument("--device")
    p.add_argument(
        "--energy-cues",
        type=int,
        default=0,
        help="additional cues on fixed 2 s slots with Windows EMI rails",
    )
    p.add_argument(
        "--microbatch",
        type=int,
        choices=(128, 512),
        default=512,
        help="server micro-batch",
    )
    p.add_argument(
        "--x64",
        action="store_true",
        help="Use native x64 thread and KV placement defaults",
    )
    p.add_argument("--layers", type=int, default=99)
    p.add_argument("--rounds", type=int, default=2)
    args = p.parse_args()
    if args.microbatch != 512 and args.backend not in ("server", "server-cache"):
        p.error("--microbatch applies to the server only")
    if args.energy_cues < 0 or (args.energy_cues and args.backend == "direct"):
        p.error(
            "the rail trial requires a nonnegative count and a text-producing backend"
        )
    if args.rounds < 0 or args.idle_seconds < 0:
        p.error("rounds and idle time must be nonnegative")
    if args.backend in ("direct", "htp", "sdk-cpu", "sdk-gpu") and not args.worker:
        p.error("this backend requires --worker")
    if args.backend in ("htp", "sdk-cpu", "sdk-gpu") and not args.sdk:
        p.error("a GenieX backend requires --sdk")
    if args.video and not all((args.probe, args.core, args.tokenizer)):
        p.error("playback requires --probe, --core and --tokenizer")
    run(args)
