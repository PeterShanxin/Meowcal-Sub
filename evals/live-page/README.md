# Whole-screen text probe (#621)

This standalone Windows x64 executable uses Core's PP-OCRv6 models, image
conversion, box extraction, adapter checks and recognition helpers by path.
Its thread counts, input sizes and synchronous Windows ML session are local
to this experiment. DirectX requires a verified discrete adapter.

From the repository root with the Rust dependencies cached, run in PowerShell.

```powershell
cargo build --manifest-path evals/live-page/Cargo.toml --release --offline --locked -j 6
$p = '.\evals\live-page\target\release\live-page.exe'
& $p detect 2
& $p detect 4
& $p detect 8
& $p detect dx
& $p blocks
& $p pace dx 1600
& $p look "$env:TEMP\look.png"
```

For real capture, play a video on the 2560 × 1440 primary display and run
`& $p live dx 1600`. Only `live` reads the screen. It uses Windows GDI for
three 15-second runs. Pixels and recognized text stay in memory. Check that
frames differ and the expected text produces boxes. `pace` uses the same
loop on a generated four-second video. Both commands accept `2`, `4`, `8`
or `dx` and any width below. `look` draws authored Chinese labels over the HUD.

## Provisional results

Core Ultra 7 255HX, RTX 5060 Laptop, Windows build 26300, shared machine.
The 1600 px DirectX input cleared the five detections/s target and found
all 110 small lines in this set.
At 1600 px, the generated video held 5.00 frames/s with changed-block OCR
at 1.44 CPU seconds/s and 8.4% GPU. Detection alone used 1.34 and 8.7%.

With a 1080p film playing full screen, `live dx 1600` measured real capture.
The film had a fixed label and opening titles in the picture.

| Work | Frames/s | p50/p95 ms | CPU seconds/s | GPU % |
|---|---:|---:|---:|---:|
| Detection, unlimited | 10.82 | 91.4/116.3 | 0.59 | 18.4 |
| Detection at 5/s | 5.00 | 95.9/116.3 | 0.28 | 8.5 |
| Detection and changed-block OCR at 5/s | 3.87 | 169.7/351.2 | 1.37 | 6.6 |

Detection clears the target on real frames. Reading changed blocks on the CPU
in the same loop does not, so recognition needs its own thread or the GPU.

Each reader cell gives detections/s · p50/p95 ms · process CPU seconds
per elapsed second. One CPU second/s occupies one logical processor.
GPU % is the busiest GPU engine's mean utilization for this process.

| Input | CPU 2 | CPU 4 | CPU 8 | DirectX | GPU % | Small lines found |
|---|---|---|---|---|---:|---:|
| 960 | 4.36 · 224.6/263.8 · 1.69 | 6.56 · 153.1/162.8 · 2.63 | 8.40 · 119.4/126.9 · 3.68 | 37.86 · 24.8/31.7 · 2.04 | 20.7 | 68/110 (61.8%) |
| 1280 | 2.56 · 386.7/411.7 · 1.70 | 4.14 · 241.3/262.9 · 2.75 | 5.49 · 179.7/190.4 · 4.05 | 23.94 · 40.7/51.0 · 1.74 | 22.6 | 107/110 (97.3%) |
| 1600 | 1.65 · 596.3/649.8 · 1.68 | 2.62 · 383.2/415.8 · 2.74 | 3.58 · 279.1/297.7 · 3.99 | 16.35 · 61.1/65.5 · 1.98 | 25.3 | 110/110 (100.0%) |
| 2560 | 0.68 · 1474.6/1572.0 · 1.72 | 1.09 · 920.0/956.4 · 2.89 | 1.64 · 600.9/630.0 · 4.54 | 10.92 · 91.3/95.8 · 1.59 | 44.2 | 110/110 (100.0%) |

`detect` times 20 whole 2560 × 1440 frames after one warm-up per size.
Each scene contributes five frames. Timing includes conversion, resizing,
inference, readback and box extraction. Rates use elapsed time and percentiles
use nearest rank. Each fully visible line can match one box with intersection
over union ≥ 0.40. Small lines use 10–18 px fonts. Counts include repeats.

`blocks` runs 1600-wide DirectX detection and four-thread CPU recognition
on 21 frames per scene at five samples/s (seed 621). The table gives mean
recognition time after the first frame. Each frame uses both methods in
alternating order. Scrolling moves 120 px/s.

| Scene | All → selected ms/frame | New or changed/s | Same ID | Unnecessary reads | Requests/s |
|---|---:|---:|---:|---:|---:|
| Static page | 600.51 → <0.01 | 0 | 400/400 | 0/400 | 0 |
| Scrolling | 694.24 → 38.97 | 2 | 394/400 | 3/395 | 3.5 |
| Captions | 101.91 → 4.66 | 0.75 | 80/80 | 1/77 | 1 |
| Moving HUD | 160.65 → 8.28 | 2.5 | 160/160 | 0/150 | 2.5 |

Nearby aligned lines form blocks. Match by position and compare foreground
pixel counts per column with the last read. An ID counts as kept when the
same block appears in adjacent frames with exactly its expected lines and
the same ID. Missing or split groups count as failures. Count rereads
against unchanged source blocks. Scrolling retained 154/160 moving IDs and
missed one of eight changes. Exact text ignores whitespace differences.

`blocks` estimates [one shared translation worker](../../src-tauri/src/pipeline_translation/session.rs)
with one request per changed, nonempty reading per ID. Multiply block count
by [warm English-to-Chinese latency](../../docs/evidence/2026-12-18-nuc-core.md#repeated-translation)
(build C, p50/p95 GPU 59.2/73.3 ms, CPU 203.9/257.7 ms). At the GPU median, 12–40
blocks take 0.71–2.37 s after OCR. These fixed-cost estimates exclude startup,
contention and retries. The executable runs no translation model.
