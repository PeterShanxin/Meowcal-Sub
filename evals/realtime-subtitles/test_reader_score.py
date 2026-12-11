import copy
import json
from pathlib import Path
import unittest

from reader_score import distance, failures, timings


class ReaderScoreTest(unittest.TestCase):
    def test_each_threshold_rejects_its_own_regression(self):
        gate = json.loads((Path(__file__).parents[1] / "ocr-readers/gate.json").read_text())
        base = dict(timing=dict(medianMs=100, p95Ms=200, over250Rate=.1), overlay=6)
        boundary = dict(timing=dict(medianMs=115, p95Ms=240, over250Rate=.11),
                        cer=.05, exactRate=.70, medianDistinct=2, overlay=6)
        self.assertEqual(failures(base, boundary, gate), [])
        for field, value, reason in [("cer", .051, "CER"), ("exactRate", .699, "exact"),
                                     ("medianDistinct", 2.5, "distinct"), ("overlay", 5, "overlay"),
                                     ("medianMs", 115.1, "median"), ("p95Ms", 241, "p95"),
                                     ("over250Rate", .1101, "over250")]:
            with self.subTest(field=field):
                candidate = copy.deepcopy(boundary)
                owner = candidate["timing"] if field in candidate["timing"] else candidate
                owner[field] = value
                self.assertEqual(failures(base, candidate, gate), [reason])

    def test_empty_reads_and_nearest_rank(self):
        self.assertEqual(distance("안녕", ""), 2)
        self.assertEqual(distance("molo?", "molo"), 1)
        self.assertEqual(timings([100, 250, 251, 400]),
                         dict(count=4, medianMs=250.5, p95Ms=400, maxMs=400, over250=2, over250Rate=.5))


if __name__ == "__main__":
    unittest.main()
