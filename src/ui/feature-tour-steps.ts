import type { TourName } from "./feature-tour-state";

export type TourScene = "find" | "leave" | "own" | "switch" | "add" | "merge" | "edit";

export interface TourStep {
  title: string;
  /** A small label beside the title. */
  tag?: string;
  body: string;
  scene: TourScene;
}

/**
 * Each tour teaches one thing and can be opened again from Settings. They are
 * offered in this order: areas come first, because finding builds on them.
 */
export const tours: Record<TourName, readonly TourStep[]> = {
  areas: [
    {
      title: "Subtitles in two places? Add an area",
      body: "While translating, press Add a subtitle area on the island and drag a box over the text. Every area gets its own translation.",
      scene: "add",
    },
    {
      title: "Keep translations together",
      body: "Drag one translation onto another and they share one place. Press the split button on it to show them apart again.",
      scene: "merge",
    },
    {
      title: "Adjust areas your way",
      body: "Press the areas button on the island to show every area. Drag an area to move it, drag its edge to resize it, or press × to remove it.",
      scene: "edit",
    },
  ],
  find: [
    {
      title: "Let Meowcal find the subtitles",
      tag: "Beta",
      body: "Press Start and Meowcal looks over your screen. It puts an area around each subtitle it finds and translates it right away.",
      scene: "find",
    },
    {
      title: "Wrong guess? It leaves on its own",
      body: "A title or a menu can look like a subtitle. With nothing new there, its area goes away by itself. Or press × to remove it now.",
      scene: "leave",
    },
    {
      title: "Touch it and it’s yours",
      body: "Areas you add yourself, and found areas you move or resize, are yours. Meowcal no longer resizes or removes them.",
      scene: "own",
    },
    {
      title: "On or off, any time",
      body: "Finding subtitles automatically is off by default and marked Beta. Turn it on now, or switch it any time in Settings.",
      scene: "switch",
    },
  ],
};
