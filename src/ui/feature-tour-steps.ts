import type { TourName } from "./feature-tour-state";

export type TourScene = "find" | "leave" | "switch" | "add" | "merge" | "own";

export interface TourStep {
  title: string;
  body: string;
  scene: TourScene;
}

/** Each tour teaches one thing and can be opened again from Settings. */
export const tours: Record<TourName, readonly TourStep[]> = {
  find: [
    {
      title: "Meowcal can find subtitles for you",
      body: "Press Start and Meowcal looks over your screen. It puts an area around each subtitle it finds and translates it right away.",
      scene: "find",
    },
    {
      title: "Wrong guesses leave on their own",
      body: "A title or a menu can look like a subtitle at first. Its area goes away quietly once nothing new shows up there. Meowcal keeps up to two areas; you can change that in Settings.",
      scene: "leave",
    },
    {
      title: "Try it",
      body: "Finding subtitles automatically is off by default and marked Beta. Turn it on now, or later in Settings.",
      scene: "switch",
    },
  ],
  areas: [
    {
      title: "Add another subtitle area",
      body: "While translating, press Add a subtitle area on the island and drag a box over the text. Every area gets its own translation.",
      scene: "add",
    },
    {
      title: "Show translations together",
      body: "Drag one translation onto another and they share one place. Press the split button on it to show them apart again.",
      scene: "merge",
    },
    {
      title: "Your areas stay yours",
      body: "An area you draw, move or resize is never changed or removed for you. Press × on an area you no longer want.",
      scene: "own",
    },
  ],
};
