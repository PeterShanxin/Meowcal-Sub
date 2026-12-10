# PP-OCRv5 language packs in Core

## Findings

The ten requested official v5 recognizers run in Core with the embedded v6 detector and RTen's existing operators. Each accepted a 320-column line and a batch of two 517-column lines, returned the expected class count and read detected subtitle crops. The Korean pack read 9/10 frames exactly, compared with 0/10 for embedded v6. Urdu still had 36.8% character error after correcting reading order.

**Vietnamese needs another recognizer.** Both embedded v6 small and Latin v5 made 44 errors in 226 reference characters (19.5% CER) and read 0/10 lines exactly. Both dictionaries lack 18 distinct accented letters in the five sentences, accounting for 40 reference positions. Neither contains the combining marks needed to reconstruct them. For `Hôm nay trời mưa nhẹ.` at 32 px, embedded v6 returned `Hôm nay tri mưa nh.` and Latin v5 returned `Hôm nay tri mua nhe.`. The official v6 medium dictionary is identical to embedded small's.

## Frame results

Each cell gives **character error rate / exact-line rate · median/p95 milliseconds per full frame**. Lower error and latency are better. Each language has ten frames. A dash in the Windows column means the pack was absent. The Chinese control uses the multilingual v5 mobile recognizer. The English control uses the English v5 mobile recognizer.

| Language | v5 pack | Embedded v6 small (2 threads) | Matching v5 (2 threads) | Windows |
| --- | --- | ---: | ---: | ---: |
| Korean (ko) | korean | 95.8% / 0% · 665.3/694.4 | 0.8% / 90% · 654.2/683.7 | — |
| Russian (ru) | eslav | 81.1% / 0% · 676.2/691.4 | 0.0% / 100% · 676.0/694.7 | — |
| Ukrainian (uk) | eslav | 80.4% / 0% · 677.5/688.1 | 1.1% / 80% · 675.2/696.5 | — |
| Kazakh (kk) | cyrillic | 81.8% / 0% · 673.8/687.7 | 1.1% / 80% · 674.4/686.0 | — |
| Arabic (ar) | arabic | 100.0% / 0% · 674.9/685.4 | 78.3% / 0% · 679.3/689.6 | — |
| Persian (fa) | arabic | 95.5% / 0% · 674.1/681.9 | 79.2% / 0% · 672.2/683.0 | — |
| Urdu (ur) | arabic | 100.0% / 0% · 671.9/677.0 | 83.8% / 0% · 670.4/680.9 | — |
| Thai (th) | th | 100.0% / 0% · 668.7/683.8 | 2.3% / 70% · 673.1/682.9 | — |
| Hindi (hi) | devanagari | 97.1% / 0% · 674.5/683.6 | 1.9% / 70% · 677.3/687.6 | — |
| Marathi (mr) | devanagari | 91.5% / 0% · 671.8/681.5 | 2.1% / 70% · 672.9/693.7 | — |
| Tamil (ta) | ta | 86.9% / 0% · 681.0/686.6 | 0.4% / 90% · 678.8/696.9 | — |
| Telugu (te) | te | 88.2% / 0% · 658.4/687.7 | 4.7% / 50% · 644.5/688.9 | — |
| Greek (el) | el | 44.6% / 0% · 682.6/688.3 | 1.2% / 70% · 677.5/699.0 | — |
| Vietnamese (vi) | latin | 19.5% / 0% · 675.1/686.8 | 19.5% / 0% · 681.6/690.4 | — |
| Turkish (tr) | latin | 1.0% / 80% · 675.8/684.8 | 0.0% / 100% · 676.1/689.8 | — |
| Polish (pl) | latin | 0.0% / 100% · 682.3/687.7 | 0.5% / 90% · 675.2/691.7 | — |
| Indonesian (id) | latin | 0.0% / 100% · 675.7/689.9 | 0.0% / 100% · 679.9/689.6 | — |
| Chinese (zh) | multilingual | 0.0% / 100% · 669.4/681.1 | 2.7% / 80% · 676.8/685.8 | 94.6% / 0% · 20.5/21.5 |
| English (en) | en | 0.0% / 100% · 671.5/681.5 | 0.0% / 100% · 677.8/682.3 | 17.4% / 0% · 9.8/11.2 |

