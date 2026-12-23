import { beforeEach, describe, expect, it } from "vitest";
import { setUiLanguage } from "../../src/i18n/index";
import { setupFailureCode, setupFailureText } from "../../src/ui/setup-failure";

/** What the setup error box shows for a backend error. */
function shown(error: string, stage = "") {
  const code = setupFailureCode(error, stage);
  return { code, text: setupFailureText(code, error, stage) };
}

// Every sentence is checked whole, so a private detail cannot slip in.
const cases: ReadonlyArray<[name: string, error: string, code: string, en: string, zh: string]> = [
  [
    "network, one source",
    "CORE_ENGINE_DOWNLOAD_REQUEST: ENGINE_DOWNLOAD_REQUEST: Model from www.modelscope.cn: error sending request",
    "ENGINE_DOWNLOAD_REQUEST",
    "Couldn’t download the translation model from www.modelscope.cn. Check your connection and try again.",
    "无法从 www.modelscope.cn 下载翻译模型。请检查网络连接后重试。",
  ],
  [
    "network, both sources with different causes",
    "CORE_ENGINE_DOWNLOAD_REQUEST: ENGINE_DOWNLOAD_REQUEST: Model from www.modelscope.cn: error sending request; ENGINE_DOWNLOAD_HTTP: Model from huggingface.co: 403 Forbidden",
    "ENGINE_DOWNLOAD_REQUEST",
    "Couldn’t download the translation model from www.modelscope.cn and huggingface.co. Check your connection and try again.",
    "无法从 www.modelscope.cn 和 huggingface.co 下载翻译模型。请检查网络连接后重试。",
  ],
  [
    "network, one source tried twice",
    "ENGINE_DOWNLOAD_STREAM: Model from huggingface.co: reset; ENGINE_DOWNLOAD_REQUEST: Model from huggingface.co: timed out",
    "ENGINE_DOWNLOAD_STREAM",
    "Couldn’t download the translation model from huggingface.co. Check your connection and try again.",
    "无法从 huggingface.co 下载翻译模型。请检查网络连接后重试。",
  ],
  [
    "network, redirected source",
    "ENGINE_DOWNLOAD_STREAM: Model from huggingface.co (redirected to cas-bridge.xethub.hf.co): connection reset",
    "ENGINE_DOWNLOAD_STREAM",
    "Couldn’t download the translation model from huggingface.co. Check your connection and try again.",
    "无法从 huggingface.co 下载翻译模型。请检查网络连接后重试。",
  ],
  [
    "network, no source reported",
    "ENGINE_DOWNLOAD_STREAM",
    "ENGINE_DOWNLOAD_STREAM",
    "Download failed. Check your connection.",
    "下载失败，请检查网络连接。",
  ],
  [
    "sign-in page",
    "CORE_ENGINE_DOWNLOAD_PAGE: ENGINE_DOWNLOAD_PAGE: Model from huggingface.co: received text/html",
    "ENGINE_DOWNLOAD_PAGE",
    "Couldn’t download the translation model from huggingface.co. This network may need you to sign in. Open any website in your browser, sign in, then try again.",
    "无法从 huggingface.co 下载翻译模型。这个网络可能要先登录：用浏览器随便打开一个网页，登录后再点“重试”。",
  ],
  [
    "sign-in page on the earlier source only",
    "ENGINE_DOWNLOAD_REQUEST: Model from www.modelscope.cn: timed out; ENGINE_DOWNLOAD_PAGE: Model from huggingface.co: received text/html",
    "ENGINE_DOWNLOAD_PAGE",
    "Couldn’t download the translation model from www.modelscope.cn and huggingface.co. This network may need you to sign in. Open any website in your browser, sign in, then try again.",
    "无法从 www.modelscope.cn 和 huggingface.co 下载翻译模型。这个网络可能要先登录：用浏览器随便打开一个网页，登录后再点“重试”。",
  ],
  [
    "HTTP refusal",
    "CORE_ENGINE_DOWNLOAD_HTTP: ENGINE_DOWNLOAD_HTTP: Runtime from github.com: 404 Not Found",
    "ENGINE_DOWNLOAD_HTTP",
    "github.com couldn’t provide the translation engine (HTTP 404). Try again later, or switch to another network.",
    "github.com 没能提供翻译引擎（HTTP 404）。请过一会儿再点“重试”，或者换个网络。",
  ],
  [
    "HTTP refusal by both sources",
    "ENGINE_DOWNLOAD_HTTP: Model from www.modelscope.cn: 503 Service Unavailable; ENGINE_DOWNLOAD_HTTP: Model from huggingface.co (redirected to cas-bridge.xethub.hf.co): 403 Forbidden",
    "ENGINE_DOWNLOAD_HTTP",
    "www.modelscope.cn and huggingface.co couldn’t provide the translation model (HTTP 503, 403). Try again later, or switch to another network.",
    "www.modelscope.cn 和 huggingface.co 没能提供翻译模型（HTTP 503, 403）。请过一会儿再点“重试”，或者换个网络。",
  ],
  [
    "disk space before the install",
    "CORE_ENGINE_DISK_SPACE: ENGINE_DISK_SPACE: at least 3.0 GB free is required",
    "ENGINE_DISK_SPACE",
    "Setup needs at least 3 GB of free disk space. Free up some space, then try again.",
    "安装至少需要 3 GB 可用磁盘空间。清理出足够的空间后，再点“重试”。",
  ],
  [
    "disk full during the download",
    "CORE_ENGINE_DISK_SPACE: ENGINE_DISK_SPACE: the drive is full; ENGINE_DOWNLOAD_HTTP: Model from huggingface.co: 403 Forbidden",
    "ENGINE_DISK_SPACE",
    "The installation drive is full. Free up some space, then try again.",
    "安装盘已经满了。清理出一些空间后，再点“重试”。",
  ],
  [
    "disk full reported by the file write",
    "CORE_ENGINE_DOWNLOAD_WRITE: ENGINE_DOWNLOAD_WRITE: Model: There is not enough space on the disk. (os error 112)",
    "ENGINE_DOWNLOAD_WRITE",
    "The installation drive is full. Free up some space, then try again.",
    "安装盘已经满了。清理出一些空间后，再点“重试”。",
  ],
  [
    "folder that cannot be written",
    "CORE_CORE_STORAGE_CREATE: CORE_STORAGE_CREATE: Access is denied. (os error 5)",
    "CORE_STORAGE_CREATE",
    "Setup couldn’t save files on this PC. Check your Windows account’s permissions and whether security software is blocking Meowcal Sub, then try again.",
    "安装文件写不进这台电脑。请检查 Windows 账户权限，看看安全软件有没有拦截妙影，再点“重试”。",
  ],
  [
    "file in use",
    "CORE_ENGINE_FILE_IN_USE: ENGINE_FILE_IN_USE: Model: Access is denied. (os error 5)",
    "ENGINE_FILE_IN_USE",
    "Another program, usually security software, is using a file that Setup needs. Wait a minute, then try again.",
    "有个安装文件被其他程序占用了，多半是安全软件正在扫描。等一分钟再点“重试”。",
  ],
  [
    "damaged model",
    "CORE_ENGINE_MODEL_INTEGRITY_MISMATCH: ENGINE_MODEL_INTEGRITY_MISMATCH: retry Install / Repair",
    "ENGINE_MODEL_INTEGRITY_MISMATCH",
    "The downloaded translation model is damaged. Try again, or switch to another network.",
    "下载的翻译模型已损坏。点“重试”重新下载，或者换个网络。",
  ],
  [
    "damaged engine",
    "CORE_ENGINE_EXTRACT_FAILED: ENGINE_EXTRACT_FAILED: extracting C:\\Users\\小明\\a.zip into C:\\Users\\小明\\b: invalid archive: bad header",
    "ENGINE_EXTRACT_FAILED",
    "The translation engine’s files are damaged. Try again to replace them.",
    "翻译引擎的文件已损坏。点“重试”会重新安装这些文件。",
  ],
  [
    "old Windows",
    "CORE_ENGINE_INCOMPATIBLE: ENGINE_INCOMPATIBLE: Windows build 19045 or newer is required (found 17763)",
    "ENGINE_INCOMPATIBLE",
    "The translation engine needs Windows build 19045 or later. Update Windows, then try again.",
    "翻译引擎需要 Windows 内部版本 19045 或更高版本。请先更新 Windows，再点“重试”。",
  ],
  [
    "too little memory",
    "CORE_ENGINE_INCOMPATIBLE: ENGINE_INCOMPATIBLE: at least 8 GB RAM is required",
    "ENGINE_INCOMPATIBLE",
    "This PC doesn’t have enough memory. Use Meowcal Sub on a PC with at least 8 GB.",
    "这台电脑的内存不够。请在至少有 8 GB 内存的电脑上使用妙影。",
  ],
  [
    "network drive",
    "CORE_ENGINE_INCOMPATIBLE: ENGINE_INCOMPATIBLE: network storage is not supported",
    "ENGINE_INCOMPATIBLE",
    "The translation engine can’t be installed on a network drive. Use a Windows account that keeps its files on this PC.",
    "翻译引擎不能装在网络驱动器上。请换用文件保存在本机的 Windows 账户。",
  ],
  [
    "requirements that could not be checked",
    "CORE_ENGINE_INCOMPATIBLE: ENGINE_INCOMPATIBLE: memory query failed: private",
    "ENGINE_INCOMPATIBLE",
    "Setup couldn’t confirm that this PC can run the translation engine. Copy the details for help.",
    "没能确认这台电脑能否运行翻译引擎。请点“复制详情”寻求帮助。",
  ],
  [
    "another Core",
    "CORE_CORE_ASSETS_BUSY: CORE_ASSETS_BUSY: another Core process is using the installation",
    "CORE_ASSETS_BUSY",
    "Another Meowcal app is using the translation engine’s files. Close it, then try again.",
    "另一个妙影应用正在使用翻译引擎的文件。请先关掉它，再点“重试”。",
  ],
  [
    "engine that exits at once",
    "CORE_ENGINE_START_FAILED: ENGINE_START_FAILED: exit code: 0xc0000135",
    "ENGINE_START_FAILED",
    "The translation engine could not start. Try again. If it still fails, restart this PC or copy the details for help.",
    "翻译引擎未能启动。请点“重试”；还是不行就重启电脑，或者点“复制详情”寻求帮助。",
  ],
  [
    "failed test sentence",
    "CORE_ENGINE_SAMPLE_TRANSLATION_FAILED: ENGINE_SAMPLE_TRANSLATION_FAILED: TRANSPORT_ERROR",
    "ENGINE_SAMPLE_TRANSLATION_FAILED",
    "The first translation test failed. Try again, or copy the details for help.",
    "首句翻译测试失败。请点“重试”，或者点“复制详情”寻求帮助。",
  ],
  [
    "Core exit",
    "CORE_STDOUT_EOF: Core exited (exit code: 1)",
    "CORE_STDOUT_EOF",
    "Setup’s background program stopped. Try again to continue where it left off, or copy the details for help.",
    "安装用的后台程序停止了。点“重试”会从中断处继续；又停了的话，点“复制详情”寻求帮助。",
  ],
  [
    "app files",
    "CORE_EXECUTABLE_MISSING: C:\\Users\\小明\\meowcal-core.exe",
    "CORE_EXECUTABLE_MISSING",
    "Some Meowcal Sub files are missing or changed. Reinstall the app, then open Setup again.",
    "妙影的部分文件缺失或被改动过。请重新安装应用，再打开设置向导。",
  ],
  [
    "known shape, unclassified code",
    "CORE_ENGINE_STATE_PARSE: ENGINE_STATE_PARSE: C:\\Users\\小明\\state.json",
    "ENGINE_STATE_PARSE",
    "Setup couldn’t finish. Try again or copy the details for help.",
    "设置未能完成，请重试或复制详情以寻求帮助。",
  ],
  [
    "error without a code",
    "A path C:\\Users\\小明 could not be opened",
    "ENGINE_SETUP_FAILED",
    "Setup couldn’t finish. Try again or copy the details for help.",
    "设置未能完成，请重试或复制详情以寻求帮助。",
  ],
];

