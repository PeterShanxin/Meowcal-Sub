"""Compare b10155 launch settings on authored short subtitles on Windows."""

import argparse
import ctypes
import hashlib
import json
import secrets
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from ctypes import wintypes
from pathlib import Path

MODEL = "HY-MT1.5-1.8B-Q4_K_M"
CUES = [
    "早上好。",
    "下一班火车几点到？",
    "如果你先到了，就在车站等我。",
    "别把红色的钥匙给她。",
    "不，是明天，不是今天。",
    "她哥哥已经把两张票放在桌上了。",
    "再说一遍。",
    "你昨天说的是星期三，可今天才星期二。",
]
MIB = 1048576
SETTINGS = {
    "cpu": [],
    "cpu-no-repack": ["--no-repack"],
    "cpu-poll0": ["--poll", "0"],
    "gpu": [],
    "gpu-no-warmup": ["--no-warmup"],
    "gpu-ub64": ["--ubatch-size", "64"],
    "gpu-ctx1024": ["--ctx-size", "1024"],
}


class MemoryCounters(ctypes.Structure):
    _fields_ = [(name, wintypes.DWORD) for name in ("cb", "faults")] + [
        (name, ctypes.c_size_t)
        for name in (
            "peak_ws",
            "ws",
            "peak_paged",
            "paged",
            "peak_nonpaged",
            "nonpaged",
            "pagefile",
            "peak_pagefile",
            "private",
        )
    ]


def snapshot(child):
    handle = wintypes.HANDLE(int(child._handle))
    mem = MemoryCounters()
    mem.cb = ctypes.sizeof(mem)
    clocks = [ctypes.c_ulonglong() for _ in range(4)]
    if not ctypes.windll.psapi.GetProcessMemoryInfo(handle, ctypes.byref(mem), mem.cb):
        raise ctypes.WinError()
    if not ctypes.windll.kernel32.GetProcessTimes(
        handle, *(ctypes.byref(t) for t in clocks)
    ):
        raise ctypes.WinError()
    return {
        "private_mib": round(mem.private / MIB, 1),
        "peak_commit_mib": round(mem.peak_pagefile / MIB, 1),
        "ws_mib": round(mem.ws / MIB, 1),
        "peak_ws_mib": round(mem.peak_ws / MIB, 1),
        "cpu_s": (clocks[2].value + clocks[3].value) / 10000000,
    }


def gpu_headroom():
    # MEMORYSTATUSEX reports available physical and commit capacity in bytes.
    class Status(ctypes.Structure):
        _fields_ = [("length", wintypes.DWORD), ("load", wintypes.DWORD)] + [
            (name, ctypes.c_ulonglong)
            for name in (
                "physical",
                "free",
                "limit",
                "commit_free",
                "virtual",
                "virtual_free",
                "extended",
            )
        ]

    status = Status()
    status.length = ctypes.sizeof(status)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
        raise ctypes.WinError()
    return min(status.free, status.commit_free) >= 4 * 1024**3