Windows inserted spaces between Chinese characters. For example, at 48 px it returned `今 天 下 了 一 点 雨 。` for `今天下了一点雨。`. As a separate diagnostic, removing only ASCII spaces from the returned Chinese strings gave 17.6% CER and 5/10 exact. The table uses the raw Core result for every engine.

Latin v5 improved Turkish from 8/10 to 10/10 exact, cost one exact Polish frame, and tied embedded v6 on Indonesian. The multilingual v5 control also lost two exact Chinese frames. The results support selecting a recognizer by source language.

## Detection and recognition time

The embedded v6 small detector produced exactly one box on every frame (190/190). In Hangul, Cyrillic, Arabic script, Thai, Devanagari and Tamil, that box contained the entire reference ink rectangle on every frame. Each recognizer therefore received a crop even when its text was empty or in the wrong script. The boxes include a margin. Intersection over union (IoU) is the area shared by the detector and ink rectangles divided by their combined area. At IoU ≥ 0.5, Korean passed 10/10, Russian 8/10, Ukrainian and Kazakh 9/10 each, Arabic 5/10, Persian 8/10, Urdu 2/10, Thai 8/10, Hindi 10/10, Marathi 9/10 and Tamil 10/10. The lower Arabic-script figures reflect looser boxes. Multiple-line and cluttered-frame detection remain unmeasured.

All 380 matched PP readings (190 frames × two models) had identical text and boxes at two and four threads. The table gives median/p95 milliseconds. Crop time starts with the detected crops and includes recognition resizing, inference and CTC decoding.

| Language | 4 threads, v6 full | 4 threads, v5 full | 2 threads, v6 crops | 2 threads, v5 crops | 4 threads, v6 crops | 4 threads, v5 crops |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ko | 381.6/388.9 | 387.8/394.4 | 15.7/22.1 | 19.4/23.0 | 11.4/13.4 | 14.4/16.5 |
| ru | 385.9/391.4 | 386.9/394.2 | 16.0/19.7 | 16.8/19.8 | 12.4/13.6 | 13.8/15.6 |
| uk | 376.8/388.1 | 387.4/393.2 | 17.0/19.7 | 17.9/23.6 | 13.0/15.4 | 14.5/17.4 |
| kk | 385.6/396.1 | 382.3/400.7 | 15.5/16.8 | 16.2/19.8 | 12.3/13.0 | 13.2/14.4 |
| ar | 383.8/390.0 | 388.3/392.0 | 15.8/18.5 | 17.7/22.7 | 11.6/13.0 | 13.6/14.7 |
| fa | 386.3/390.7 | 383.8/401.7 | 15.5/15.8 | 17.6/20.3 | 11.6/12.2 | 12.9/16.4 |
| ur | 386.3/397.0 | 387.1/394.9 | 15.4/18.4 | 17.9/19.3 | 12.3/12.6 | 13.9/16.1 |
| th | 386.5/391.8 | 382.7/388.2 | 15.1/17.7 | 15.7/18.1 | 11.8/12.6 | 12.5/14.6 |
| hi | 384.9/390.1 | 381.6/387.7 | 15.7/16.8 | 16.0/17.5 | 12.3/12.9 | 12.5/13.8 |
| mr | 379.3/389.2 | 385.9/391.5 | 14.8/15.1 | 15.8/17.0 | 11.7/13.2 | 12.5/16.3 |
| ta | 389.7/394.6 | 387.8/400.2 | 22.3/25.0 | 23.7/25.7 | 17.2/18.2 | 18.9/22.1 |
| te | 381.5/388.4 | 387.4/395.8 | 16.2/19.4 | 15.9/18.9 | 11.9/15.2 | 13.1/15.7 |
| el | 388.2/396.4 | 391.5/404.3 | 19.3/22.1 | 18.7/22.3 | 12.7/15.8 | 16.1/18.3 |
| vi | 386.5/394.6 | 386.0/391.9 | 17.1/19.3 | 16.8/20.2 | 12.4/14.4 | 14.2/18.7 |
| tr | 381.3/392.6 | 388.1/391.1 | 16.2/21.1 | 16.3/21.7 | 11.5/14.4 | 14.4/15.8 |
| pl | 384.5/387.9 | 385.3/390.8 | 16.9/19.2 | 17.3/22.6 | 12.2/14.3 | 13.3/18.7 |
| id | 384.5/389.3 | 384.1/393.8 | 16.5/18.9 | 16.7/20.4 | 12.4/13.6 | 13.5/17.1 |
| zh | 381.7/386.6 | 385.5/392.6 | 15.4/16.9 | 18.4/19.1 | 11.3/12.3 | 13.9/15.1 |
| en | 385.8/392.2 | 385.0/394.2 | 17.1/24.5 | 16.9/26.5 | 12.3/16.7 | 15.5/20.7 |

