import { describe, expect, it } from "vitest";
import { automaticStep, noticeText, setupProgress } from "../../src/ui/setup-progress";

describe("setup progress", () => {
  it.each([
    ["Checking Windows, memory, and storage...", "Checking this PC…"],
    ["Downloading the translation runtime...", "Downloading engine…"],
    ["Acceleration 2/2: 47% (ETA: 32s)", "Acceleration file 2/2: 47% · About 32 sec left"],
    ["Acceleration 2/2: 10% (ETA: 1973s)", "Acceleration file 2/2: 10% · About 33 min left"],
    ["Checking Automatic translation performance...", "Checking translation performance…"],
    ["Runtime: 35%", "Downloading engine: 35%"],
    ["Installing or repairing the translation runtime...", "Installing engine…"],
    ["Preparing the bundled translation runtime...", "Installing engine…"],
    ["Downloading Tencent HY-MT (about 1.1 GB)...", "Downloading model…"],
    ["Model: 80%", "Downloading model: 80%"],
    ["Model: 0% [bytes:745000]", "Downloading model: 0.7 MB (0%)"],
    ["Model: 0% [bytes:0]", "Downloading model: 0.0 MB (0%)"],
    // Core reports at most 24 hours; a slower line carries no estimate at all.
    [
      "Model: 0% (ETA: 86400s) [bytes:1200000]",
      "Downloading model: 1.2 MB (0%) · About 24 hr left",
    ],
    ["Acceleration 1/2: 0%", "Acceleration file 1/2: 0%"],
    ["Model: 42% (ETA: 168s)", "Downloading model: 42% · About 3 min left"],
    ["Model: 98% (ETA: 8s)", "Downloading model: 98% · About 8 sec left"],
    ["Model: 10% (ETA: 3600s)", "Downloading model: 10% · About 1 hr left"],
    ["Model download waiting for data.", "Waiting for download data…"],
    ["Model download reconnecting.", "Reconnecting…"],
    ["Recognition pack download trying another source.", "Trying a backup download source…"],
    ["Model download trying another source.", "Trying a backup download source…"],
    ["Verifying the HY-MT model...", "Verifying the model…"],
    ["Warming up and checking a sample translation...", "Checking the engine…"],
  ])("maps Core progress %s", (line, expected) => {
    expect(setupProgress(line)).toBe(expected);
  });

  it("names Automatic calibration steps and nothing else", () => {
    expect(noticeText(automaticStep("Automatic trial: 1/2"))).toBe(
      "Testing translation performance · option 1 of 2",
    );
    expect(noticeText(automaticStep("Automatic: starting"))).toBe(
      "Starting the translation engine…",
    );
    expect(automaticStep("Model: 80%")).toBeUndefined();
  });

  it("does not replace progress with unrelated diagnostics", () => {
    expect(setupProgress("warning: retrying")).toBeNull();
  });
});
