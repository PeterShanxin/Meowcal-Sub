import { islandDimensions, islandTiming } from "./island-motion";

const SIDE_PADDING = 14;
const HOLD_MS = 1000;
const FOLD_MS = 420;

type Size = { width: number; height: number };

// The island keeps its height from the first frame to the ball, so the ball
// needs a true half-height radius rather than the island's 20px cap.
const shape = (size: Size) => ({ ...islandDimensions(size), borderRadius: `${size.height / 2}px` });

/**
 * Says goodbye after an exit: the island shows the farewell line, rolls up
 * into a ball around its glyph, then pops. place() anchors the island for the
 * farewell line before it grows. The returned stop() ends it early, for a new
 * session that opens before the goodbye has finished.
 */
export function playFarewell(
  surface: HTMLElement,
  face: HTMLElement,
  note: HTMLElement,
  place: (size: Size) => void,
): { done: Promise<void>; stop: () => void } {
  const running: Animation[] = [];
  let stopped = false;
  const play = (element: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
    const animation = element.animate(keyframes, { fill: "forwards", ...options });
    running.push(animation);
    return animation.finished;
  };
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const text = note.querySelector<HTMLElement>(".farewell-text")!;

  async function sequence() {
    const from = surface.getBoundingClientRect();
    note.hidden = false;
    const ball = from.height;
    const line: Size = { width: note.offsetWidth + 2 * SIDE_PADDING, height: ball };
    const textWidth = text.offsetWidth;
    void play(
      face,
      [
        { opacity: 1, filter: "blur(0)", transform: "scale(1)" },
        { opacity: 0, filter: "blur(6px)", transform: "scale(.92)" },
      ],
      { duration: 160, easing: "cubic-bezier(.4,0,1,1)" },
    );
    void play(
      note,
      [
        { opacity: 0, filter: "blur(6px)", transform: "scale(.94)" },
        { opacity: 1, filter: "blur(0)", transform: "scale(1)" },
      ],
      { duration: 300, delay: 90, easing: "cubic-bezier(.2,.8,.2,1)", fill: "both" },
    );
    place(line);
    Object.assign(surface.style, shape(line));
    await play(surface, [shape(from), shape(line)], islandTiming(false, false));
    if (stopped) return;
    await pause(HOLD_MS);
    if (stopped) return;

    const roll = { duration: 480, easing: "cubic-bezier(.4,0,.2,1)" };
    void play(
      text,
      [
        { maxWidth: `${textWidth}px`, marginLeft: "8px", opacity: 1 },
        { opacity: 0, offset: 0.5 },
        { maxWidth: "0px", marginLeft: "0px", opacity: 0 },
      ],
      roll,
    );
    await play(surface, [shape(line), shape({ width: ball, height: ball })], roll);
    if (stopped) return;
    note.classList.add("folding");
    await pause(FOLD_MS);
    if (stopped) return;
    await play(
      surface,
      [
        { transform: "scale(1)" },
        { transform: "scale(1.06)", offset: 0.3, easing: "cubic-bezier(.4,0,1,1)" },
        { transform: "scale(0)" },
      ],
      { duration: 260 },
    );
  }

  function reset() {
    running.forEach((animation) => animation.cancel());
    note.hidden = true;
    note.classList.remove("folding");
    face.hidden = true;
    surface.hidden = true;
  }

  // stop() has already reset, and a later reset would hide the next session.
  const finish = () => {
    if (!stopped) reset();
  };
  const done = sequence().then(finish, finish);
  return {
    done,
    stop() {
      stopped = true;
      reset();
    },
  };
}
