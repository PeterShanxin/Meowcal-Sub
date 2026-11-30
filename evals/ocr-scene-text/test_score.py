"""CLI regressions for successful, all-miss, and negative-only replay inputs."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCORER = Path(__file__).with_name("score.py")


def frame(*, cue, text, admitted, scene=None, time_ms=0):
    observation = {
        "w": 1000,
        "h": 200,
        "ms": 1,
        "result": {
            "lines": [text],
            "boxes": [{"x": 400, "y": 100, "width": 200, "height": 24}],
        },
        "admitted": admitted,
    }
    return {
        "scene_id": "shot",
        "t_ms": time_ms,
        "cue": cue,
        "scene": scene,
        "lines": ["Go now."] if cue else [],
        "obs": {"wide": observation, "tight": observation},
    }


class ScoreCliTests(unittest.TestCase):
    def score(self, *frames):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "frames.jsonl"
            output = Path(directory) / "report.json"
            source.write_text("".join(json.dumps(f) + "\n" for f in frames), encoding="utf-8")
            subprocess.run([sys.executable, SCORER, source, output], check=True, capture_output=True)
            return json.loads(output.read_text(encoding="utf-8"))

    def test_all_miss_reports_null_latency_but_retains_counts(self):
        report = self.score(frame(cue="cue", text="Go now.", admitted=[]))
        self.assertEqual(report["raw"]["TOTAL"]["firstDelayP50"], 0)
        for method in ("current", "soft", "persistentShadow", "tight"):
            total = report[method]["TOTAL"]
            self.assertEqual((total["hitCount"], total["cueCount"]), (0, 1))
            self.assertIsNone(total["firstDelayP50"])
            self.assertIsNone(total["firstDelayP95"])

    def test_negative_only_reports_null_latency_and_scene_admission(self):
        report = self.score(frame(cue=None, text="EXIT", admitted=[0], scene="EXIT"))
        for method in report.values():
            total = method["TOTAL"]
            self.assertEqual((total["cueCount"], total["dirtyWithoutCaption"]), (0, 1))
            self.assertIsNone(total["firstDelayP50"])
            self.assertIsNone(total["firstDelayP95"])

    def test_success_still_reports_numeric_delay(self):
        report = self.score(
            frame(cue="cue", text="Go now.", admitted=[]),
            frame(cue="cue", text="Go now.", admitted=[0], time_ms=250),
        )
        total = report["current"]["TOTAL"]
        self.assertEqual((total["hitCount"], total["firstDelayP50"], total["firstDelayP95"]), (1, 250, 250))


if __name__ == "__main__":
    unittest.main()
