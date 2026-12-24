// The obvious ways through an evening of someone who comes back: start, watch both
// films, end the session and close the window. The recorder walks them; the testers
// never see them.

import { byKeyboard, frameToLine, obvious, targetKey } from "./recording.mjs";
import { boxAround, covers } from "./scenarios.mjs";

const APP_BUTTON = targetKey({ window: "taskbar", role: "button", name: "Meowcal Sub", nth: 0 });
const middle = ({ x, y, width, height }) =>
  `point:${[x + width / 2, y + height / 2].map((at) => Math.round(at / 40) * 40).join(",")}`;

/** The way to press a control, or undefined when it is not there to be pressed. */
function presser(screen) {
  return (name, matches = () => true) => {
    // Home puts a shortcut behind the words on a button, and a switch its description.
    const isNamed = (candidate) =>
      candidate.role === "switch"
        ? candidate.name.startsWith(name)
        : candidate.name.replace(/ Ctrl\+Alt\+\w$/, "") === name;
    const target = screen.targets.find(
      (candidate) => isNamed(candidate) && !candidate.disabled && matches(candidate),
    );
    return target && `click:${targetKey(target)}`;
  };
}
const isInWindow = ({ window }) => window === "main";

/**
 * The next step with a mouse. `begin` is "last" for the button that uses the last
 * areas. `mend` is how the user reaches the subtitle of the next film: "again" stops
 * and draws a new area, "add" draws a second one, and "move" drags the old one there.
 */
export function withMouse(screen, words, { begin, mend }) {
  const { film, seen, session, read } = screen.watching;
  const press = presser(screen);
  const grip = (wanted) => screen.grips.find(({ kind }) => kind === wanted);
  const watched = seen.every(Boolean);
  // A faded island comes back when the pointer is near the area.
  const stop = () =>
    press(words.stop) ?? press(words.exit) ?? (grip("frame") ? middle(grip("frame").box) : "wait");

  if (screen.drawing) return `drag:${boxAround(screen.line).join(",")}`;
  if (screen.selecting) {
    const box = grip("box")?.box;
    const fits = !box || covers(box, screen.line);
    return fits ? obvious(screen, boxAround(screen.line)) : press(words.redraw);
  }
  if (session === "preparing" || (screen.waiting && !session)) return "wait";
  if (session) {
    if (watched) return stop();
    if (read || !film || !screen.subtitle) return "wait";
    if (mend === "add") return press(words.addArea) ?? "wait";
    if (mend === "move" && grip("frame")) return frameToLine(grip("frame"), screen.line);
    return stop();
  }
  const atHome = press(words.lastAreas);
  if (watched) return press(words.close, isInWindow) ?? `click:${APP_BUTTON}`;
  if (atHome) return !film && begin === "last" ? atHome : obvious(screen, []);
  return press(words.home, isInWindow) ?? `click:${APP_BUTTON}`;
}

/**
 * The next step with the keyboard. `mend` is how the user reaches the subtitle of the
 * next film: "again" moves the box in the selector with the arrow keys, and "find" lets
 * the app find the subtitle itself.
 */
export function withKeyboard(screen, words, { mend }) {
  const { film, seen, session, read, finds } = screen.watching;
  const press = presser(screen);
  if (screen.selecting) return byKeyboard(screen, "key:Enter");
  if (session === "preparing" || (screen.waiting && !session)) return "wait";
  const watched = seen.every(Boolean);
  if (session) {
    const goesOn = read || !film || !screen.subtitle || finds;
    return watched || !goesOn ? "key:Control+Alt+T" : "wait";
  }
  if (watched) return "key:Alt+F4";
  if (!film) return "key:Control+Alt+T";
  // The shortcut does nothing while Settings is in front.
  const goHome = !press(words.lastAreas) && press(words.home, isInWindow);
  if (finds || mend === "again") return goHome ? byKeyboard(screen, goHome) : "key:Control+Alt+R";
  const isOff = ({ checked }) => !checked;
  const turnOn = press(words.findSwitch, isOff) ?? press(words.find);
  return turnOn ? byKeyboard(screen, turnOn) : "key:Tab";
}
