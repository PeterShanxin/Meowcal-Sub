import type { EngineStatusController } from "./engine-status-controller";
import { testSample } from "./sample-translations";
import type { UiSnapshot } from "./contracts";
import { automaticNotice } from "./setup-progress";

interface Profile {
  offer: boolean;
  canDownload: boolean;
  canCalibrate: boolean;
  cpuLocked?: boolean;
  downloadBytes: number;
  selected: "cpu" | "gpu" | "npu" | null;
}

export type AutomaticAction = "download" | "calibrate";
export type AutomaticFailure = "download" | "calibrate" | "incomplete" | "sample" | "installed";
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

function failedStep(action: AutomaticAction, profile: Profile | null): AutomaticFailure {
  if (action === "calibrate") return "calibrate";
  if (profile?.canDownload) return "download";
  // Core stops offering the component after installation, even if its trial fails.
  return profile?.canCalibrate && profile.canDownload === false ? "installed" : "incomplete";
}

export class AutomaticProfile {
  private checked = false;
  private generation = 0;
  private choice?: (value: Choice) => void;

  constructor(
    private readonly owner: Owner,
    private readonly engines: Pick<EngineStatusController, "read">,
  ) {}

  private enabled() {
    return (
      !window.TauriBridge.isBrowserMode() &&
      !this.owner.current().settings.translation.localEngine.cpuOnly
    );
  }

  async refresh() {
    const profile = this.enabled() ? await requestAutomaticProfile().catch(() => null) : null;
    const previous = this.owner.current().automatic;
    const latencyMs =
      profile?.canCalibrate && profile.selected === previous?.selected
        ? previous?.latencyMs
        : undefined;
    this.owner.publish({ automatic: profile && { ...profile, latencyMs } });
    return profile;
  }

  async mayPrewarm() {
    if (!this.enabled() || this.checked) return true;
    return !(await this.refresh())?.offer;
  }

  listen() {
    return window.TauriBridge.event.listen("automatic-progress", ({ payload }) => {
      if (typeof payload !== "string" || this.owner.current().busy !== "saving") return;
      const progress = automaticNotice(payload);
      if (progress) this.owner.publish({ noticeParameters: undefined, ...progress });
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
        // Start owns its own warmup. Skip the optional timing.
        if (choice === "download") await this.run("download", true);
        else await requestAutomaticProfile("skip");
      }
    } catch {
      // A legacy or unavailable control endpoint must never prevent Start.
    } finally {
      if (generation === this.generation) this.owner.publish({ busy: "idle" });
    }
    return generation === this.generation;
  }

  async run(action: AutomaticAction, beforeStart = false) {
    if (!this.enabled() || this.owner.current().running) return;
    const generation = this.generation;
    this.owner.publish({
      busy: "saving",
      automaticFailure: undefined,
      error: null,
      notice:
        action === "download" ? "Downloading acceleration…" : "Checking translation performance…",
    });
    const result = await requestAutomaticProfile(action).catch(() => null);
    if (generation !== this.generation) return;
    let profile = result;
    let failure: AutomaticFailure | undefined;
    let latencyMs: number | undefined;
    if (
      !result?.canCalibrate ||
      !result.selected ||
      (action === "download" && result.canDownload !== false)
    ) {
      profile = await requestAutomaticProfile().catch(() => null);
      failure = failedStep(action, profile);
    } else if (!beforeStart && (await this.canMeasure(generation))) {
      try {
        latencyMs = await testSample(this.owner.current().settings);
      } catch {
        failure = "sample";
        profile = await requestAutomaticProfile().catch(() => null);
      }
    }
    if (generation !== this.generation) return;
    await this.engines.read("refresh_engine_status", { phase: "unknown" });
    if (generation !== this.generation) return;
    this.owner.publish({
      busy: "idle",
      automatic: profile && { ...profile, latencyMs },
      automaticFailure: failure,
      noticeParameters: undefined,
      notice:
        failure || beforeStart
          ? null
          : action === "download"
            ? "Acceleration downloaded and calibrated."
            : "Calibration complete.",
    });
  }

  private async canMeasure(generation: number) {
    if (this.owner.current().running) return false;
    const running = await window.TauriBridge.invoke<boolean>("is_translation_running").catch(
      () => true,
    );
    return running === false && generation === this.generation && !this.owner.current().running;
  }
}

export type AutomaticStatus = Profile & { latencyMs?: number };
