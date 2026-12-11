"""Score the single-line fixtures against Core's returned text."""
import argparse
import ctypes
import json
import math
import re
import statistics
import unicodedata
from collections import defaultdict
from pathlib import Path


def distance(reference, reading):
    row = list(range(len(reading) + 1))
    for i, left in enumerate(reference, 1):
        nxt = [i]
        for j, right in enumerate(reading, 1):
            nxt.append(min(row[j] + 1, nxt[-1] + 1, row[j - 1] + (left != right)))
        row = nxt
    return row[-1]


def paddle_reverse(text):
    # PaddleOCR's pred_reverse keeps ASCII number and letter runs in order.
    runs = re.findall(r"[a-zA-Z0-9 :*./%+\-]+|[^a-zA-Z0-9 :*./%+\-]", text)
    return "".join(reversed(runs))


def unicode_bidi(text):
    """Reorder one CTC string with Windows ICU, preserving Unicode number runs."""
    if not text:
        return ""
    icu = ctypes.CDLL("icu.dll", winmode=0x800)  # LOAD_LIBRARY_SEARCH_SYSTEM32
    ptr, wide = ctypes.c_void_p, ctypes.c_wchar_p
    error_ptr = ctypes.POINTER(ctypes.c_int32)
    icu.ubidi_open.restype = ptr
    icu.ubidi_close.argtypes = [ptr]
    icu.ubidi_setPara.argtypes = [ptr, wide, ctypes.c_int32, ctypes.c_uint8, ptr, error_ptr]
    icu.ubidi_writeReordered.argtypes = [ptr, wide, ctypes.c_int32, ctypes.c_uint16, error_ptr]
    size = len(text.encode("utf-16-le")) // 2
    src = ctypes.create_unicode_buffer(text)
    dest = ctypes.create_unicode_buffer(size + 1)
    status = ctypes.c_int32()
    bidi = icu.ubidi_open()
    if not bidi:
        raise MemoryError("ICU paragraph allocation failed")
    try:
        # 0xfe uses the first strong character to select the base direction.
        icu.ubidi_setPara(bidi, src, size, 0xfe, None, ctypes.byref(status))
        # UBIDI_DO_MIRRORING also handles paired punctuation.
        length = icu.ubidi_writeReordered(bidi, dest, size + 1, 2, ctypes.byref(status))
        if status.value > 0:
            raise ValueError(f"ICU bidi error {status.value}")
        return dest[:length]
    finally:
        icu.ubidi_close(bidi)


def rate(pairs):
    refs = [unicodedata.normalize("NFC", ref) for ref, _ in pairs]
    reads = [unicodedata.normalize("NFC", read) for _, read in pairs]
    edits = sum(distance(a, b) for a, b in zip(refs, reads))
    exact = sum(a == b for a, b in zip(refs, reads))
    return f"{100 * edits / sum(map(len, refs)):.1f}% / {100 * exact / len(refs):.0f}%"


def latency(values):
    values = sorted(values)
    return f"{statistics.median(values):.1f}/{values[math.ceil(.95 * len(values)) - 1]:.1f}"


def overlap(ink, box):
    left, top, right, bottom = ink
    x0, y0, x1, y1 = box
    shared = max(0, min(right, x1) - max(left, x0)) * max(0, min(bottom, y1) - max(top, y0))
    area = (right - left) * (bottom - top)
    return shared / area, shared / (area + (x1 - x0) * (y1 - y0) - shared)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scratch", type=Path)
    parser.add_argument("threads", choices=(2, 4), type=int)
    args = parser.parse_args()
    frames = json.loads((args.scratch / "frames.json").read_text(encoding="utf-8"))
    records = [json.loads(line) for line in (args.scratch / f"results-{args.threads}.jsonl")
               .read_text(encoding="utf-8").splitlines()]
    tags = {tag.split("-")[0] for tag in records[0]["languages"]}
    frames_by_lang = defaultdict(list)
    for frame in frames:
        frames_by_lang[frame["lang"]].append(frame)
    readings = {(r["id"], r["model"]): r for r in records if "id" in r}
    probes = {r["lang"]: r for r in records if "probe_error" in r}
    for lang, group in frames_by_lang.items():
        probe = probes[lang]
        pack = probe["model"]
        models = ["embedded", pack, "windows"]
        cells = []
        for model in models:
            if model == pack and probe["probe_error"]:
                cells.append("probe failed")
                continue
            if model == "windows" and (lang not in tags or args.threads != 2):
                cells.append("—")
                continue
            rows = [readings[f["id"], model] for f in group]
            pairs = [(f["truth"], row["text"]) for f, row in zip(group, rows)]
            cells.append(f"{rate(pairs)} · {latency([r['ms'] for r in rows])}")
        print("|", " | ".join([lang, *cells]), "|")

    print("\n| Language | ≥90% ink in one box | IoU ≥0.5 | Multiple boxes | Empty | v6 crop ms | v5 crop ms |")
    for lang, group in frames_by_lang.items():
        rows = [readings[f["id"], "embedded"] for f in group]
        matches = [[overlap(f["ink"], b) for b in r["boxes"]] for f, r in zip(group, rows)]
        cover = sum(any(c >= .9 for c, _ in frame) for frame in matches)
        iou = sum(any(i >= .5 for _, i in frame) for frame in matches)
        split = sum(len(r["boxes"]) > 1 for r in rows)
        empty = sum(not r["boxes"] for r in rows)
        probe = probes[lang]
        crop = "—" if probe["probe_error"] else latency(
            [readings[f["id"], probe["model"]]["rec_ms"] for f in group])
        print(f"| {lang} | {cover} | {iou} | {split} | {empty} | "
              f"{latency([r['rec_ms'] for r in rows])} | {crop} |")

    for lang in ("ar", "fa", "ur"):
        probe = probes[lang]
        if probe["probe_error"]:
            continue
        group = frames_by_lang[lang]
        for name, reorder in [("Paddle reverse", paddle_reverse), ("Unicode bidi", unicode_bidi)]:
            pairs = []
            for f in group:
                raw = readings[f["id"], probe["model"]]["text"]
                logical = "\n".join(reorder(line) for line in raw.split("\n"))
                pairs.append((f["truth"], logical))
            print(f"{lang} with {name} per emitted line: {rate(pairs)}")


if __name__ == "__main__":
    main()
