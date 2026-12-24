import { beforeEach, describe, expect, it } from "vitest";
import { setUiLanguage } from "../../src/i18n/index";
import { repairStep } from "../../src/ui/repair-next-step";

const closed =
  "ENGINE_START_FAILED: the translation engine closed before it was ready (exit code: 0xc0000005)";
const restart = "先重启电脑，再检查一次。还是不行，就报告这个问题。";

describe("what to do after a repair that failed", () => {
  beforeEach(() => setUiLanguage("zh-CN"));

  it.each([
    [
      "another copy holds the engine",
      ["CORE_ASSETS_BUSY: another Core process is using the installation"],
      "另一个妙影应用正在使用翻译引擎。关掉它或重启电脑，再点“重试”。",
      "check",
    ],
    [
      "the app’s own file is gone",
      ["CORE_NOT_REGISTERED", "CORE_NOT_REGISTERED"],
      "妙影的文件缺失或被改动过。请重新安装应用。",
      "never",
    ],
    [
      "the app’s own file is gone, found at the start of Core",
      ["CORE_EXECUTABLE_MISSING: meowcal-core.exe"],
      "妙影的文件缺失或被改动过。请重新安装应用。",
      "never",
    ],
    ["the engine does not start", [closed], restart, "check"],
    ["the cause is unknown", ["Something odd happened"], restart, "check"],
    ["nothing is known at all", [], restart, "check"],
    [
      "the drive is full",
      ["ENGINE_DISK_SPACE: The installation drive is full"],
      "安装盘已经满了。清理出一些空间后，再点“重试”。",
      "check",
    ],
    [
      "both sources fail",
      ["ENGINE_DOWNLOAD_REQUEST: Model from www.modelscope.cn: connection failed"],
      "无法从 www.modelscope.cn 下载翻译模型。请检查网络连接后重试。",
      "download",
    ],
    [
      "the chosen reader cannot read the language",
      ["readerUnavailable"],
      "所选识别器读不了这个语言。请到“设置 > 引擎”，把运行方案改成“自动”。",
      "check",
    ],
  ])("%s", (_name, details, text, retry) => {
    expect(repairStep(details)).toMatchObject({ text, retry });
  });

  it("prefers the failure whose cause is known", () => {
    const busy = "CORE_ASSETS_BUSY: another Core process is using the installation";
    expect(repairStep([closed, busy]).code).toBe("CORE_ASSETS_BUSY");
    expect(repairStep([busy, "CORE_NOT_REGISTERED"]).retry).toBe("never");
  });

  it("reports the code of the failure and nothing else from its text", () => {
    expect(repairStep([closed]).code).toBe("ENGINE_START_FAILED");
    expect(repairStep(["C:\\Users\\someone\\file"]).code).toBe("APP_ERROR");
  });
});
