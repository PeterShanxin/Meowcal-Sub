"""Measure authored subtitle requests through a real Core API-1 process."""
import argparse
import hashlib
import json
import math
import statistics
import subprocess
import time
from pathlib import Path

CUES = ("请关上窗户。", "钥匙就在桌子下面。", "现在还不能告诉她。")


def worker_counters(pid):
    # Optional psutil is needed only for the Windows process-counter comparison.
    import psutil

    for child in psutil.Process(pid).children(recursive=True):
        try:
            if child.name().lower() == "llama-server.exe":
                memory = child.memory_info()
                times = child.cpu_times()
                return (child.pid, round(1000 * (times.user + times.system)),
                        round(memory.private / 1048576, 1), round(memory.rss / 1048576, 1))
        except psutil.NoSuchProcess:
            continue
    raise RuntimeError("No owned translation worker was available for measurement")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--core", required=True, type=Path)
    parser.add_argument("--storage-root", required=True, type=Path,
                        help="Dedicated acceptance storage, seeded with pinned assets")
    parser.add_argument("--version", required=True)
    parser.add_argument("--compatibility", action="store_true", help="Start Core in CPU-only mode")
    parser.add_argument("--action", choices=("ready", "calibrate", "download", "skip", "install"), default="ready")
    parser.add_argument("--worker-resources", action="store_true", help="Measure Windows worker CPU time, private commit and working set (requires psutil)")
    parser.add_argument("--client", choices=("sub1", "sub2"), default="sub1")
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    result = {"version": args.version, "coreSha256": hashlib.sha256(args.core.read_bytes()).hexdigest(),
              "action": args.action, "compatibility": args.compatibility, "calls": [], "samples": []}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.with_suffix(".stderr").open("wb") as log:
        proc = subprocess.Popen([args.core.resolve()], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=log)
        def call(method, params):
            stamp = time.perf_counter()
            sequence = len(result["calls"]) + 1
            message = {"id": sequence, "api": 1, "method": method, "params": params}
            proc.stdin.write((json.dumps(message) + "\n").encode())
            proc.stdin.flush()
            events = []
            for raw in proc.stdout:
                frame = json.loads(raw)
                if "event" in frame:
                    events.append(frame.get("message"))
                    continue
                assert frame["id"] == sequence
                result["calls"].append({"method": method, "ms": round(1000 * (time.perf_counter() - stamp)), "events": events})
                if "error" in frame:
                    raise RuntimeError(frame["error"])
                return frame["result"]
            raise RuntimeError(f"Core exited during {method}")
        try:
            hello = call("hello", {"client": args.client, "profile": "development",
                         "expectedVersion": args.version, "forceCpu": args.compatibility,
                         "storageRoot": str(args.storage_root.resolve())})
            capable = "automaticProfile" in hello["capabilities"]
            if args.action == "install":
                call("install", {})
            elif args.action != "ready":
                if not capable:
                    raise ValueError("The specified Core does not advertise automaticProfile")
                if args.action in ("skip", "download"):
                    result["offer"] = call("configureAutomatic", {"action": "claim"})
                result["configured"] = call("configureAutomatic", {"action": args.action})
            status = call("ready", {})
            result["backend"] = status["acceleration"]
            cache = Path(status["storageRoot"]) / "automatic-profile.v1.json"
            if capable and cache.is_file():
                result["calibration"] = json.loads(cache.read_bytes())
            counters = [worker_counters(proc.pid)] if args.worker_resources else []
            for cue in CUES * 4:
                request = {"model": status["model"], "messages": [{"role": "user",
                           "content": "Translate the following subtitle into English. Only return the translation:\n" + cue}],
                           "max_tokens": 35, "temperature": 0}
                answer = call("complete", {"request": request, "timeoutMs": 5000})["choices"][0]
                result["samples"].append({"cue": cue, "translation": answer["message"]["content"],
                                         "stop": answer["finish_reason"], "ms": result["calls"][-1]["ms"]})
                if args.worker_resources:
                    counters.append(worker_counters(proc.pid))
            if counters:
                if len({row[0] for row in counters}) != 1:
                    raise RuntimeError("Worker restarted during the resource measurement")
                result["workerResources"] = {
                    "cpuMs": counters[-1][1] - counters[0][1],
                    "privateMiBMedian": statistics.median(row[2] for row in counters),
                    "privateMiBPeak": max(row[2] for row in counters),
                    "workingSetMiBPeak": max(row[3] for row in counters),
                }
            times = sorted(row["ms"] for row in result["samples"])
            result.update(p50Ms=statistics.median(times), p95Ms=times[math.ceil(len(times)*0.95)-1], maxMs=times[-1])
            call("shutdown", {})
        finally:
            proc.stdin.close()
            try:
                proc.wait(8)
            except subprocess.TimeoutExpired:
                proc.terminate()
                proc.wait(8)
            args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf8")
    print(args.output)


if __name__ == "__main__":
    main()
