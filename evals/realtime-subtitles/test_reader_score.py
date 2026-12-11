import copy
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from reader_score import distance, failures, leg, timings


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

    def test_aligns_overlay_by_capture_and_counts_an_unread_cue(self):
        with TemporaryDirectory() as directory:
            out = Path(directory)
            gate = dict(development=["practice"], heldOut=["h1","h2"], cueSeconds=2)
            playback = dict(reader="embedded",duration=6,endUtc=6010,translations=[{"ms":2}]*2,
                            frames=[{"utc":ms,"media":ms/1000} for ms in (0,2000,4000,5999)],
                            events=[dict(displayState="translated",captureId=1,original="é",translated="yes")])
            report = out / "playback.json"
            report.write_text(json.dumps(playback),encoding="utf-8")
            read = dict(id=1,utcMs=2200,ms=14,visible=True,text="e\u0301",width=960,height=96)
            (out / "reads.jsonl").write_text(json.dumps(dict(reader="embedded",initMs=20))+"\n"+json.dumps(read),
                                             encoding="utf-8")
            result = leg(out, {"h1":"é","h2":"雨"}, gate, "embedded")
            self.assertEqual(result["samples"], [14])
            self.assertTrue(result["cues"]["h1"]["overlay"])
            self.assertEqual(result["cues"]["h1"]["edits"], 0)
            self.assertEqual(result["cues"]["h2"]["edits"], 1)
            self.assertFalse(result["cues"]["h2"]["overlay"])
            report.write_text(json.dumps(playback | {"practiceOnly":True}),encoding="utf-8")
            with self.assertRaises(ValueError):
                leg(out, {}, gate, "embedded")


if __name__ == "__main__":
    unittest.main()
