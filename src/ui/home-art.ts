import { LitElement, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import { prefersReducedMotion } from "../scripts/island-motion";
import type { HomePresentation } from "./contracts";

const drawings = import.meta.glob<string>(
  ["../assets/sketch/*.svg", "!../assets/sketch/{frame,line,lookout}.svg"],
  { query: "?raw", import: "default" },
);

/** Which drawing goes with which greeting, keyed by the English source line. */
const greetingArt: Record<string, string> = {
  "Late night. One more episode?": "sleep",
  "Still up? Must be a good one.": "popcorn",
  "Good morning. A documentary?": "cup",
  "Morning. What’s on today?": "cup",
  "An episode goes well with lunch.": "noodles",
  "Midday. Something light?": "noodles",
  "Afternoon. Need a pick-me-up?": "cup",
  "Sneak in half an episode.": "sofa",
  "Good evening. What’s on tonight?": "sofa",
  "Lights down. Showtime.": "projector",
  "Popcorn ready?": "popcorn",
  "Any language. Just watch.": "headphones",
  "Leave the subtitles to Meowcal Sub.": "headphones",
  "Which language this time?": "birds",
  "What’s next?": "projector",
  "You’re here. Might as well watch one.": "sofa",
  "Time to clear the watchlist.": "headphones",
  "Big world, lots to watch.": "birds",
  "Good films don’t wait.": "projector",
};

const stateArt: Record<HomePresentation["state"], string> = {
  ready: "projector",
  checking: "wheel",
  notReady: "box",
  attention: "tangled",
  running: "watching",
};

export function homeArt(state: HomePresentation["state"], greeting: string): string {
  return (state === "ready" && greetingArt[greeting]) || stateArt[state];
}

/** A drawing in the colours of the current theme. It carries no information of its own. */
@customElement("meowcal-art")
export class HomeArt extends LitElement {
  @property() name = "";
  @state() private picture = "";

  protected createRenderRoot() {
    return this;
  }

  protected willUpdate(changed: Map<PropertyKey, unknown>) {
    if (changed.has("name")) void this.load(this.name);
  }

  private async load(name: string) {
    const picture = await drawings[`../assets/sketch/${name}.svg`]?.();
    if (!picture || name !== this.name) return;
    this.picture = picture;
    await this.updateComplete;
    if (!prefersReducedMotion())
      this.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: "ease-out" });
  }

  protected render() {
    return this.picture
      ? html`<div class="art" data-art=${this.name}>${unsafeHTML(this.picture)}</div>`
      : nothing;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "meowcal-art": HomeArt;
  }
}
