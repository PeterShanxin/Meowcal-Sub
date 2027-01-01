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
      body: "While translating, press Add a subtitle area on the island and drag a box.",
      scene: "add",
    },
    {
      title: "Keep translations together",
      body: "Drag one translation onto another. The split button takes them apart.",
      scene: "merge",
    },
    {
      title: "Adjust areas your way",
      body: "Press the areas button on the island. Drag to move, drag an edge to resize, press × to remove.",
      scene: "edit",
    },
  ],
  find: [
    {
      title: "Let Meowcal find the subtitles",
      tag: "Beta",
      body: "Press Start. Meowcal finds the subtitles on your screen and translates them.",
      scene: "find",
    },
    {
      title: "Wrong guess? It leaves on its own",
      body: "An area with nothing new goes away by itself. Or press × now.",
      scene: "leave",
    },
    {
      title: "Touch it and it’s yours",
      body: "Areas you add, move or resize stay as you left them.",
      scene: "own",
    },
    {
      title: "On or off, any time",
      body: "It’s off by default. Change it any time in Settings.",
      scene: "switch",
    },
  ],
};
