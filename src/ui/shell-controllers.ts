import type { ReactiveController, ReactiveControllerHost } from "lit";
import { rollGreeting } from "./home-greeting";
import {
  APPEARANCE_CACHE_KEY,
  applyAppearance,
  followSystemTheme,
  installMotionTokens,
  normalizeAppearance,
  type AppearancePreferences,
} from "./theme";

type Host = ReactiveControllerHost & HTMLElement;

// Settings arrive after the first paint; the last applied choice paints it instead.
const CACHE_KEY = APPEARANCE_CACHE_KEY;

/** Keeps the window's theme and motion preference in step with settings. */
export class AppearanceController implements ReactiveController {
  private stopFollowing?: () => void;

  constructor(
    host: Host,
    private readonly read: () => AppearancePreferences | null,
  ) {
    host.addController(this);
  }

  hostConnected(): void {
    installMotionTokens();
    const cached = localStorage.getItem(CACHE_KEY);
    applyAppearance(
      document.documentElement,
      normalizeAppearance(cached ? JSON.parse(cached) : undefined),
    );
    this.stopFollowing = followSystemTheme(() => this.apply());
  }

  hostUpdated(): void {
    this.apply();
  }

  hostDisconnected(): void {
    this.stopFollowing?.();
  }

  private apply(): void {
    const preferences = this.read();
    if (!preferences) return;
    applyAppearance(document.documentElement, preferences);
    localStorage.setItem(CACHE_KEY, JSON.stringify(preferences));
  }
}

/** Slides the selection pill under the current navigation button. */
export class NavPillController implements ReactiveController {
  private readonly resize = new ResizeObserver(() => this.place());
  private nav: HTMLElement | null = null;

  constructor(private readonly host: Host) {
    host.addController(this);
  }

  hostUpdated(): void {
    const nav = this.host.querySelector<HTMLElement>(".app-nav");
    if (nav !== this.nav) {
      this.resize.disconnect();
      if (nav) this.resize.observe(nav);
      this.nav = nav;
    }
    this.place();
  }

  hostDisconnected(): void {
    this.resize.disconnect();
    this.nav = null;
  }

  private place(): void {
    const selected = this.nav?.querySelector<HTMLElement>(".nav-button.selected");
    if (!this.nav || !selected) return;
    this.nav.style.setProperty("--pill-x", `${selected.offsetLeft}px`);
    this.nav.style.setProperty("--pill-width", `${selected.offsetWidth}px`);
    // The first placement jumps into position; later ones slide.
    const nav = this.nav;
    requestAnimationFrame(() => nav.classList.add("has-pill"));
  }
}

/** A new Home greeting each time the window comes back into view. */
export class GreetingController implements ReactiveController {
  private readonly reroll = () => {
    if (document.visibilityState !== "visible") return;
    rollGreeting();
    this.host.requestUpdate();
  };

  constructor(private readonly host: Host) {
    host.addController(this);
  }

  hostConnected(): void {
    document.addEventListener("visibilitychange", this.reroll);
  }

  hostDisconnected(): void {
    document.removeEventListener("visibilitychange", this.reroll);
  }
}
