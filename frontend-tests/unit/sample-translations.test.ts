import { describe, expect, it } from "vitest";
import { sourceLanguages } from "../../src/ui/languages";
import { pickSampleTranslation, sampleTranslations } from "../../src/ui/sample-translations";

describe("curated sample translations", () => {
  it("provides at least three subtitle-style samples for every source language", () => {
    for (const { value: language } of sourceLanguages) {
      expect(sampleTranslations[language]).toHaveLength(3);
      expect(sampleTranslations[language].every((sample) => sample.length > 8)).toBe(true);
    }
  });

  it("selects varied samples deterministically from an injectable random value", () => {
    const samples = sampleTranslations["zh-CN"];

    expect(pickSampleTranslation("zh-CN", "en-US", 0).sourceText).toBe(samples[0]);
    expect(pickSampleTranslation("zh-CN", "en-US", 0.5).sourceText).toBe(samples[1]);
    expect(pickSampleTranslation("zh-CN", "en-US", 1).sourceText).toBe(samples[2]);
    expect(
      new Set([0, 0.5, 1].map((value) => pickSampleTranslation("zh-CN", "en-US", value).sourceText))
        .size,
    ).toBe(3);
  });

  it("clamps invalid random edges instead of producing an invalid sample", () => {
    const samples = sampleTranslations["en-US"];

    expect(pickSampleTranslation("en-US", "ja-JP", -1).sourceText).toBe(samples[0]);
    expect(pickSampleTranslation("en-US", "ja-JP", Number.NaN).sourceText).toBe(samples[0]);
    expect(pickSampleTranslation("en-US", "ja-JP", Number.POSITIVE_INFINITY).sourceText).toBe(
      samples[0],
    );
    expect(pickSampleTranslation("en-US", "ja-JP", 2).sourceText).toBe(samples[2]);
  });
});

it("uses the fallback sentence's own language, distinct from the target", () => {
  for (const [target, expected] of [
    ["en", "zh-CN"],
    ["id", "en-US"],
  ]) {
    expect(pickSampleTranslation("new-source", target, 0)).toEqual({
      sourceLanguage: expected,
      sourceText: sampleTranslations[expected][0],
    });
  }
});
