"""Sample process ancestry, names and CPU time without persisting names, paths or PIDs."""
import time

from process_counters import ProcessCounters


SERVERS = {"llama-server", "ollama", "vllm", "llama-cli"}
BUILDERS = {"rustc", "cargo", "cl", "link", "msbuild", "cmake", "ninja", "lld-link",
            "clang", "clang-cl", "gcc", "cc1plus", "mspdbsrv", "ffmpeg"}


class Monitor:
    def __init__(self):
        self.previous = {}
        self.counters = ProcessCounters()
        self.when = time.monotonic()
        self.busy = False
        self.parked_busy = False

    def sample(self, owner, slots=(), active=None):
        entries = self.counters.snapshot()
        now = time.monotonic()
        elapsed = max(.001, now - self.when)
        classes = set()
        total = 0.
        parked = 0.
        services = 0
        current = {}
        for pid, (name, ppid, cpu) in entries.items():
            parent = pid
            visited = set()
            while parent in entries and parent not in visited and parent != owner:
                visited.add(parent)
                parent = entries[parent][1]
            key = (pid, name, ppid)
            current[key] = cpu
            change = max(0, cpu-self.previous.get(key, cpu))
            if parent == owner:
                if name in SERVERS and visited.intersection(slots):
                    services += 1
                    if active not in visited:
                        parked += change
                continue
            if name in SERVERS:
                classes.add("translation-server")
            if name in BUILDERS:
                classes.add("build-or-encode")
            total += change
        usage = total / elapsed
        if usage >= 1 and self.busy:
            classes.add("other-heavy-cpu")
        self.busy = usage >= 1
        if parked/elapsed >= 1 and self.parked_busy:
            classes.add("parked-translation-load")
        self.parked_busy = parked/elapsed >= 1
        self.previous, self.when = current, now
        return dict(classes=sorted(classes), foreignCores=round(usage, 3),
                    parkedServerCores=round(parked/elapsed, 3), stagedServers=services)
