// One user's visit: what they did, what they read, and how much patience is left.

import { SCREEN, WAIT_SECONDS } from "./scenarios.mjs";

export const ACTIONS = {
  click: "`click <x> <y>`: click that point of the picture (1280 × 720).",
  point: "`point <x> <y>`: move the mouse there without clicking.",
  drag: "`drag <x1> <y1> <x2> <y2>`: hold the mouse button and draw from one point to the other.",
  scroll: "`scroll up` or `scroll down`: turn the mouse wheel over the window in front.",
  key: "`key <name>`: press a key, for example Tab, Shift+Tab, Enter, Space, Escape, ArrowDown or Control+Alt+R.",
  type: "`type <text>`: type text where the cursor is.",
  wait: "`wait`: do nothing for a while. The film goes on, and so does a download.",
  read: "`read <number>`: stop and read a blurred text.",
};
const SECONDS = {
  click: 5,
  point: 2,
  drag: 8,
  scroll: 3,
  key: 3,
  type: 6,
  wait: WAIT_SECONDS,
  read: 12,
};
/** The longest text that a person takes in without stopping, in Latin letters. */
const AT_A_GLANCE = { glance: 44, skim: 90, everything: Infinity };

/** Chinese, Japanese and Korean letters carry about twice as much. */
export const weight = (text) => {
  const wide = text.match(/[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/g)?.length ?? 0;
  return text.length + wide;
};

export function begin(persona, recording, directory) {
  return {
    persona,
    recording: directory,
    here: recording.start,
    path: [],
    places: [recording.screens[recording.start].place],
    patience: persona.patience,
    read: [],
    steps: [],
    troubles: [],
    ended: null,
  };
}

export const minutes = (visit) =>
  Math.round(visit.steps.reduce((sum, { verb }) => sum + SECONDS[verb], 0) / 6) / 10;

/** The part of a box, with a small margin, that is on the screen. Null when none is. */
export function onScreen({ x, y, width, height }, margin = 2) {
  const left = Math.max(0, Math.round(x - margin));
  const top = Math.max(0, Math.round(y - margin));
  const right = Math.min(SCREEN.width, Math.round(x + width + margin));
  const bottom = Math.min(SCREEN.height, Math.round(y + height + margin));
  return right > left && bottom > top
    ? { left, top, width: right - left, height: bottom - top }
    : null;
}

/** The long texts on the screen that this person has not stopped to read. */
export function hiddenTexts(visit, screen) {
  const limit = AT_A_GLANCE[visit.persona.reads];
  return screen.texts
    .filter(({ heading, control, text }) => !heading && !control && weight(text) > limit)
    .filter(({ box }) => onScreen(box))
    .map((text, index) => ({ ...text, number: index + 1 }))
    .filter(({ text }) => !visit.read.includes(text));
}

/** What a screen reader says about the control that has the keyboard. */
export function focusSpeech(screen) {
  const at = screen.targets.find(({ focused }) => focused);
  if (!at) return "";
  return [
    at.name || "no name",
    at.role,
    at.checked === undefined ? "" : at.checked ? "on" : "off",
    at.expanded === undefined ? "" : at.expanded === "true" ? "open" : "closed",
    at.disabled || at.unavailable ? "not available" : "",
    at.description,
  ]
    .filter(Boolean)
    .join(", ");
}

/** Books a step. It costs less patience when something new came of it. */
export function settleStep(visit, { verb, args, expect, to, cost }) {
  visit.steps.push({ verb, args, expect, from: visit.here, to });
  visit.here = to;
  visit.patience -= cost;
}

export function act(visit, recording, { verb, args, expect, action }) {
  const to = action ? recording.next(visit.here, action) : visit.here;
  const same = to === visit.here;
  const { place } = recording.screens[to];
  const fresh = !visit.places.includes(place);
  const seen = visit.here === to || visit.steps.some(({ from }) => from === to);
  if (action) visit.path.push(action);
  settleStep(visit, { verb, args, expect, to, cost: seen ? 1 : 0.5 });
  if (fresh) {
    visit.places.push(place);
    visit.patience = visit.persona.patience;
  }
  if (visit.patience <= 0) {
    visit.ended = { how: "patience", words: "Nothing new happened for too long." };
    return "You have had enough of this and close the app. Write your last paragraph.";
  }
  const mood = visit.patience <= 2 ? " You are close to giving up." : "";
  return `${same ? "Nothing changed on the screen." : "The screen changed."}${mood}`;
}
