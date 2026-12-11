"""Sample process ancestry, names and CPU time without persisting names, paths or PIDs."""
import time

import psutil


SERVERS = {"llama-server", "ollama", "vllm", "llama-cli"}
BUILDERS = {"rustc", "cargo", "cl", "link", "msbuild", "cmake", "ninja", "lld-link",
            "clang", "clang-cl", "gcc", "cc1plus", "mspdbsrv", "ffmpeg"}


class Monitor:
    def __init__(self):
        self.previous = {}
        self.when = time.monotonic()
        self.busy = False

    def sample(self, owner):
        entries = {}
        for process in psutil.process_iter(["pid", "ppid", "name", "create_time", "cpu_times"]):
            item = process.info
            if item["pid"] and item["cpu_times"] is not None:
                entries[item["pid"]] = item
        now = time.monotonic()
        elapsed = max(.001, now - self.when)
        classes = set()
        total = 0.
        current = {}
        for pid, item in entries.items():
            parent = pid
            visited = set()
            while parent in entries and parent not in visited and parent != owner:
                visited.add(parent)
                parent = entries[parent]["ppid"]
            if parent == owner:
                continue
            name = (item["name"] or "").lower().removesuffix(".exe")
            if name in SERVERS:
                classes.add("translation-server")
            if name in BUILDERS:
                classes.add("build-or-encode")
            clock = item["cpu_times"]
            key = (pid, item["create_time"])
            current[key] = clock.user + clock.system
            total += max(0, current[key] - self.previous.get(key, current[key]))
        usage = total / elapsed
        if usage >= 1 and self.busy:
            classes.add("other-heavy-cpu")
        self.busy = usage >= 1
        self.previous, self.when = current, now
        return dict(classes=sorted(classes), foreignCores=round(usage, 3))
