export type RecoveryEvent = {
  sessionId: number;
  state: "engine_recovering" | "ready" | "engine_recovery_failed";
};

export class IslandRecovery {
  private timer?: ReturnType<typeof setTimeout>;
  private state?: RecoveryEvent["state"];
  kind?: "engineStopped" | "recovering";

  reset() {
    clearTimeout(this.timer);
    this.state = this.kind = undefined;
  }

  update(state: RecoveryEvent["state"], render: () => void) {
    if (state === this.state) return;
    // A retry keeps the failure on screen until the retry itself is worth a notice.
    const failed = state === "engine_recovering" && this.kind === "engineStopped";
    this.reset();
    this.state = state;
    if (failed) this.kind = "engineStopped";
    if (state === "engine_recovery_failed") this.kind = "engineStopped";
    if (state === "engine_recovering")
      this.timer = setTimeout(() => {
        this.kind = "recovering";
        render();
      }, 1000);
  }

  line({ displayState, warnings }: { displayState: string; warnings?: string[] }) {
    if (displayState === "translated" || displayState === "stopped") this.reset();
    // A queued failure can arrive after the engine has already restarted.
    else if (!this.state && warnings?.includes("local_engine: engine_recovery_failed"))
      this.kind = "engineStopped";
  }
}
