import random
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from errors import alignment
from metrics import draws, quality, quality_decision, repeat
from score import distance, frame_cue, join_clips
from text_identity import text_ids
from workload import fixed_request_times


class AmendmentTests(unittest.TestCase):
    def test_every_cue_requires_a_completed_translation(self):
        for values in ([1], [1, None], [1, float("nan")], [0, 1]):
            with self.assertRaises(ValueError):
                fixed_request_times({"translations":[{"ms":v} for v in values]}, 2)
        self.assertEqual(fixed_request_times({"translations":[{"ms":21},{"ms":17}]}, 2), [21,17])

    def test_text_identity_allows_only_checkout_line_ending_changes(self):
        with TemporaryDirectory() as work:
            path = Path(work)/"gate"
            path.write_bytes(b"one\ntwo\n")
            reference = text_ids(path)
            path.write_bytes(b"one\r\ntwo\n")
            self.assertEqual(text_ids(path), reference)
            path.write_bytes(b"one\nthree\n")
            self.assertTrue(set(reference).isdisjoint(text_ids(path)))

    def test_sample_whole_lines_within_each_clip(self):
        samples = draws(dict(bootstrapSeed=1, bootstrapReplicates=20, clips=4, linesPerClip=10))
        for sample in samples:
            self.assertEqual([i//10 for i in sample], [i//10 for i in range(40)])

    def test_decision_boundaries_are_inclusive(self):
        gate = {"maxCer":.05, "minExact":.70}
        for cer, exact, decision in [([0,.05],[.70,.9],"pass"), ([.03,.06],[.8,.9],"inconclusive"),
                                     ([0,.02],[.6,.75],"inconclusive"), ([0,.03],[.1,.69],"fail"),
                                     ([.051,.08],[.68,.73],"fail")]:
            self.assertEqual(quality_decision({"cerCI":cer,"exactCI":exact}, gate), decision)

    def test_bootstrap_preserves_repeat_correlation(self):
        legs = []
        for exact in (0, 2):
            held = {str(i):{"settled":dict(edits=2-exact, chars=2, exact=exact, scored=2, reads=2)}
                    for i in range(40)}
            legs.append({"cues":held})
        samples = draws(dict(bootstrapSeed=2, bootstrapReplicates=10, clips=4, linesPerClip=10))
        result = quality(legs, "settled", samples, .95)
        self.assertEqual((result["cerCI"], result["exactCI"]), ([.5,.5], [.5,.5]))
        self.assertEqual(repeat(legs)["cer"]["variancePP2"], 5000)

    def test_cue_boundaries(self):
        gate = dict(cueSeconds=2, amendment=dict(framesPerSecond=12,linesPerClip=10,
                                                 settledStartFrame=4,settledEndFrameExclusive=20))
        self.assertIsNone(frame_cue(23/12, gate))
        for frame, phase in [(0,"transition"),(3,"transition"),(4,"settled"),
                             (19,"settled"),(20,"transition"),(23,"transition")]:
            self.assertEqual(frame_cue(22+frame/12, gate), ("2-1",phase))

    def test_repeats_require_all_four_disjoint_blocks(self):
        from collections import Counter
        parts = []
        for clip in range(1,5):
            counts = {phase:Counter() for phase in ("settled", "transition")}
            parts.append(dict(cues={f"{clip}-{i}":{} for i in range(1,11)}, samples=[clip],
                              loads=[clip], initMs=clip, firstMs=clip+1, videoFrames=1,
                              errors=counts, examples=counts))
        merged = join_clips(parts)
        self.assertEqual((len(merged["cues"]),len(merged["coldByClip"]),merged["loads"]), (40,4,[1,2,3,4]))
        with self.assertRaises(ValueError):
            join_clips([parts[0]]*4)

    def test_alignment_accounts_for_every_edit(self):
        for a,b in zip("ãçşğıłżěů", "acsgilzeu"):
            self.assertEqual(alignment(a,b)[0], {"diacritic":1})
        for a,b,kind in [("ab","a b","spacing"),("a","b","letter substitution"),
                         ("ou","","empty read"),("P","p","case"),("?","!","punctuation")]:
            self.assertEqual(alignment(a,b)[0], {kind:distance(a,b)})
        rng = random.Random(14)
        for _ in range(100):
            ref, got = ("".join(rng.choices("ab.C ç",k=rng.randrange(8))) for _ in range(2))
            self.assertEqual(sum(alignment(ref,got)[0].values()), distance(ref,got))


if __name__ == "__main__":
    unittest.main()
