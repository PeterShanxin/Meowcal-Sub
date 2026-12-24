// Reads new subtitles to a screen reader. The plates repaint the same line
// whenever it is read or translated again, so they cannot be live regions
// themselves: every repaint would be spoken.
import { subtitleTextStyle } from "../ui/subtitle-text";

type Line = {
  sessionId?: number;
  /** The queue's identity for one subtitle. A retry keeps it. */
  cueId?: number;
  original?: string;
  translated?: string;
};
type Shown = { sessionId?: number; cueId?: number; source: string; text: string };

const letters = (text = "") => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");

/** Whether `line` says something its area was not already showing. */
function isNews(line: Shown, before?: Shown) {
  if (!before || line.sessionId !== before.sessionId) return true;
  if (line.cueId && line.cueId === before.cueId) return false;
  return line.source !== before.source && line.text !== before.text;
}

export function setupSubtitleAnnouncer(region: HTMLElement) {
  const areas = new Map<number, { shown: Shown; spoken: HTMLElement }>();

  /** An empty line clears its area, so the same words can be spoken again. */
  function line(area: number, next: Line, language: string) {
    const text = (next.translated ?? "").trim();
    const entry = areas.get(area);
    if (!text) {
      entry?.spoken.remove();
      if (entry) entry.shown = { ...entry.shown, source: "", text: "" };
      return;
    }
    const { sessionId, cueId } = next;
    const shown = { sessionId, cueId, source: letters(next.original) || letters(text), text };
    if (entry && !isNews(shown, entry.shown)) {
      entry.shown = shown;
      return;
    }
    const spoken = document.createElement("p");
    const { lang, dir } = subtitleTextStyle(language, "", 0);
    Object.assign(spoken, { lang, dir, textContent: text });
    entry?.spoken.remove();
    region.append(spoken);
    areas.set(area, { shown, spoken });
  }

  /** Forgets every area but these: a removed area's line has left the screen. */
  function keep(ids: number[]) {
    for (const [area, { spoken }] of areas) {
      if (ids.includes(area)) continue;
      spoken.remove();
      areas.delete(area);
    }
  }

  return { line, keep };
}
