import type { TourName } from "./feature-tour-state";

export type TourScene = "find" | "leave" | "own" | "switch" | "add" | "merge" | "edit";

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
      body: "A title or a menu can look like a subtitle at first. Its area goes away quietly once nothing new shows up there. To remove one right away, press × on it.",
      scene: "leave",
    },
    {
      title: "Change one and it is yours",
      body: "Move or resize an area Meowcal found and it becomes your own. Meowcal no longer resizes or removes it, and it does not count towards the areas Meowcal may find.",
      scene: "own",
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
      title: "Move, resize or remove",
      body: "Press the areas button on the island to show every area. Drag an area to move it, drag its edge to resize it, or press × to remove it.",
      scene: "edit",
    },
  ],
};
