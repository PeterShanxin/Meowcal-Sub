import type { UiSnapshot } from "./contracts";
import { setupProgress } from "./setup-progress";

interface Profile {
  offer: boolean;
  canDownload: boolean;
  canCalibrate: boolean;
  cpuLocked?: boolean;
  downloadBytes: number;
  selected: "cpu" | "gpu" | "npu" | null;
}

export type AutomaticAction = "download" | "calibrate";
type Choice = "download" | "skip";
type Owner = {
  current(): UiSnapshot;
  publish(patch: Partial<UiSnapshot>): void;
};

export function requestAutomaticProfile(action?: AutomaticAction | "claim" | "skip") {
  return window.TauriBridge.invoke<Profile | null>("automatic_profile", {
    action: action ?? null,
  });
}

export class AutomaticProfile {
  private checked = false;
  private generation = 0;
  private choice?: (value: Choice) => void;

  constructor(private readonly owner: Owner) {}

  private enabled() {
    return (
      !window.TauriBridge.isBrowserMode() &&
      !this.owner.current().settings.translation.localEngine.cpuOnly
    );
  }

  async refresh() {
    const profile = this.enabled() ? await requestAutomaticProfile().catch(() => null) : null;
    this.owner.publish({ automatic: profile });
    return profile;
  }

  async mayPrewarm() {
    if (!this.enabled() || this.checked) return true;
    return !(await this.refresh())?.offer;
  }

  listen() {
    return window.TauriBridge.event.listen("automatic-progress", ({ payload }) => {
      if (typeof payload !== "string" || this.owner.current().busy !== "saving") return;
      const notice = setupProgress(payload);
      if (notice) this.owner.publish({ notice });
    });
  }

  decide(value: Choice) {
    this.choice?.(value);
    this.choice = undefined;
  }

  cancel() {
    ++this.generation;
    this.decide("skip");
    this.owner.publish({ accelerationOffer: undefined });
  }

  shouldCheckOnStart() {
    return this.enabled() && !this.checked;
  }

  async beforeStart(): Promise<boolean> {
    if (!this.enabled() || this.checked) return true;
    const generation = this.generation;
    this.owner.publish({ busy: "starting" });
    try {
      const profile = await requestAutomaticProfile("claim");
      if (generation !== this.generation) return false;
      this.checked = true;
      if (profile?.offer) {
        const choice = await new Promise<Choice>((resolve) => {
          this.choice = resolve;
          this.owner.publish({ accelerationOffer: Math.ceil(profile.downloadBytes / 1048576) });
        });
        if (generation !== this.generation) return false;
        this.owner.publish({ accelerationOffer: undefined });
        if (choice === "download") await this.run("download");
        else await requestAutomaticProfile("skip");
      }
    } catch {
      // A legacy or unavailable control endpoint must never prevent Start.
    } finally {
      if (generation === this.generation) this.owner.publish({ busy: "idle" });
    }
    return generation === this.generation;
  }

  async run(action: AutomaticAction) {
    if (!this.enabled() || this.owner.current().running) return;
    const generation = this.generation;
    this.owner.publish({
      busy: "saving",
      notice:
        action === "download" ? "Downloading acceleration…" : "Checking translation performance…",
    });
    try {
      const profile = await requestAutomaticProfile(action);
      if (generation !== this.generation) return;
      this.owner.publish({
        automatic: profile,
        notice: profile?.selected ? "Automatic is ready" : "Using the available translation engine",
      });
    } catch {
      if (generation !== this.generation) return;
      this.owner.publish({ notice: "Using the available translation engine" });
    } finally {
      if (generation === this.generation) this.owner.publish({ busy: "idle" });
    }
  }
}

export type AutomaticStatus = Profile;
