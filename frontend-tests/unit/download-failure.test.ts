import { expect, it } from "vitest";
import { describeError, downloadFailure } from "../../src/ui/error-copy";

it.each([
  ["Model", "translation model"],
  ["Runtime", "translation engine"],
  ["Acceleration", "optional acceleration files"],
  ["Recognition pack", "reader"],
])("identifies a failed %s transfer without echoing request details", (kind, name) => {
  const error =
    "CORE_ENGINE_DOWNLOAD_REQUEST: ENGINE_DOWNLOAD_REQUEST: " +
    kind +
    " from www.modelscope.cn: /file?private";
  const { text } = describeError(error);
  expect(text).toContain(name + " from www.modelscope.cn");
  expect(text).not.toContain("private");
});

it("keeps old and unrelated failures on the existing support path", () => {
  expect(downloadFailure("ENGINE_DOWNLOAD_REQUEST: Model: timeout")).toBeUndefined();
  expect(downloadFailure("ENGINE_DOWNLOAD_WRITE: Model: disk full")).toBeUndefined();
});

it("names every configured source once and hides the redirect host", () => {
  expect(
    downloadFailure(
      "ENGINE_DOWNLOAD_REQUEST: Recognition pack from www.modelscope.cn: timeout; ENGINE_DOWNLOAD_HTTP: Recognition pack from huggingface.co (redirected to cas-bridge.xethub.hf.co): 403 Forbidden",
    ),
  ).toBe(
    "Couldn’t download the reader from www.modelscope.cn and huggingface.co. Check your connection and try again.",
  );
});

it.each([
  ["ENGINE_MODEL_INTEGRITY_MISMATCH", "Model", "the translation model"],
  ["OCR_PACK_DAMAGED", "Recognition pack", "the reader"],
])("names a source that failed with %s", (code, kind, item) => {
  expect(
    downloadFailure(
      `ENGINE_DOWNLOAD_REQUEST: ${kind} from huggingface.co: timeout; ${code}: ${kind} from www.modelscope.cn: private cause`,
    ),
  ).toBe(
    `Couldn’t download ${item} from huggingface.co and www.modelscope.cn. Check your connection and try again.`,
  );
});

it("reads only the exact names that Core writes", () => {
  expect(downloadFailure("ENGINE_DOWNLOAD_REQUEST: model from huggingface.co: x")).toBeUndefined();
});
