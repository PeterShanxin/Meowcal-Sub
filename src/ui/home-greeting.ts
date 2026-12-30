import { t } from "../i18n";

// English source strings; en-zh.json carries the Chinese lines.
const byHour: ReadonlyArray<readonly [before: number, lines: readonly string[]]> = [
  [5, ["Late night. One more episode?", "Still up? Must be a good one."]],
  [11, ["Good morning. A documentary?", "Morning. What’s on today?"]],
  [14, ["An episode goes well with lunch.", "Midday. Something light?"]],
  [18, ["Afternoon. Need a pick-me-up?", "Sneak in half an episode."]],
  [24, ["Good evening. What’s on tonight?", "Lights down. Showtime."]],
];

const anytime: readonly string[] = [
  "Popcorn ready?",
  "Any language. Just watch.",
  "Leave the subtitles to Meowcal Sub.",
  "Which language this time?",
  "What’s next?",
  "You’re here. Might as well watch one.",
  "Time to clear the watchlist.",
  "Big world, lots to watch.",
  "Good films don’t wait.",
];

/** Every line, for the catalog check. */
export const allGreetings: readonly string[] = [
  ...byHour.flatMap(([, lines]) => lines),
  ...anytime,
];

export function greetingPool(hour: number): readonly string[] {
  const timed = byHour.find(([before]) => hour < before)?.[1] ?? [];
  return [...timed, ...anytime];
}

/** `random` is in [0, 1), as from `Math.random`. */
export function pickGreeting(hour: number, random: number): string {
  const pool = greetingPool(hour);
  return pool[Math.floor(random * pool.length)];
}

let current = pickGreeting(new Date().getHours(), Math.random());

/** The Home heading for this opening of the window, in the current locale. */
export function homeGreeting(): string {
  return t(current);
}

/** The source line behind the heading, which the drawing beside it follows. */
export function greetingLine(): string {
  return current;
}

/** Picks a new line, never the one just shown. */
export function rollGreeting(now = new Date(), random = Math.random()): void {
  const pool = greetingPool(now.getHours()).filter((line) => line !== current);
  current = pool[Math.floor(random * pool.length)];
}
