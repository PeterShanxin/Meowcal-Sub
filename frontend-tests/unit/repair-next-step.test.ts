import { beforeEach, describe, expect, it } from "vitest";
import { setUiLanguage } from "../../src/i18n/index";
import { repairStep } from "../../src/ui/repair-next-step";

const closed =
  "ENGINE_START_FAILED: the translation engine closed before it was ready (exit code: 0xc0000005)";
const failed = (...details: string[]) => details.map((detail) => ({ detail }));
const missingLibrary = "CORE_STDOUT_EOF: Core exited (exit code: 0xc0000135)";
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
      "所选识别器不支持此语言。请在“设置 > 翻译”中将运行方案设为“自动”。",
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
      "安全软件移除了翻译引擎。请在安全软件中允许，然后重试。",
      "check",
    ],
    [
      "an antivirus took the replacement away",
      ["CORE_PROGRAM_REMOVED: Operation did not complete successfully (os error 225)"],
      "安全软件移除了翻译引擎。请在安全软件中允许，然后重试。",
      "check",
    ],
    [
      "neither source has the replacement",
      [
        "ENGINE_DOWNLOAD_STREAM: Runtime from dl.shanxin.dev: stopped at 0 bytes; ENGINE_DOWNLOAD_HTTP: Runtime from github.com: 503",
      ],
      "无法从 dl.shanxin.dev 和 github.com 下载，请检查网络后重试。",
      "download",
    ],
    [
      "a library beside Core is missing",
      [missingLibrary],
      "妙影的文件缺失或已被修改，请重新安装应用。",
      "never",
    ],
  ])("%s", (_name, details, text, retry) => {
    expect(repairStep(failed(...details))).toMatchObject({ text, retry });
  });

  it("Store missing library opens Windows Settings", () => {
    expect(repairStep(failed(missingLibrary), { store: true }).open).toBe("windowsSettings");
    expect(repairStep(failed(missingLibrary)).open).toBe("download");
  });

  it.each([true, false])("keeps ordinary Core exits retryable (store: %s)", (store) => {
    const step = repairStep(failed("CORE_STDOUT_EOF: Core exited (exit code: 0xc0000005)"), {
      store,
    });
    expect(step.retry).toBe("check");
    expect(step.open).toBeUndefined();
  });

  it("leads to the place that can repair what the app may not change", () => {
    expect(repairStep(failed("CORE_PROGRAM_READ_ONLY: denied (os error 5)"))).toEqual({
      code: "CORE_PROGRAM_READ_ONLY",
      text: "安装目录无法修改。请用 .exe 安装包重新安装，设置和模型会保留。",
      retry: "never",
      open: "download",
    });
    expect(repairStep(failed("CORE_PROGRAM_PACKAGED: missing"))).toEqual({
      code: "CORE_PROGRAM_PACKAGED",
      text: "请在 Windows 设置中修复 Meowcal Sub · 妙影。",
      retry: "never",
      open: "windowsSettings",
    });
    expect(repairStep(failed("CORE_NOT_REGISTERED")).open).toBe("download");
    expect(repairStep(failed(closed)).open).toBeUndefined();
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
