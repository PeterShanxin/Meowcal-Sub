# Snapdragon X Elite translation runtime comparison

Keep the Core 0.3.9 runtime choices on this device. GenieX 0.14.0 ran on the
NPU, but its 10 ms median advantage fell below 1 ms on matching replies.
The Adreno result changed direction when the launch order changed.

## Warm request time

Each run excludes two warmups per worker. Times cover a complete nonstreaming
chat request over loopback, in milliseconds. P95 uses nearest rank.

| Backend and setting | Requests | P50 | P95 | Maximum |
| --- | ---: | ---: | ---: | ---: |
| NPU 0.12.1, sampled | 512 | 326.2 | 630.5 | 872.6 |
| NPU 0.14.0, sampled | 512 | 316.2 | 636.6 | 772.7 |
| NPU 0.12.1, temperature 0 | 192 | 292.6 | 574.8 | 650.9 |
| NPU 0.14.0, temperature 0 | 192 | 293.7 | 565.4 | 646.6 |
| Adreno b13714, few-row Q4_K path disabled | 32 | 546.0 | 1065.9 | 1224.4 |
| Adreno b13714, default 512-row limit | 32 | 609.4 | 1494.2 | 1622.7 |

**Hexagon.** All sampled requests completed in under one second on both
versions. With the same seeds, the versions returned different text on 150
of 512 pairs. The candidate had a lower median in 12 of 16 paired runs.
The 95% bootstrap interval for the median change spanned −5.12% to +0.09%
(3,000 resamples of paired runs). For the 362 pairs with identical reply
text and token counts, P50 was 306.5 versus 306.1 ms. This subset changes
the cue mix. It helps check for output differences but cannot establish
their cause. No observed failure distinguished the two versions.
Revisit when an update addresses this v73 workload or a reproducible fault.

**Adreno.** [llama.cpp #35464](https://github.com/ggml-org/llama.cpp/pull/35464)
included a kernel for narrow Q4_K weights. The model had 48 eligible
projections. On b13714, switching `GGML_OPENCL_Q4K_NDST4_MAX_ROWS` from
0 to 512 moved P50 from 546 to 767 ms. In the reverse run, the same
off/on comparison was 570 versus 542 ms. All 32 paired replies matched.
This short test did not trace kernel invocations or compare b13714 against
the shipped b10155 package. The first run compiled kernels before warmup.
Repeat with warm caches during OpenCL regression testing before changing
the GPU package.

## Method and limits

- Windows ARM64 build 26300 on AC power, Snapdragon X Elite X1E80100,
  32 GiB RAM, Hexagon driver 30.0.215.0, Adreno X1-85 driver 31.0.148.0.
  Background load varied. Display scaling, application profile and text
  recognition settings do not apply to this worker-only test.
- The local probe used checkout `36667422897eb07bf394f2bf0f231c2d1df7091d`.
  The fixtures and manifests matched [the reviewed source baseline](https://github.com/PeterShanxin/Meowcal-Sub/tree/561001043bb0171171d8eb719c17afbfb624f987).
  The probe ran official Windows ARM64 release binaries in isolated directories.
  The NPU pairs used [b12948 with GenieX 0.12.1](https://github.com/PeterShanxin/Meowcal-Sub/blob/561001043bb0171171d8eb719c17afbfb624f987/core/config/snapdragon-htp.v1.json) and [b13565](https://github.com/ggml-org/llama.cpp/releases/tag/b13565)
  with [GenieX 0.14.0](https://github.com/qualcomm/GenieX/releases/tag/v0.14.0).
  Diagnostic runs confirmed 33/33 layers on HTP0 with v73 and 128 MiB of KV
  cache. All four Adreno runs placed 33/33 layers on GPUOpenCL.
- Each pair used the same HY-MT1.5-1.8B Q4_K_M file, shuffled cue order
  and seeds. Each version started first in half the pairs. Workers used
  eight threads, a 2,048-token context and one slot. Sampling
  used temperature 0.7, top-k 20, top-p 0.6, repeat penalty 1.05 and a
  120-token limit. The separate decoding check used temperature 0 and seed 0.
- The sampled NPU runs used eight cues from [the runtime comparison](../../evals/runtime-architecture/cases.json),
  eight from [the subtitle evaluation](../../evals/subtitle-eval-v1.json) and eight additional quality probes
  16 times each, plus 32 new bilingual cues four times each. One cue
  from the subtitle evaluation also appeared in the quality probes, giving 55 distinct prompts.
  Each prompt used only the current cue. Fixed decoding used the 16
  repository cues and 32 bilingual cues four times each. Adreno used the 16
  repository cues twice per setting.
- These measurements exclude launch, app validation, OCR and overlay delivery.
  They do not establish translation quality, crash recovery, performance
  on other hardware or package upgrade behavior.
