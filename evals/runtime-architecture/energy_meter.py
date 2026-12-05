"""Read cumulative Windows EMI rail counters on the Snapdragon reference machine."""

import ctypes
import hashlib
import time
from ctypes import wintypes


class CounterValue(ctypes.Structure):
    _fields_ = [("status", wintypes.DWORD), ("value", ctypes.c_longlong)]


class EnergyMeter:
    rails = ("SYS", "PSU_USB", "GPU", "CPU_CLUSTER_0", "CPU_CLUSTER_1", "CPU_CLUSTER_2")

    def __init__(self):
        self.pdh = ctypes.WinDLL("pdh")
        self.query = wintypes.HANDLE()
        self.counters = {}
        self.check(self.pdh.PdhOpenQueryW(None, 0, ctypes.byref(self.query)))
        try:
            for name in self.rails:
                path = rf"\Energy Meter({name})\Energy"
                handle = wintypes.HANDLE()
                self.check(
                    self.pdh.PdhAddEnglishCounterW(
                        self.query, path, 0, ctypes.byref(handle)
                    )
                )
                self.counters[name] = handle
        except BaseException:
            self.close()
            raise

    @staticmethod
    def check(status):
        if status:
            raise OSError(f"PDH status 0x{status & 0xFFFFFFFF:08x}")

    def read(self):
        self.check(self.pdh.PdhCollectQueryData(self.query))
        sample = {"clock_s": time.perf_counter(), "pwh": {}}
        for name, handle in self.counters.items():
            result = CounterValue()
            # PDH_FMT_LARGE returns the 64-bit accumulated picowatt-hour count.
            self.check(
                self.pdh.PdhGetFormattedCounterValue(
                    handle, 0x400, None, ctypes.byref(result)
                )
            )
            if result.status not in (0, 1):
                raise OSError(f"Invalid EMI counter {name}: {result.status}")
            sample["pwh"][name] = result.value
        return sample

    def close(self):
        self.pdh.PdhCloseQuery(self.query)


def interval(start, end):
    seconds = end["clock_s"] - start["clock_s"]
    joules = {
        rail: (value - start["pwh"][rail]) * 3.6e-9
        for rail, value in end["pwh"].items()
    }
    if seconds <= 0 or any(x < 0 for x in joules.values()):
        raise ValueError("Counter reset or invalid EMI sampling window")
    return {
        "seconds": seconds,
        "joules": joules,
        "mean_watts": {rail: value / seconds for rail, value in joules.items()},
    }


def paced_trial(cases, prompt_ids, generate, count, period, idle=8):
    """Keep one model resident over idle, a fixed cue schedule, and idle again."""
    meter = EnergyMeter()
    try:
        before = meter.read()
        time.sleep(idle)
        start = meter.read()
        rows = []
        for i in range(count):
            onset = start["clock_s"] + period * i
            time.sleep(max(0.0, onset - time.perf_counter()))
            case = cases[i % len(cases)][0]
            _, text, first, elapsed = generate(prompt_ids[case])
            rows.append(
                {
                    "case": case,
                    "first_ms": first,
                    "total_ms": elapsed,
                    "from_onset_ms": (time.perf_counter() - onset) * 1000,
                    "nonempty": bool(text and text.strip()),
                    "answer_sha256": hashlib.sha256(text.encode()).hexdigest(),
                }
            )
        time.sleep(max(0.0, start["clock_s"] + period * count - time.perf_counter()))
        end = meter.read()
        time.sleep(idle)
        after = meter.read()
        return {
            "period_s": period,
            "rows": rows,
            "idle_before": interval(before, start),
            "active": interval(start, end),
            "idle_after": interval(end, after),
        }
    finally:
        meter.close()
