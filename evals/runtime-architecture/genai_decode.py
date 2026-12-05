"""Replay GGUF prompt IDs through ORT GenAI's native CPU generator on the same ONNX graph."""

import argparse
import json
import shutil
import tempfile
import time
from pathlib import Path

import onnxruntime_genai as og
import psutil
from tokenizers import Tokenizer


def configuration(graph):
    meta = json.loads((graph.parent / "config.json").read_text())
    decoder = {
        "filename": graph.name,
        "head_size": meta["head_dim"],
        "hidden_size": meta["hidden_size"],
        "num_attention_heads": meta["num_attention_heads"],
        "num_hidden_layers": meta["num_hidden_layers"],
        "num_key_value_heads": meta["num_key_value_heads"],
        "session_options": {"intra_op_num_threads": 8, "inter_op_num_threads": 1},
        "inputs": {
            "input_ids": "input_ids",
            "attention_mask": "attention_mask",
            "position_ids": "position_ids",
            "past_key_names": "past_key_values.%d.key",
            "past_value_names": "past_key_values.%d.value",
        },
        "outputs": {
            "logits": "logits",
            "present_key_names": "present.%d.key",
            "present_value_names": "present.%d.value",
        },
    }
    model = {
        key: meta[key]
        for key in ("vocab_size", "bos_token_id", "eos_token_id", "pad_token_id")
    }
    return {
        "model": dict(model, type="decoder", context_length=2048, decoder=decoder),
        "search": {
            "do_sample": False,
            "num_beams": 1,
            "past_present_share_buffer": False,
            "max_length": 2048,
        },
    }


def run(args):
    tokens = json.loads(args.tokens.read_text())
    tokenizer = Tokenizer.from_file(str(args.model.parent / "tokenizer.json"))
    settings = configuration(args.model)
    report = {"provider": "genai-cpu", "genai": og.__version__, "rows": []}
    with tempfile.TemporaryDirectory(dir=args.output.resolve().parent) as directory:
        # GenAI resolves decoder and tensor paths below its private configuration root.
        for asset in (args.model, args.model.with_suffix(".onnx_data")):
            shutil.copyfile(asset, Path(directory) / asset.name)
        (Path(directory) / "genai_config.json").write_text(
            json.dumps(settings), encoding="utf-8"
        )
        start = time.perf_counter()
        model = og.Model(directory)
        report["session_load_ms"] = 1000 * (time.perf_counter() - start)
        process = psutil.Process()
        for i, case in enumerate([next(iter(tokens)), *list(tokens) * args.rounds]):
            start = time.perf_counter()
            params = og.GeneratorParams(model)
            params.set_search_options(max_length=len(tokens[case]) + 48)
            generator = og.Generator(model, params)
            generator.append_tokens(tokens[case])
            generated = []
            first = None
            while not generator.is_done():
                generator.generate_next_token()
                token = int(generator.get_next_tokens()[0])
                if token == settings["model"]["eos_token_id"]:
                    break
                if first is None:
                    first = 1000 * (time.perf_counter() - start)
                generated.append(token)
            elapsed = 1000 * (time.perf_counter() - start)
            del generator
            if not generated:
                raise RuntimeError("Empty generation")
            mem = process.memory_info()
            cpu = process.cpu_times()
            report["rows"].append(
                {
                    "case": case,
                    "warmup": i == 0,
                    "first_ms": first,
                    "total_ms": elapsed,
                    "private_mib": mem.private / 2**20,
                    "working_set_mib": mem.rss / 2**20,
                    "cpu_seconds": cpu.user + cpu.system,
                    "output_ids": generated,
                    "text": tokenizer.decode(generated),
                }
            )
        del model
    args.output.write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(__doc__)
    for flag in ("model", "tokens", "output"):
        parser.add_argument("--" + flag, required=True, type=Path)
    parser.add_argument("--rounds", type=int, default=2)
    run(parser.parse_args())
