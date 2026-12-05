"""Replay authored subtitles through Sub 2's actual API 1 client against a prebuilt Core."""

import argparse
import asyncio
import hashlib
import json
import sys
import time
from pathlib import Path


def prompt(case):
    _, target, source, *history = case
    if history:
        return (
            f"{history[0]}\nBased on the information above, translate the text below into "
            f"{target}. Do not translate the context or add explanations:\n{source}"
        )
    return f"Translate the following segment into {target}, without additional explanation.\n\n{source}"


async def check_semantic():
    from meocosub2 import engine
    from meocosub2.semantic import SemanticIndex

    manifest = engine.load_manifest()
    runtime = manifest.runtime_for_host()
    paths = engine.own_paths(manifest, runtime)
    if not paths.embedding_is_complete(manifest, runtime):
        raise RuntimeError(
            "Provide a verified BGE installation under an isolated LOCALAPPDATA"
        )
    endpoint = await engine.ensure_embedding_ready()
    index = SemanticIndex(endpoint)
    lines = ["请把窗户关上。", "下一班火车三点开。", "钥匙在桌子下面。"]
    await index.build(lines)
    hit = await index.best("车站的下一趟火车是三点。")
    if not hit or hit.index != 1:
        raise RuntimeError(f"Unexpected BGE subtitle match {hit}")
    return {"matchedIndex": hit.index, "score": hit.score}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sub2-source", type=Path, required=True)
    parser.add_argument("--core", type=Path, required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--storage-root", type=Path, required=True)
    parser.add_argument("--client", choices=["sub1", "sub2"], required=True)
    parser.add_argument("--expect", choices=["npu", "gpu", "cpu"], required=True)
    parser.add_argument(
        "--bge",
        action="store_true",
        help="Check the private Sub 2 matching engine while HY-MT is ready",
    )
    parser.add_argument("--repeats", type=int, default=4)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.repeats < 1:
        parser.error("--repeats must be positive")
    sys.path.insert(0, str(args.sub2_source.resolve() / "src"))
    from meocosub2.core_client import CoreClient

    core = CoreClient(
        args.core.resolve(),
        client=args.client,
        profile="development",
        storage_root=args.storage_root.resolve(),
        expected_version=args.version,
    )
    cases = json.loads(
        Path(__file__).with_name("cases.json").read_text(encoding="utf-8")
    )
    samples = []
    with args.core.open("rb") as binary:
        digest = hashlib.file_digest(binary, "sha256").hexdigest()
    try:
        start = time.perf_counter()
        status = core.request_sync("ready", {}, timeout_s=115)
        ready_ms = round(1000 * (time.perf_counter() - start))
        if status["acceleration"] != args.expect:
            raise RuntimeError(f"Expected {args.expect}, got {status['acceleration']}")
        for rep in range(args.repeats):
            for case in cases:
                request = {
                    "model": status["model"],
                    "messages": [{"role": "user", "content": prompt(case)}],
                    "temperature": 0.0,
                    "seed": 0,
                    "top_k": 20,
                    "top_p": 0.6,
                    "repeat_penalty": 1.05,
                    "max_tokens": 48,
                    "stream": False,
                }
                start = time.perf_counter()
                result = core.request_sync(
                    "complete", {"request": request, "timeoutMs": 15000}, timeout_s=17
                )
                elapsed = round(1000 * (time.perf_counter() - start), 2)
                choice = result["choices"][0]
                samples.append(
                    {
                        "case": case[0],
                        "repetition": rep,
                        "ms": elapsed,
                        "output": choice["message"]["content"],
                        "finish": choice["finish_reason"],
                    }
                )
        semantic = asyncio.run(check_semantic()) if args.bge else None
    finally:
        if args.bge:
            from meocosub2.engine import runtime

            runtime.shutdown()
        core.close_sync()
    args.output.write_text(
        json.dumps(
            {
                "client": args.client,
                "backend": args.expect,
                "coreSha256": digest,
                "readyMs": ready_ms,
                "semantic": semantic,
                "samples": samples,
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
