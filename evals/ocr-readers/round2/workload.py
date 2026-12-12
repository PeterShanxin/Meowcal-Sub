"""Check fixed translation requests independently of either reader's OCR output."""
import json
import math


def fixed_request_times(playback, expected):
    times = [x.get("ms") for x in playback["translations"]]
    if len(times) != expected or any(
        not isinstance(ms, (int, float)) or not math.isfinite(ms) or ms <= 0 for ms in times
    ):
        raise ValueError("Missing fixed translation workload")
    return times


def incomplete_legs(native, expected):
    plan, = json.loads((native / "run.json").read_text(encoding="utf-8"))["plan"]
    sessions = list(native.glob("*/playback.json"))
    required = 4 if plan["baseline"] else 2
    if len(sessions) > required:
        raise ValueError("Unexpected number of playback sessions")
    missing = required - len(sessions)
    for session in sessions:
        try:
            fixed_request_times(json.loads(session.read_text(encoding="utf-8")), expected)
        except ValueError:
            missing += 1
    return missing
