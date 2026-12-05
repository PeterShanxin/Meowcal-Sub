"""Run the community fused ONNX Q4 export with the GGUF baseline's prompt token IDs."""

import argparse
import json
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
import psutil
from tokenizers import Tokenizer


def options(provider):
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 8
    opts.inter_op_num_threads = 1
    if provider == "htp":
        import onnxruntime_qnn as qnn

        ort.register_execution_provider_library(
            "QNNExecutionProvider", qnn.get_library_path()
        )
        devices = [
            ep
            for ep in ort.get_ep_devices()
            if ep.ep_name == "QNNExecutionProvider"
            and ep.device.type == ort.OrtHardwareDeviceType.NPU
        ]
        if not devices:
            raise RuntimeError("No QNN NPU device")
        opts.add_session_config_entry("session.disable_cpu_ep_fallback", "1")
        opts.add_provider_for_devices(
            devices,
            {
                "backend_path": qnn.get_qnn_htp_path(),
                "offload_graph_io_quantization": "0",
            },
        )
    return opts


def run(args):
    config = json.loads((args.model.parent / "config.json").read_text())
    tokenizer = Tokenizer.from_file(str(args.model.parent / "tokenizer.json"))
    tokens = json.loads(args.tokens.read_text())
    opts = options(args.provider)
    start = time.perf_counter()
    session = ort.InferenceSession(
        str(args.model),
        sess_options=opts,
        **({"providers": ["CPUExecutionProvider"]} if args.provider == "cpu" else {}),
    )
    report = {
        "provider": args.provider,
        "ort": ort.__version__,
        "session_load_ms": (time.perf_counter() - start) * 1000,
        "providers": session.get_providers(),
        "rows": [],
    }
    inputs = [
        x.name for x in session.get_inputs() if x.name.startswith("past_key_values.")
    ]
    process = psutil.Process()
    for index, name in enumerate([next(iter(tokens)), *list(tokens) * args.rounds]):
        start = time.perf_counter()
        seq = tokens[name]
        past = {
            key: np.empty(
                (1, config["num_key_value_heads"], 0, config["head_dim"]), np.float32
            )
            for key in inputs
        }
        pos = 0
        out = []
        first = None
        for _ in range(48):
            next_pos = pos + len(seq)
            feed = dict(
                past,
                input_ids=np.array([seq], np.int64),
                attention_mask=np.ones((1, next_pos), np.int64),
                position_ids=np.arange(pos, next_pos, dtype=np.int64)[None, :],
            )
            results = session.run(None, feed)
            token = int(np.argmax(results[0][0, -1, :]))
            if token == config["eos_token_id"]:
                break
            if first is None:
                first = (time.perf_counter() - start) * 1000
            out.append(token)
            seq = [token]
            pos = next_pos
            past = {
                node.name.replace("present.", "past_key_values.", 1): tensor
                for node, tensor in zip(
                    session.get_outputs()[1:], results[1:], strict=True
                )
            }
        elapsed = (time.perf_counter() - start) * 1000
        if not out:
            raise RuntimeError("Empty translation")
        mem = process.memory_info()
        cpu = process.cpu_times()
        report["rows"].append(
            {
                "case": name,
                "warmup": index == 0,
                "first_ms": first,
                "total_ms": elapsed,
                "private_mib": mem.private / 2**20,
                "working_set_mib": mem.rss / 2**20,
                "cpu_seconds": cpu.user + cpu.system,
                "output_ids": out,
                "text": tokenizer.decode(out),
                "hit_cap": len(out) == 48,
            }
        )
    args.output.write_text(
        json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(__doc__)
    parser.add_argument("provider", choices=("cpu", "htp"))
    parser.add_argument("--model", required=True, type=Path)
    parser.add_argument("--tokens", required=True, type=Path)
    parser.add_argument("--rounds", type=int, default=2)
    parser.add_argument("--output", required=True, type=Path)
    run(parser.parse_args())
