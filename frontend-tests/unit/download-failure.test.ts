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
