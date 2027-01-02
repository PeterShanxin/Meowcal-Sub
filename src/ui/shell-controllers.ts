import type { ReactiveController, ReactiveControllerHost } from "lit";
import { rollGreeting } from "./home-greeting";
import {
  applyAppearance,
  followSystemTheme,
  installMotionTokens,
  rememberAppearance,
  savedAppearance,
  type AppearancePreferences,
} from "./theme";

type Host = ReactiveControllerHost & HTMLElement;

/** Keeps the window's theme and motion preference in step with settings. */
export class AppearanceController implements ReactiveController {
  private stopFollowing?: () => void;
  private reported = "";

  constructor(
    private readonly host: Host,
    private readonly read: () => AppearancePreferences | null,
  ) {
    host.addController(this);
  }

  hostConnected(): void {
    installMotionTokens();
    // Settings arrive after the first paint; the last applied choice paints it instead.
    applyAppearance(document.documentElement, savedAppearance(null));
    this.stopFollowing = followSystemTheme(() => {
      this.apply();
      this.host.requestUpdate();
    });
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
    rememberAppearance(preferences);
    this.report(preferences);
  }

  /** Usage statistics count the theme while sharing is on. Settings may hold none yet. */
  private report({ family, origin }: AppearancePreferences): void {
    const theme = `${family} ${origin}`;
    if (theme === this.reported || window.TauriBridge.isBrowserMode()) return;
    this.reported = theme;
    void window.TauriBridge.invoke("usage_theme", { theme: { family, origin } }).catch(() => {});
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