For Korean, v5 crop recognition took 19.4 ms median against v6's 15.7 ms at two threads, and 14.4 ms against 11.4 ms at four. Full-frame medians were 654.2 vs 665.3 ms at two threads and 387.8 vs 381.6 ms at four. The full-frame difference changed direction between runs. The measured benefit was reading Hangul accurately.

## Method

- Windows 11 build 26300, native x86-64, Intel Core Ultra 7 255HX, 20 logical processors. Core 0.2.7 at `cb878f74256a39cdc9a5e7932eb5ee706ebedb02`, Rust 1.99.1, locked release build, RTen 0.28.0 with the existing `onnx_format` feature. Sub 1 selects two OCR threads alongside CPU translation and four alongside GPU translation. No translator ran during timing.
- Five original sentences per language, rendered at 32 and 48 device-independent pixels at 96 DPI, 190 frames in total. Windows Presentation Foundation shaped the text with the language's culture and right-to-left layout for Arabic, Persian and Urdu. White glyphs with a black outline on solid grey, horizontally centred, bottom of ink at y = 650 in a 1280 × 720 frame. Malgun Gothic for Korean, Microsoft YaHei for Chinese, Leelawadee UI for Thai, Nirmala UI for the Indic scripts, Tahoma for the Arabic scripts, Segoe UI elsewhere. The primary font's character map contains every reference character in each group. [Sentences](../../core/examples/ocr_pack_spike/sentences.tsv) · [Renderer](../../core/examples/ocr_pack_spike/render.ps1)
- Both PP paths call Core's `recognize_bgra` on the same full BGRA pixels. Both use the embedded detector, crop logic and 0.5 mean character confidence cutoff. The test substitutes only the v5 recognizer and dictionary. Each language has one untimed warmup frame per engine. The harness alternates which PP model sees each frame first. The timer includes pixel conversion, detection, recognition and filtered text assembly. A separate pass records the raw boxes and times recognition of all detected crops for that frame. Disk reads, initialization, capture, IPC and translation are outside the timers. [Rust harness](../../core/examples/ocr_pack_spike/measure.rs)
- Core API 1's `ocrLanguages` handler returned `en-US` and `zh-Hans-CN`. Only those tags went through the `windows` engine. Its time includes Core's in-process request dispatch and native OCR. Windows exposes no `maxThreads` option. Settings and installed languages were left as found.
- Each image has one reference line. Character error rate (CER) is the sum of character insertions, deletions and substitutions divided by the total reference length. Both sides use Unicode NFC, so canonically equivalent characters compare equal. Spaces, punctuation, case and extra line breaks count. An empty result loses the whole line. Exact-line rate is the share of complete frame strings equal to the reference. Latency uses the ordinary sample median and nearest-rank p95. With ten observations, p95 is the maximum. [Scorer](../../core/examples/ocr_pack_spike/score.py)

## Input and decoding contract

All ten official exports declare one float image input `[batch, 3, 48, width]` and one output `[batch, steps, classes]`. The batch and width are dynamic. The graph has no top-level ONNX metadata properties. Read the ordered strings in `PostProcess.character_dict` from the matching YAML. Preserve case, punctuation, whitespace and multi-code-point entries. Each graph's class dimension equals the number of YAML entries plus two. The first class is the CTC blank. Dictionary entry zero maps to class one. Append a single ASCII space as the final class.