describe("setup failures", () => {
  beforeEach(() => setUiLanguage("en"));

  it.each(cases)("%s: says what happened and what to do next", (_name, error, code, en, zh) => {
    expect(shown(error)).toEqual({ code, text: en });
    setUiLanguage("zh-CN");
    expect(shown(error)).toEqual({ code, text: zh });
  });

  it.each([
    ["ENGINE_START_FAILED", /could not start/],
    ["ENGINE_START_TIMEOUT", /could not start/],
    ["CORE_READY_TIMEOUT", /could not start/],
    ["CORE_ENGINE_ERROR: HY-MT runtime did not become ready within 90 seconds", /could not start/],
    ["CORE_REQUEST_TIMEOUT: install", /stopped/],
    ["CORE_INSTALL_TIMEOUT: Installation exceeded 30 minutes", /stopped/],
    ["CORE_LOCK_OPEN: denied", /save files/],
    ["ENGINE_PARTIAL_OPEN: denied", /save files/],
    ["ENGINE_PREFLIGHT_PATH: denied", /save files/],
    ["ENGINE_CREATE_MODEL_DIR: denied", /save files/],
    ["ENGINE_DOWNLOAD_WRITE: Model: denied", /save files/],
    ["ENGINE_DOWNLOAD_FINALIZE: Model: in use (os error 32)", /using a file/],
    ["ENGINE_EXTRACT_FAILED: could not write a.dll: denied (os error 5)", /save files/],
    ["ENGINE_RUNTIME_EXECUTABLE_INTEGRITY_MISMATCH: retry", /damaged/],
    ["ENGINE_UNSUPPORTED_ARCH: x86", /couldn’t confirm/],
    ["CORE_RELEASE_RESOURCE_MISMATCH: digest", /Reinstall/],
    ["CORE_INSTALL_BUSY: Translation engine is being installed", /another operation/],
    ["OCR_PACK_DAMAGED: digest mismatch", /reader files failed verification/],
    ["PACK_OPERATION_BUSY", /Another reader download/],
  ])("shares one sentence for the same next step: %s", (error, text) => {
    expect(shown(error).text).toMatch(text);
  });

  it("does not call a drive full when its free space could not be read", () => {
    expect(
      shown("ENGINE_DISK_SPACE: The system cannot find the path specified. (0x80070003)"),
    ).toEqual({
      code: "ENGINE_DISK_SPACE",
      text: "Setup couldn’t finish. Try again or copy the details for help.",
    });
  });

  it("names a reader download in Setup", () => {
    expect(
      shown("ENGINE_DOWNLOAD_PAGE: Recognition pack from huggingface.co: received text/html").text,
    ).toContain("the reader from huggingface.co");
  });

  it("falls back to the step that was running for an unclassified error", () => {
    expect(shown("Translation failed: private", "ENGINE_SAMPLE_TRANSLATION_FAILED")).toEqual({
      code: "ENGINE_SAMPLE_TRANSLATION_FAILED",
      text: "The first translation test failed. Try again, or copy the details for help.",
    });
    const notRegistered = shown("CORE_NOT_REGISTERED", "ENGINE_NOT_READY");
    expect(notRegistered.code).toBe("CORE_NOT_REGISTERED");
    expect(notRegistered.text).toContain("could not start");
    expect(shown("CORE_STDOUT_EOF: Core exited", "ENGINE_NOT_READY").text).toContain("stopped");
  });

  it("does not read a code from the middle of an error", () => {
    expect(shown("UNTRUSTED_CODE: CORE_STDOUT_EOF: private").code).toBe("ENGINE_SETUP_FAILED");
    expect(shown("C:/example/ENGINE_DOWNLOAD_STREAM").code).toBe("ENGINE_SETUP_FAILED");
  });
});
