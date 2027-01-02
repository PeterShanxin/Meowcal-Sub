# PP-OCRv6 small models

Core compiles these files into `meowcal-core.exe` for the `ppOcrV6` OCR engine.
They are PaddleOCR's PP-OCRv6 small detector and multilingual recognizer, as
converted to ONNX by RapidOCR 3.10.0, and are distributed under the Apache
License 2.0. See [`licenses/paddleocr`](../../../licenses/paddleocr/).

| File                          | Source                                                                                                        | SHA-256 of the source                                              |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `PP-OCRv6_det_small.onnx`     | `https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv6/det/PP-OCRv6_det_small.onnx` | `090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f` |
| `PP-OCRv6_rec_small.onnx`     | `https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv6/rec/PP-OCRv6_rec_small.onnx` | `6f327246b50388f3c176ae304bd95767ea6dc0c9ae92153ef8cbe210b3c14884` |
| `PP-OCRv6_rec_small_dict.txt` | The recognizer's `character` ONNX metadata entry, written out unchanged, one character per line               | `b5f2bfe2bdd9448429e3e82b51c789775d9b42f2403d082b00662eb77e401c5d` |

Core's detector is the source file with 255,958 subnormal weights set to zero.
Its SHA-256 is `1a6f3767154cafaa97c5fb6a4f0db0c436a4654947826a641fa323c32fb3ebfc`.
These weights are smaller than 1.18e-38, too small to change a result, but they
slow down two convolutions on CPUs that handle subnormal numbers in microcode.
To reproduce the file, run:

```powershell
python core/models/ppocr/zero_subnormals.py SOURCE.onnx core/models/ppocr/PP-OCRv6_det_small.onnx
```

A test in `core/src/ocr/ppocr/tests.rs` pins the two model digests. Replacing a
model is a recognition behaviour change: rerun the stability comparison in
`docs/plans/2026-11-05-ocr-stability-experiment.md` before changing a digest.

## PP-OCRv5 pack dictionaries

The [pack manifest](../../config/ocr-packs.v1.json) pins each official ONNX
model, its source YAML and the JSON dictionary in [packs](packs/).
Core embeds the JSON and downloads only the ONNX. PaddlePaddle distributes
these models and dictionaries under Apache-2.0.

To reproduce a dictionary with Node and js-yaml 3 or 4, verify the pinned
`inference.yml` size and SHA-256, then run the following in its directory.
Use the manifest's filename in place of `korean.dict.json`. The YAML failsafe
schema preserves digits, punctuation, whitespace and multi-character entries
as strings. The UTF-8 output ends in one LF.

```powershell
node -e "const fs=require('fs'),y=require('js-yaml'); const d=y.load(fs.readFileSync('inference.yml','utf8'),{schema:y.FAILSAFE_SCHEMA}); fs.writeFileSync('korean.dict.json',JSON.stringify(d.PostProcess.character_dict)+'\n')"
```

Check the JSON size, SHA-256 and entry count against the manifest. Class zero
is blank, dictionary entries start at class one, and the final class is a space.
