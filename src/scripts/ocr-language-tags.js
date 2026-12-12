/* global module */

(function exposeOcrLanguageTags(root, factory) {
  const api = factory();

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }

  if (root) {
    root.OcrLanguageTags = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  function normalizeOcrLanguageTag(tag) {
    return String(tag ?? "")
      .trim()
      .replaceAll("_", "-")
      .toLowerCase();
  }

  function getOcrLanguageFamily(tag) {
    const normalized = normalizeOcrLanguageTag(tag);
    const parts = normalized.split("-");

    if (parts[0] !== "zh") {
      return normalized;
    }

    if (normalized === "zh-cn" || parts.includes("hans")) {
      return "zh-hans";
    }

    if (normalized === "zh-tw" || parts.includes("hant")) {
      return "zh-hant";
    }

    return normalized;
  }

  // Windows can report a recognizer with a bare tag ("ko") while the catalog
  // asks for a regional one ("ko-KR"), or the reverse. One tag covers the
  // other when it is a whole-subtag prefix of it; distinct regions such as
  // en-GB and en-US stay distinct. Chinese families are already resolved to a
  // script, so a bare "zh" never stands in for Simplified or Traditional.
  function coversOcrLanguage(a, b) {
    if (a === b) return true;
    if (a.split("-")[0] === "zh") return false;
    return b.startsWith(`${a}-`) || a.startsWith(`${b}-`);
  }

  function isOcrLanguageAvailable(installedTags, requestedTag) {
    const requestedFamily = getOcrLanguageFamily(requestedTag);

    if (!requestedFamily || !installedTags) {
      return false;
    }

    for (const installedTag of installedTags) {
      const installedFamily = getOcrLanguageFamily(installedTag);
      if (installedFamily && coversOcrLanguage(installedFamily, requestedFamily)) {
        return true;
      }
    }

    return false;
  }

  return {
    isOcrLanguageAvailable,
    normalizeOcrLanguageTag,
  };
});