def run(server, model, policy, arch):
    gpu = policy.startswith("gpu")
    if gpu and not gpu_headroom():
        return {
            "policy": policy,
            "skipped": "less than 4 GiB available physical or commit",
        }
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1", 0))
        port = reservation.getsockname()[1]
    token = secrets.token_hex(24)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def request(path, body=None, timeout=12):
        req = urllib.request.Request(
            f"http://127.0.0.1:{port}{path}",
            data=json.dumps(body).encode() if body is not None else None,
            headers={
                "Content-Type": "application/json",
                "Authorization": "Bearer " + token,
            },
        )
        with opener.open(req, timeout=timeout) as response:
            return json.load(response)

    args = [
        "--host",
        "127.0.0.1",
        "--port",
        str(port),
        "--alias",
        MODEL,
        "-m",
        str(model),
        "-c",
        "2048",
        "-ngl",
        "99" if gpu else "0",
        "--jinja",
        "--no-webui",
        "--parallel",
        "1",
        "--api-key",
        token,
        "-lv",
        "4",
    ]
    if arch == "arm64":
        args.extend(["--threads", "8"])
    if gpu and arch == "arm64":
        args.append("--no-kv-offload")
    args += SETTINGS[policy]
    with tempfile.TemporaryFile() as log:
        start = time.perf_counter()
        child = subprocess.Popen(
            [server, *args],
            stdout=log,
            stderr=log,
            stdin=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        try:
            while time.perf_counter() - start < 90:
                if child.poll() is not None:
                    raise RuntimeError(f"server exited with code {child.returncode}")
                try:
                    if request("/health", timeout=1).get("status") == "ok":
                        break
                except (OSError, urllib.error.URLError):
                    pass
                time.sleep(0.05)
            else:
                raise TimeoutError("readiness")
            result = {
                "policy": policy,
                "ready_s": round(time.perf_counter() - start, 3),
                "ready": snapshot(child),
                "samples": [],
            }
            for index, cue in enumerate(["谢谢。", *CUES]):
                body = {
                    "model": MODEL,
                    "messages": [
                        {
                            "role": "user",
                            "content": "Translate the following segment into English, without additional explanation.\n\n"
                            + cue,
                        }
                    ],
                    "temperature": 0,
                    "seed": 0,
                    "top_k": 20,
                    "top_p": 0.6,
                    "repeat_penalty": 1.05,
                    "max_tokens": 120,
                    "stream": False,
                }
                before = snapshot(child)
                stamp = time.perf_counter()
                try:
                    reply = request("/v1/chat/completions", body, timeout=12)
                except (OSError, urllib.error.URLError) as error:
                    result["failed_cue"] = index
                    result["failure"] = type(error).__name__
                    break
                ms = round(1000 * (time.perf_counter() - stamp), 1)
                after = snapshot(child)
                sample = {
                    "cue": index,
                    "wall_ms": ms,
                    "cpu_s": round(after["cpu_s"] - before["cpu_s"], 4),
                    "private_mib": after["private_mib"],
                    "ws_mib": after["ws_mib"],
                    "output": reply["choices"][0]["message"]["content"],
                    "usage": reply.get("usage", {}),
                }
                result["samples"].append(sample)
            result["active_end"] = snapshot(child)
            time.sleep(2)
            result["idle_end"] = snapshot(child)
        finally:
            if child.poll() is None:
                child.terminate()
            child.wait(timeout=10)
        log.seek(0)
        result["buffers"] = [
            line.strip()
            for line in log.read().decode(errors="replace").splitlines()
            if "buffer size" in line.lower() or "offloaded " in line.lower()
        ]
        return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--arch", choices=["arm64", "x64"], required=True)
    for option in ("server", "model", "output"):
        parser.add_argument("--" + option, type=Path, required=True)
    parser.add_argument("policies", choices=list(SETTINGS), nargs="+")
    opts = parser.parse_args()
    with opts.model.open("rb") as model:
        digest = hashlib.file_digest(model, "sha256").hexdigest()
    if digest != "4383ac0c3c8e476de98ff979c2a3f069f8c4fb385e7860cf2d28da896cc477c7":
        raise ValueError("model differs from engine manifest")
    with opts.server.open("rb") as binary:
        server_digest = hashlib.file_digest(binary, "sha256").hexdigest()
    with opts.output.open("x", encoding="utf-8") as out:
        for policy in opts.policies:
            record = run(opts.server.resolve(), opts.model.resolve(), policy, opts.arch)
            record.update(
                arch=opts.arch, server_sha256=server_digest, model_sha256=digest
            )
            out.write(json.dumps(record, ensure_ascii=False) + "\n")
            out.flush()
            print(policy, record.get("ready_s"), record.get("active_end"), flush=True)


if __name__ == "__main__":
    main()