Paddle's recognizer uses BGR channel order, bilinear resizing to height 48, and three planar channels. All channels use mean 0.5 and standard deviation 0.5 after scaling bytes by 1/255. Core's `pixel / 127.5 - 1` is equivalent. Both preserve the crop's aspect ratio for ordinary widths and fill the right side with normalized zero. The base width is 320. Current PaddleX floors each crop's dynamic canvas width, caps it at 3,200 and pads to the widest member of the batch. Core takes the widest aspect ratio first, floors the batch width, rounds each resized width up within that canvas and groups up to six crops by aspect ratio. A narrower member can consequently differ by one column. Core has no 3,200-column cap. [Core batch and decoder](../../core/src/ocr/ppocr/recognize.rs) · [Core pixel conversion](../../core/src/ocr/ppocr/image.rs) · [PaddleX reference](https://github.com/PaddlePaddle/PaddleX/blob/b4bb96b1787f1f969e929b083e01c185739c3dfa/paddlex/inference/models/text_recognition/processors.py)

Greedy CTC decoding takes the most likely class at each time step, collapses adjacent duplicates and removes class zero. Core averages the probabilities of the retained steps. Its decoder and threshold ran unchanged for the main table. PaddleX applies bidirectional text reordering to Arabic-pack results after CTC. PaddleOCR's `pred_reverse` reverses runs while preserving ASCII letters, digits and selected punctuation within each run. Core emits raw CTC order and sorts boxes on the same row from left to right. [PaddleX predictor](https://github.com/PaddlePaddle/PaddleX/blob/b4bb96b1787f1f969e929b083e01c185739c3dfa/paddlex/inference/models/text_recognition/predictor.py) · [PaddleOCR decoder](https://github.com/PaddlePaddle/PaddleOCR/blob/fa30849b01ef78073c775cccb6c29bb43415cf3e/ppocr/postprocess/rec_postprocess.py)

Reordering the Arabic-pack readings with Windows ICU 72.1 (first strong character sets direction, mirrored punctuation) reduced Arabic CER from 78.3% to 8.2%, Persian from 79.2% to 15.3%, and Urdu from 83.8% to 36.8%. All three still scored 0/10 exact. For example, the pack returned `مويلا فيفخ رطملا` for `المطر خفيف اليوم.`. Reordering recovered the words but could not recover the missing period. PaddleOCR's simpler `pred_reverse` gave 10.3%, 15.3% and 36.8%, respectively. It reverses the Arabic-Indic digits in `١٢`. ICU preserves their order. Each number reference uses the digits rendered for its language. These are two-thread offline accuracy comparisons. The latency tables time the raw decoder.

## Model inventory

All files below are Apache-2.0 according to their PaddlePaddle model cards. Links pin the repository revision. Sizes and SHA-256 digests are from the downloaded bytes. All 18 ONNX files also match their publisher's Git LFS size and digest. Each YAML belongs to the ONNX directly above it. No local conversion was necessary. Language assignments follow [PaddleOCR's model table](https://www.paddleocr.ai/latest/en/version3.x/algorithm/PP-OCRv5/PP-OCRv5_multi_languages.html).

| Model or configuration | Source | Bytes | SHA-256 |
| --- | --- | ---: | --- |
| arabic_PP-OCRv5_mobile_rec | [ONNX](https://huggingface.co/PaddlePaddle/arabic_PP-OCRv5_mobile_rec_onnx/resolve/14aaedcd75825982689ecf5cd64ab33ee083215a/inference.onnx) | 7,998,947 | `799113ebf267fbe742deb99eb36e8d42c9ddc5291ceacf92add41b4d52a59110` |
| ↳ 747 dictionary entries | [YAML](https://huggingface.co/PaddlePaddle/arabic_PP-OCRv5_mobile_rec_onnx/resolve/14aaedcd75825982689ecf5cd64ab33ee083215a/inference.yml) | 6,165 | `21368419e6c016c31db55d316d59e11c128e1913e6e6fe10287084710043d3a6` |
| cyrillic_PP-OCRv5_mobile_rec | [ONNX](https://huggingface.co/PaddlePaddle/cyrillic_PP-OCRv5_mobile_rec_onnx/resolve/2cef88145434beb8afa9dd82d77d799eb1ad7b29/inference.onnx) | 8,048,799 | `5371ee1ddaa7983cc62d0818d99e982b6804638c85e4f960d59a574094e172e5` |
| ↳ 850 dictionary entries | [YAML](https://huggingface.co/PaddlePaddle/cyrillic_PP-OCRv5_mobile_rec_onnx/resolve/2cef88145434beb8afa9dd82d77d799eb1ad7b29/inference.yml) | 6,991 | `5c76cc91fa98410178a09f498db10050d0ec1634a660053d3005ab7be581f501` |
| devanagari_PP-OCRv5_mobile_rec | [ONNX](https://huggingface.co/PaddlePaddle/devanagari_PP-OCRv5_mobile_rec_onnx/resolve/251aec19e36739540d35e2cc943f6aa7503b98e5/inference.onnx) | 7,912,311 | `cb789212ce96c69d3e74728ae4309d179281d68cb3945d0616b67cafab41c986` |
| ↳ 568 dictionary entries | [YAML](https://huggingface.co/PaddlePaddle/devanagari_PP-OCRv5_mobile_rec_onnx/resolve/251aec19e36739540d35e2cc943f6aa7503b98e5/inference.yml) | 5,027 | `9bd172dd26440c8ce94d1cde5d5baea6aefdc7cf3c5c8492e0beedef656d4e54` |
| el_PP-OCRv5_mobile_rec | [ONNX](https://huggingface.co/PaddlePaddle/el_PP-OCRv5_mobile_rec_onnx/resolve/8152b89d2ee0e1d4c92decab75fe75e5e3d836b6/inference.onnx) | 7,808,735 | `2acf17fcaea2bc81b878e311e6263b8885f48bb03796f75f9f30ed3242bbaa6d` |
| ↳ 354 dictionary entries | [YAML](https://huggingface.co/PaddlePaddle/el_PP-OCRv5_mobile_rec_onnx/resolve/8152b89d2ee0e1d4c92decab75fe75e5e3d836b6/inference.yml) | 3,317 | `17d85b2fe2d2f24cd4ab07bcbc33e0c126859b956ced36e281dc65e2d0c1f0bf` |
| en_PP-OCRv5_mobile_rec | [ONNX](https://huggingface.co/PaddlePaddle/en_PP-OCRv5_mobile_rec_onnx/resolve/3fafbc3b5dcf93dd72add9f48368be8a3a2cd33b/inference.onnx) | 7,848,423 | `b5f833dfc5d0eb71da397b4efa06ebeee9b431b690a47d6af40d77d8eabc557f` |
| ↳ 436 dictionary entries | [YAML](https://huggingface.co/PaddlePaddle/en_PP-OCRv5_mobile_rec_onnx/resolve/3fafbc3b5dcf93dd72add9f48368be8a3a2cd33b/inference.yml) | 3,964 | `27e91d0582f40168aa218303c76e184bc78fa7a5d105aad0cfbad8458b441067` |
| eslav_PP-OCRv5_mobile_rec | [ONNX](https://huggingface.co/PaddlePaddle/eslav_PP-OCRv5_mobile_rec_onnx/resolve/9a32171fc5718746875e1a261818884517975013/inference.onnx) | 7,887,627 | `b3018ef2b09a0250b6e0c8e871c927098363e5fd4df890cc68e8358eb0aaf1bd` |
| ↳ 517 dictionary entries | [YAML](https://huggingface.co/PaddlePaddle/eslav_PP-OCRv5_mobile_rec_onnx/resolve/9a32171fc5718746875e1a261818884517975013/inference.yml) | 4,538 | `025039bac23eb4a308efcefa4d58eab3af440767815c6ba6938468bf6353ee5a` |
| korean_PP-OCRv5_mobile_rec | [ONNX](https://huggingface.co/PaddlePaddle/korean_PP-OCRv5_mobile_rec_onnx/resolve/5c6f574b8e2230adf4287b33e736d71b9fabd28e/inference.onnx) | 13,418,787 | `92f0b7785e64fc9090106a241cf4c1eb97472824558272751b88a2a4476d3a08` |
| ↳ 11,945 dictionary entries | [YAML](https://huggingface.co/PaddlePaddle/korean_PP-OCRv5_mobile_rec_onnx/resolve/5c6f574b8e2230adf4287b33e736d71b9fabd28e/inference.yml) | 96,039 | `f757fa1c40e99edcf27e9cce879b93eb2a51fa46f5ef39095689b8c37dd75998` |
| latin_PP-OCRv5_mobile_rec | [ONNX](https://huggingface.co/PaddlePaddle/latin_PP-OCRv5_mobile_rec_onnx/resolve/89d3a50e2c27e2e7cceeab0e944c25c807d5db4f/inference.onnx) | 8,042,023 | `7888113072263cb471b93f66dd5e2ad70548dc526fa1ace760d0d973dd121498` |
| ↳ 836 dictionary entries | [YAML](https://huggingface.co/PaddlePaddle/latin_PP-OCRv5_mobile_rec_onnx/resolve/89d3a50e2c27e2e7cceeab0e944c25c807d5db4f/inference.yml) | 6,817 | `0bbe984570f597af3638e50bdf2e8276f3ab26a61966096538b3b0d1849f5c84` |
| PP-OCRv5_mobile_rec | [ONNX](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_rec_onnx/resolve/ed152b8b495f84de93cda5709d768548a9127622/inference.onnx) | 16,534,782 | `da72dc72ca4dc220df0dfde68c1dedc31c58d3e76a25871122e5056227d50092` |
| ↳ 18,383 dictionary entries | [YAML](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_rec_onnx/resolve/ed152b8b495f84de93cda5709d768548a9127622/inference.yml) | 148,345 | `5dfeb2777f6d0db8177d8128a8acfcf6e6276dc4ac73ea3bf0dc06d6a5e85d8e` |
| PP-OCRv6_medium_det | [ONNX](https://huggingface.co/PaddlePaddle/PP-OCRv6_medium_det_onnx/resolve/61323801669c338b7891481ec7bac61ce31b576a/inference.onnx) | 62,032,837 | `eb13b44b25bb36f89528b68720af8a61d9cf381176107f465db1757b65d086e1` |
| ↳ detector config | [YAML](https://huggingface.co/PaddlePaddle/PP-OCRv6_medium_det_onnx/resolve/61323801669c338b7891481ec7bac61ce31b576a/inference.yml) | 886 | `7298d5ead546584af2504d03355f881ac7a7bc0eb1e282d3e159277c1d0af871` |
| PP-OCRv6_medium_rec | [ONNX](https://huggingface.co/PaddlePaddle/PP-OCRv6_medium_rec_onnx/resolve/50c7eacafc52fa7bcf4194e8cd08e46f8558504b/inference.onnx) | 76,554,979 | `9c09abf0957f7968c7586464b7397b84ad2387a0497a351af40e9acc71b673ba` |
| ↳ 18,708 dictionary entries | [YAML](https://huggingface.co/PaddlePaddle/PP-OCRv6_medium_rec_onnx/resolve/50c7eacafc52fa7bcf4194e8cd08e46f8558504b/inference.yml) | 150,580 | `991b700facf5b50a7de193468207d5f4255b538dde0d312ae3b7c7a9b6873129` |
| PP-OCRv6_small_det | [ONNX](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_det_onnx/resolve/28fe5895c24fd108c19eb3e8479f4ab385fbfc62/inference.onnx) | 9,880,512 | `d73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e` |
| ↳ detector config | [YAML](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_det_onnx/resolve/28fe5895c24fd108c19eb3e8479f4ab385fbfc62/inference.yml) | 885 | `193f435274bf9f0b5f71a929bbfbcf148282df7e633b34e7c373e8f44741b516` |
| PP-OCRv6_small_rec | [ONNX](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx/resolve/b8f84f0b80c529de40b4fbb3544b84fa7233a513/inference.onnx) | 21,159,378 | `5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634` |
| ↳ 18,708 dictionary entries | [YAML](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx/resolve/b8f84f0b80c529de40b4fbb3544b84fa7233a513/inference.yml) | 150,579 | `ab078671bb49f06228eadccd34f1bb501e157f7a047095ffb943ba81512c77d1` |
| PP-OCRv6_tiny_det | [ONNX](https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_det_onnx/resolve/2ba1506c0380b8f0b03dd142459aac66d4421f6c/inference.onnx) | 1,780,590 | `193bab7a04fca699a6c82e6abb5b81bdb28177f0abd4062552b04908dafb19f8` |
| ↳ detector config | [YAML](https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_det_onnx/resolve/2ba1506c0380b8f0b03dd142459aac66d4421f6c/inference.yml) | 883 | `3ac018be6f97499a08faa3bbdeb33640968d9307f6736d152902747a9f259593` |
| PP-OCRv6_tiny_rec | [ONNX](https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_rec_onnx/resolve/2612ab37152ae0a677521bae4e1e3d4fb4cf7c30/inference.onnx) | 4,462,639 | `9ef676d6ed3c88256a2d92c640c44f25b0c40947e111b14b8be8f594091563e6` |
| ↳ 6,904 dictionary entries | [YAML](https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_rec_onnx/resolve/2612ab37152ae0a677521bae4e1e3d4fb4cf7c30/inference.yml) | 55,571 | `66170210bad538e83fff3c4a3867e547d6bf20b50d64b20347c4b913f3034ea1` |
| ta_PP-OCRv5_mobile_rec | [ONNX](https://huggingface.co/PaddlePaddle/ta_PP-OCRv5_mobile_rec_onnx/resolve/0db89798af0d5218fad9ea7ace0557526e9077f1/inference.onnx) | 7,885,691 | `c6d2b682d2a0ea4cb1fccdba295976f93fd439964d16cdc666cadef531accbee` |
| ↳ 513 dictionary entries | [YAML](https://huggingface.co/PaddlePaddle/ta_PP-OCRv5_mobile_rec_onnx/resolve/0db89798af0d5218fad9ea7ace0557526e9077f1/inference.yml) | 4,579 | `88a28f5a1bb30cabe38a0985cb5e6619fa4f0c7c78e57a08274674228c5219a6` |
| te_PP-OCRv5_mobile_rec | [ONNX](https://huggingface.co/PaddlePaddle/te_PP-OCRv5_mobile_rec_onnx/resolve/f1197c83430241c58c64b0952b3a80366d04eeba/inference.onnx) | 7,898,759 | `8238bfc46d4cffe720ed6706e3842802467343497428693ff2bfb4e6b3caa36b` |
| ↳ 540 dictionary entries | [YAML](https://huggingface.co/PaddlePaddle/te_PP-OCRv5_mobile_rec_onnx/resolve/f1197c83430241c58c64b0952b3a80366d04eeba/inference.yml) | 4,795 | `acebbe53f1831bf28ddfed75aedf58225d7aa5d09100c1d5a9140a2a53b137ce` |
| th_PP-OCRv5_mobile_rec | [ONNX](https://huggingface.co/PaddlePaddle/th_PP-OCRv5_mobile_rec_onnx/resolve/1d4adbbafb1034a2fd6618498575b81ea7b69f69/inference.onnx) | 7,891,015 | `27618be66018f8598ac0a526a593f9f1cebf794e7eded93428e8fb016e537f5f` |
| ↳ 524 dictionary entries | [YAML](https://huggingface.co/PaddlePaddle/th_PP-OCRv5_mobile_rec_onnx/resolve/1d4adbbafb1034a2fd6618498575b81ea7b69f69/inference.yml) | 4,667 | `f6ba7fefc38ca1ff398ddafa75d67d16e0b3757c4e6c833adffee98a981766c9` |

Core embeds RapidOCR's conversion of v6 small. Its detector is 9,929,594 bytes, recognizer 21,234,383 bytes and dictionary 74,947 bytes. Their measured SHA-256 values match the three entries in [Core's model inventory and source URLs](../../core/models/ppocr/README.md). These files are also Apache-2.0.

PaddlePaddle publishes both detector and recognizer ONNX for all three v6 tiers. Tiny has 6,904 dictionary entries. Official small and medium both have exactly the embedded small dictionary's 18,708 strings in the same order. With the appended space that is 18,709 printable classes and 18,710 classes including blank. Medium adds no script or Vietnamese character. Its runtime speed and accuracy are unmeasured.

## Changes for a product implementation

1. Add a reviewed Core manifest for the supported pack IDs. Pin each model, its ordered dictionary, byte sizes, hashes, license and allowed language tags. Extend Core's existing client-partitioned install and repair paths to install and verify a matching pair atomically. Keep the v6 detector and default recognizer embedded. [Core storage contract](../adr/0005-client-partitioned-core-storage.md)
2. Add an optional pack selector behind a new API 1 capability on `ocrInitialize` and `ocrRecognizeBgra`. Validate it against the local manifest. Give missing and mismatched packs explicit results. Reuse the detector and thread pool when switching recognizers. Cache by verified pack identity, and validate the output rank and class count before mapping indices. Existing clients can continue to request the embedded engine without a pack.
3. Select the dictionary and reading order per pack. Keep height, channel order, normalization, blank index, final space and CTC scoring common to this family. Bound the pack input width to the reference limit before allocating the batch. Match per-crop rounding where exact upstream preprocessing is required. Add tests for minimum and wide inputs, multiple crops, repeated labels, space and dictionary mismatches.
4. For the Arabic pack, return logical Unicode order to the translator and UI, preserve digit and Latin runs, and join fragments on the same row in the right direction. Test Arabic, Persian and Urdu with punctuation, mixed numbers and multiple boxes. Validate script-specific error rates before offering each language.
5. Update Sub 1's source-language routing in `ocr/language.rs`, its Core client, setup and pack picker. Offer a verified Korean pack as a distinct choice beside installed Windows OCR. Keep explicit Windows selection and older Core pins working. Update Core API, language support and license documentation when shipping. [Current routing](../../src-tauri/src/ocr/language.rs) · [Current embedded-engine decision](../adr/0007-embedded-pp-ocr-recognizer.md)

## Reproduction and limits

Use the linked ONNX and YAML files in `C:\tmp\ocr-spike\models\<model>\`. For each v5 model, serialize the YAML's `PostProcess.character_dict` array unchanged as UTF-8 `charset.json` beside `inference.onnx`. A YAML parser must preserve the scalar strings, including quoted digits and punctuation. For example, with a locally installed js-yaml 3 or 4, run this in each model directory:

```powershell
node -e "const fs=require('fs'),y=require('js-yaml'); const d=y.load(fs.readFileSync('inference.yml','utf8'),{schema:y.FAILSAFE_SCHEMA}); fs.writeFileSync('charset.json',JSON.stringify(d.PostProcess.character_dict))"
```

Run from the worktree root with locally cached dependencies and PowerShell 7:

```powershell
$env:OCR_SPIKE_DIR = 'C:\tmp\ocr-spike'
$env:CARGO_TARGET_DIR = Join-Path $env:OCR_SPIKE_DIR target
if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { $env:CARGO_BUILD_JOBS = '1' }
pwsh -NoProfile -STA -File core/examples/ocr_pack_spike/render.ps1 $env:OCR_SPIKE_DIR
foreach ($limit in '2','4') {
    $env:OCR_SPIKE_THREADS = $limit
    cargo test --offline --locked --release --manifest-path core/Cargo.toml --lib measure_packs -- --ignored
    python -I -X utf8 core/examples/ocr_pack_spike/score.py $env:OCR_SPIKE_DIR $limit
}
```

The harness writes one record per frame and engine to `results-2.jsonl` and `results-4.jsonl` under the scratch directory. The two runs contain 760 PP measurements and 20 Windows measurements. Both opt-in runs passed. The focused Core OCR suite passed 37 tests. Release Clippy, Rust formatting and documentation checks passed. The full Windows gate was outside the permitted network scope.

The ten frames per language repeat five lines at two sizes. The results apply to short horizontal text on grey, with one font family per language and no concurrent translation. Real footage, moving backgrounds, app subtitle-strip timing, capture cadence, ARM64, Windows OCR for other languages, numerical parity with PaddleX, and pack installation or switching in a shipping client are unmeasured.
