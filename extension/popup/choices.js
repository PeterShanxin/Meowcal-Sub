export const LANGUAGES = ["en", "zh", "ja", "ko"];

export function toLanguage(tag) {
  try {
    // Also turns three-letter codes such as `jpn` into `ja`.
    const { language } = new Intl.Locale(tag);
    return LANGUAGES.includes(language) ? language : undefined;
  } catch {
    return undefined;
  }
}

const SCRIPTS = [
  ["ja", /[\u3040-\u30ff]/],
  ["ko", /[\uac00-\ud7af]/],
  ["zh", /[\u3400-\u9fff]/],
];

/**
 * The language of an unlabelled subtitle. `detected` is the answer of `chrome.i18n.detectLanguage`,
 * which is unsure about one short line, so only a sure answer rules out English.
 */
export function guessLanguage(sample, { isReliable, languages }) {
  const script = SCRIPTS.find(([, letters]) => letters.test(sample));
  if (script) return script[0];
  return isReliable ? toLanguage(languages[0].language) : "en";
}

/** A running session first, then readable captions, then the largest video. */
export function preferredFrame(scans) {
  const rank = ({ active, captions }) => (active ? 2 : captions.length ? 1 : 0);
  return scans
    .filter(({ result }) => result)
    .map(({ frameId, result }) => ({ frameId, ...result }))
    .sort((a, b) => rank(b) - rank(a) || b.area - a.area)[0];
}
