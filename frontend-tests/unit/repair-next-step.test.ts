import { beforeEach, describe, expect, it } from "vitest";
import { setUiLanguage } from "../../src/i18n/index";
import { repairStep } from "../../src/ui/repair-next-step";

const closed =
  "ENGINE_START_FAILED: the translation engine closed before it was ready (exit code: 0xc0000005)";
const failed = (...details: string[]) => details.map((detail) => ({ detail }));
const restart = "请重启电脑后再次检查。如仍未修复，请报告问题。";

describe("what to do after a repair that failed", () => {
  beforeEach(() => setUiLanguage("zh-CN"));

  it.each([
    [
      "another copy holds the engine",
      ["CORE_ASSETS_BUSY: another Core process is using the installation"],
      "另一个妙影应用正在使用翻译引擎。请关闭该应用或重启电脑后重试。",
      "check",
    ],
    [
      "the app’s own file is gone",
      ["CORE_NOT_REGISTERED", "CORE_NOT_REGISTERED"],
      "妙影的文件缺失或已被修改，请重新安装应用。",
      "never",
    ],
    [
      "the app’s own file is gone, found at the start of Core",
      ["CORE_EXECUTABLE_MISSING: meowcal-core.exe"],
      "妙影的文件缺失或已被修改，请重新安装应用。",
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
      "无法从 modelscope.cn 下载，请检查网络后重试。",
      "download",
    ],
    [
      "the chosen reader cannot read the language",
      ["readerUnavailable"],
      "所选识别器不支持此语言。请在“设置 > 引擎”中将运行方案设为“自动”。",
      "check",
    ],
    [
      "the reader is not installed",
      ["packMissing"],
      "此语言需要识别器。请在“设置 > 引擎 > 识别语言”中安装。",
      "check",
    ],
    [
      "another app holds a reader pack",
      ["CORE_OCR_PACK_IN_USE: in use"],
      "另一个妙影应用正在使用翻译引擎。请关闭该应用或重启电脑后重试。",
      "check",
    ],
    [
      "the network wants a sign-in",
      ["ENGINE_DOWNLOAD_PAGE: Model from huggingface.co: a web page"],
      "这个网络可能要先登录。用浏览器打开任意网页登录，再点“重试”。",
      "download",
    ],
    [
      "an antivirus removed Core while the app was open",
      ["CORE_START_FAILED: The system cannot find the file specified. (os error 2)"],
      "妙影的文件缺失或已被修改，请重新安装应用。",
      "never",
    ],
  ])("%s", (_name, details, text, retry) => {
    expect(repairStep(failed(...details))).toMatchObject({ text, retry });
  });

  it("follows the part that translation needs first, unless the app’s own files are gone", () => {
    const acceleration = "ENGINE_DOWNLOAD_REQUEST: Acceleration from github.com: connection failed";
    expect(repairStep(failed(closed, acceleration))).toMatchObject({
      code: "ENGINE_START_FAILED",
      text: restart,
    });
    expect(repairStep(failed(closed, "CORE_NOT_REGISTERED")).retry).toBe("never");
  });

  it("does not send the user to a restart for an optional part", () => {
    const detail = "The installed accelerator is damaged and unavailable on the current profile.";
    expect(repairStep([{ detail, optional: true }]).text).toBe(
      "翻译可正常使用，硬件加速可稍后修复。",
    );
  });

  it("points to a download that is offered or that ran out of time", () => {
    expect(repairStep(failed("packCorrupt"), { needsDownload: true }).text).toBe(
      "部分文件需要重新下载，请点“下载所需文件”。",
    );
    const slow = failed("CORE_REQUEST_TIMEOUT: checkRepair");
    expect(repairStep(slow, { downloading: true })).toMatchObject({
      text: "下载失败，请检查网络连接后重试。",
      retry: "download",
    });
    expect(repairStep(slow).text).toBe(restart);
  });

  it("reports the code of the failure and nothing else from its text", () => {
    expect(repairStep(failed(closed)).code).toBe("ENGINE_START_FAILED");
    expect(repairStep(failed("C:\\Users\\someone\\file")).code).toBe("APP_ERROR");
  });
});
