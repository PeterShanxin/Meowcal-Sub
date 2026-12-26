import { beforeEach, describe, expect, it } from "vitest";
import { setUiLanguage } from "../../src/i18n/index";
import {
  appFilesLink,
  loadFailure,
  needsEngineInstall,
  needsProgram,
  needsReinstall,
  setupFailureCode,
  setupFailureText,
} from "../../src/ui/setup-failure";
import { setupFailures } from "../setup-failures";

/** What the setup error box shows for a backend error. */
function shown(error: string, stage = "") {
  const code = setupFailureCode(error, stage);
  return { code, text: setupFailureText(code, error, stage) };
}

describe("setup failures", () => {
  beforeEach(() => setUiLanguage("en"));

  it.each(setupFailures)(
    "%s: says what happened and what to do next",
    (_name, error, code, en, zh) => {
      expect(shown(error)).toEqual({ code, text: en });
      setUiLanguage("zh-CN");
      expect(shown(error)).toEqual({ code, text: zh });
    },
  );

  it.each([
    ["ENGINE_START_FAILED", /didn’t start/],
    ["ENGINE_START_TIMEOUT", /didn’t start/],
    ["CORE_READY_TIMEOUT", /didn’t start/],
    ["CORE_ENGINE_ERROR: HY-MT runtime did not become ready within 90 seconds", /didn’t start/],
    ["CORE_CORE_IMPORT_COPY: CORE_IMPORT_COPY: Access is denied. (os error 5)", /save files/],
    ["CORE_CORE_IMPORT_PROMOTE: CORE_IMPORT_PROMOTE: in use (os error 32)", /using a Setup file/],
    ["CORE_CORE_IMPORT_COPY: CORE_IMPORT_COPY: full (os error 112)", /drive is full/],
    ["CORE_HASH_OPEN: HASH_OPEN: in use (os error 32)", /using a Setup file/],
    ["CORE_HASH_READ: HASH_READ: locked (os error 33)", /using a Setup file/],
    ["CORE_HASH_METADATA: HASH_METADATA: Access is denied. (os error 5)", /save files/],
    ["CORE_HASH_READ: HASH_READ: data error (os error 23)", /couldn’t finish/],
    ["CORE_LOCK_OPEN: denied", /save files/],
    ["ENGINE_PARTIAL_OPEN: denied", /save files/],
    ["ENGINE_PREFLIGHT_PATH: denied", /save files/],
    ["ENGINE_CREATE_MODEL_DIR: denied", /save files/],
    ["ENGINE_DOWNLOAD_WRITE: Model: denied", /save files/],
    ["ENGINE_DOWNLOAD_FINALIZE: Model: in use (os error 32)", /using a Setup file/],
    ["ENGINE_EXTRACT_FAILED: could not write a.dll: denied (os error 5)", /save files/],
    ["ENGINE_RUNTIME_EXECUTABLE_INTEGRITY_MISMATCH: retry", /damaged/],
    ["ENGINE_UNSUPPORTED_ARCH: x86", /Couldn’t confirm/],
    ["CORE_CORE_RUNTIME_TREE_UNVERIFIED: CORE_RUNTIME_TREE_UNVERIFIED", /damaged/],
    ["CORE_VERSION_MISMATCH: Core version does not match the consumer pin", /Reinstall/],
    ["CORE_API_MISMATCH: Unsupported Core API version", /Reinstall/],
    ["CORE_INCOMPATIBLE: expected version 0.3.7", /Reinstall/],
    ["CORE_ENGINE_RUNTIME_BUSY: ENGINE_RUNTIME_BUSY: another Core-owned engine", /engine is busy/],
    ["OCR_PACK_DAMAGED: digest mismatch", /reader files failed verification/],
    [
      "CORE_OCR_PACK_DAMAGED: OCR_PACK_DAMAGED: Recognition pack from huggingface.co: damaged; ENGINE_DOWNLOAD_HTTP: Recognition pack from www.modelscope.cn: 503",
      /reader files failed verification/,
    ],
    [
      "CORE_ENGINE_DISK_SPACE: ENGINE_DISK_SPACE: Recognition pack: the drive is full",
      /drive is full\. Free up some space/,
    ],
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

  it("names the source of a reader download in Setup", () => {
    expect(
      shown("ENGINE_DOWNLOAD_REQUEST: Recognition pack from www.modelscope.cn: timed out").text,
    ).toBe("Can’t download from modelscope.cn. Check your network.");
  });

  it("falls back to the step that was running for an unclassified error", () => {
    expect(shown("Translation failed: private", "ENGINE_SAMPLE_TRANSLATION_FAILED")).toEqual({
      code: "ENGINE_SAMPLE_TRANSLATION_FAILED",
      text: "The first translation test failed. Try again, or copy the details for help.",
    });
    expect(shown("CORE_NOT_REGISTERED", "ENGINE_NOT_READY").text).toContain("missing or damaged");
    expect(shown("CORE_STDOUT_EOF: Core exited", "ENGINE_NOT_READY").text).toContain("stopped");
  });

  it.each([
    ["CORE_NOT_REGISTERED", true],
    ["CORE_EXECUTABLE_MISSING: meowcal-core.exe", true],
    ["CORE_RELEASE_RESOURCE_MISMATCH: reviewed Core resource digest does not match metadata", true],
    ["CORE_START_FAILED: The system cannot find the file specified. (os error 2)", true],
    ["CORE_START_FAILED: Access is denied. (os error 5)", false],
    // Another copy of the same Core would answer the same.
    ["CORE_VERSION_MISMATCH: Core version does not match the consumer pin", false],
    ["CORE_ASSETS_UNVERIFIED: damaged", false],
  ])("offers to replace the app's own Core only when that can help: %s", (message, replaceable) => {
    expect(needsProgram(message)).toBe(replaceable);
  });

  it("leads out of the app only when the app cannot change its own files", () => {
    expect(appFilesLink("CORE_PROGRAM_READ_ONLY")).toBe("download");
    expect(appFilesLink("CORE_VERSION_MISMATCH")).toBe("download");
    expect(appFilesLink("CORE_PROGRAM_PACKAGED")).toBe("windowsSettings");
    expect(appFilesLink("CORE_NOT_REGISTERED")).toBeUndefined();
    expect(appFilesLink("CORE_PROGRAM_REMOVED")).toBeUndefined();
  });

  it("says to reinstall when the settings cannot load because the app's files are damaged", () => {
    const mismatch = "CORE_VERSION_MISMATCH: Core version does not match the consumer pin";
    expect(needsReinstall(mismatch)).toBe(true);
    expect(loadFailure(mismatch, false)).toEqual({
      error: mismatch,
      supportCode: "CORE_VERSION_MISMATCH",
    });
    for (const message of ["HTTP 503: Service Unavailable", "CORE_REQUEST_TIMEOUT: languages"]) {
      expect(needsReinstall(message)).toBe(false);
      expect(loadFailure(message, false)).toEqual({
        error: "Couldn’t load settings. Check the app connection and try again.",
        supportCode: "",
      });
    }
  });

  it("installs the engine again only when its files are damaged", () => {
    expect(needsEngineInstall("CORE_ASSETS_UNVERIFIED")).toBe(true);
    expect(needsEngineInstall("CORE_RUNTIME_TREE_UNVERIFIED")).toBe(true);
    expect(needsEngineInstall("ENGINE_START_FAILED")).toBe(false);
  });

  it("does not read a code from the middle of an error", () => {
    expect(shown("UNTRUSTED_CODE: CORE_STDOUT_EOF: private").code).toBe("ENGINE_SETUP_FAILED");
    expect(shown("C:/example/ENGINE_DOWNLOAD_STREAM").code).toBe("ENGINE_SETUP_FAILED");
  });
});
