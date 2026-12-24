// Holiday themes that switch on and off by the visitor's own calendar date.
// This file is all a page loads outside a holiday: the scene and the drawings are
// fetched only while a theme is on. Nothing here is specific to one site; that lives
// in site.js next to it.

// Day of Lunar New Year, in days after 20 January, one base-36 digit per year from 2027
// to 2100. Browsers' built-in Chinese calendar is a day off in 2027 and 2030, when the
// new moon falls within minutes of midnight in Beijing.
const LUNAR_FROM = 2027;
const LUNAR = "h6oe3mbuj8qf4nc2lash6pd3mcuj8qf4nd1k9sg6pe3mbui7qg4nd2k9sh6pe4lati7qg5nc1k";

export function lunarNewYear(year) {
  const digit = LUNAR[year - LUNAR_FROM];
  return digit ? new Date(year, 0, 20 + parseInt(digit, 36)) : null;
}

const dayNumber = (date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 864e5;

/**
 * The theme for a local date, or null.
 *   christmas  12 to 26 December
 *   newyear    27 December to 3 January
 *   lunar      a week before Lunar New Year to the Lantern Festival, its 15th day
 */
export function holidayOn(date) {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  if (month === 12 && day >= 12) return day <= 26 ? "christmas" : "newyear";
  if (month === 1 && day <= 3) return "newyear";
  const first = lunarNewYear(date.getFullYear());
  const since = first ? dayNumber(date) - dayNumber(first) : NaN;
  return since >= -7 && since <= 14 ? "lunar" : null;
}

/** `?holiday=2027-02-06` (or a time, `2026-12-31T23:59:50`) shows the page as on that day. */
export function clockFrom(search, start = Date.now()) {
  const wanted = Date.parse(
    (new URLSearchParams(search).get("holiday") || "").replace(/^(\d{4}-\d\d-\d\d)$/, "$1T12:00"),
  );
  const shift = Number.isNaN(wanted) ? 0 : wanted - start;
  return () => new Date(Date.now() + shift);
}

/** What draws a theme, when the page brought it along from the start. */
export const parts = {};
async function load() {
  const [{ play }, { default: site }] = await Promise.all([
    import("./scene.js"),
    import("./site.js"),
  ]);
  return Object.assign(parts, { play, site });
}

function run() {
  const now = clockFrom(location.search);
  let shown = null;
  let stop = null;
  async function check() {
    const wanted = holidayOn(now());
    if (wanted === shown) return;
    shown = wanted;
    stop?.();
    stop = null;
    if (!wanted) return;
    try {
      // Without a wait here a theme that is already loaded is in the first picture.
      const { play, site } = parts.play ? parts : await load();
      if (shown === wanted && (site.themes ?? [wanted]).includes(wanted))
        stop = play(wanted, site, now);
    } catch {
      // The page is complete without the theme.
    }
  }
  const begin = () => {
    void check();
    setInterval(check, 15000);
  };
  // The scene picks its place in the whole page.
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", begin);
  else begin();
}

// In a microtask, so that ready.js has handed over its parts.
if (typeof document !== "undefined") queueMicrotask(run);
