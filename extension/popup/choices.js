/** The language tag from `tags` for a reader of `locale`, such as `zh-Hant` for `zh-TW`. */
export function matchLanguage(tags, locale) {
  const { language, script } = new Intl.Locale(locale).maximize();
  return [`${language}-${script}`, language].find((tag) => tags.includes(tag)) ?? tags[0];
}

/** A running session first, then readable captions, then the largest video. */
export function preferredFrame(scans) {
  const rank = ({ active, captions }) => (active ? 2 : captions.length ? 1 : 0);
  return scans
    .filter(({ result }) => result)
    .map(({ frameId, result }) => ({ frameId, ...result }))
    .sort((a, b) => rank(b) - rank(a) || b.area - a.area)[0];
}

/** Why nothing can be translated, or an empty string. The most basic cause comes first. */
export function blockedReason(frame, host) {
  if (frame.active) return "";
  if (["no-access", "no-video", "protected"].includes(frame.reason)) return frame.reason;
  if (host.error) return host.error;
  if (!host.checked.modelInstalled) return "model-missing";
  return frame.captions.length || frame.picture ? "" : "picture-blocked";
}
