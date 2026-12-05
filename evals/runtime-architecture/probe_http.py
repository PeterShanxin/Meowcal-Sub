"""Probe a temporarily registered GenieX model on a private loopback port."""

import argparse
import http.client
import json
import os
import socket
import subprocess
import time
from pathlib import Path


def query(port, path, body=None):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=75)
    try:
        payload = json.dumps(body).encode() if body is not None else None
        connection.request(
            "POST" if payload else "GET",
            path,
            payload,
            {"Content-Type": "application/json"},
        )
        response = connection.getresponse()
        return response.status, response.read(16384).decode()
    finally:
        connection.close()


def interrupt_stream(port, body, child=None):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=45)
    try:
        connection.request(
            "POST",
            "/v1/chat/completions",
            json.dumps(dict(body, stream=True)),
            {"Content-Type": "application/json"},
        )
        with connection.getresponse() as response:
            if response.status != 200:
                raise RuntimeError(f"Streaming request failed: {response.status}")
            for line in response:
                if not line.startswith(b"data:"):
                    continue
                event = line[5:].strip()
                if event == b"[DONE]":
                    break
                choices = json.loads(event).get("choices", [])
                if choices and choices[0].get("delta", {}).get("content"):
                    if child is not None:
                        child.kill()
                        child.wait(timeout=10)
                    return
            raise RuntimeError(
                f"No token received before interruption ({response.getheader('Content-Type')})"
            )
    finally:
        connection.close()


def run(args, interrupt=False):
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    lib = args.sdk.resolve() / "lib"
    env = dict(
        os.environ,
        USERPROFILE=str(args.profile),
        LOCALAPPDATA=str(args.profile / "local"),
        APPDATA=str(args.profile / "roaming"),
        GENIEX_PLUGIN_PATH=str(lib),
        ADSP_LIBRARY_PATH=str(lib / "llama_cpp"),
        PATH=os.pathsep.join([str(lib), str(lib / "llama_cpp"), os.environ["PATH"]]),
    )
    command = [
        args.cli,
        "serve",
        "--host",
        f"127.0.0.1:{port}",
        "--origins",
        "http://127.0.0.1",
        "--model",
        args.name,
        "--compute",
        "npu",
        "--nctx",
        "2048",
    ]
    with (
        args.log.open("wb") as log,
        subprocess.Popen(
            command,
            cwd=args.profile,
            env=env,
            stdout=log,
            stderr=log,
            creationflags=subprocess.CREATE_NO_WINDOW,
        ) as child,
    ):
        try:
            deadline = time.monotonic() + 30
            while True:
                if child.poll() is not None or time.monotonic() > deadline:
                    raise RuntimeError("GenieX service did not become ready")
                try:
                    if query(port, "/health")[0] == 200:
                        break
                except OSError:
                    pass
                time.sleep(0.1)
            case = json.loads(
                Path(__file__).with_name("cases.json").read_text(encoding="utf-8")
            )[0]
            source = case[2].removesuffix(
                "。"
            )  # Match completion::sample in release Core.
            message = f"Translate the following segment into {case[1]}, without additional explanation.\n\n{source}"
            body = {
                "model": args.name,
                "messages": [{"role": "user", "content": message}],
                "stream": False,
                "max_tokens": 120,
                "temperature": 0,
                "seed": 0,
                "top_k": 20,
                "top_p": 0.6,
                "repeat_penalty": 1.05,
            }
            if interrupt:
                interrupt_stream(port, body)
            status, response = query(port, "/v1/chat/completions", body)
            if status != 200:
                raise RuntimeError(f"HTTP {status}: {response[:400]}")
            choice = json.loads(response)["choices"][0]
            content = choice["message"]["content"]
            if choice.get("finish_reason") != "stop":
                raise RuntimeError(
                    "Expected the stop finish reason for the qualification cue"
                )
            if not content.strip():
                raise RuntimeError("Empty translation")
            print(
                json.dumps(
                    {
                        "health": 200,
                        "chat": status,
                        "after_disconnect": interrupt,
                        "text": content,
                    }
                )
            )
            if interrupt:
                interrupt_stream(port, body, child)
        finally:
            child.terminate()
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(__doc__)
    for flag in ("cli", "sdk", "profile", "log"):
        parser.add_argument("--" + flag, required=True, type=Path)
    parser.add_argument("--name", required=True)
    parser.add_argument("--check-recovery", action="store_true")
    args = parser.parse_args()
    if args.check_recovery:
        run(args, interrupt=True)
        args.log = args.log.with_suffix(".restart.log")
    run(args)
