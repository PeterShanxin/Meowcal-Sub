import type { UpdateStatus } from "./update-state";

// Stable releases use three numeric components. Never turn stored text into a
// download target or restore a native updater handle from a previous process.
function newer(candidate: string, current: string): boolean {
  const release = /^\d{1,10}\.\d{1,10}\.\d{1,10}$/;
  if (!release.test(candidate) || !release.test(current)) return false;
  const installed = current.split(".").map(Number);
  for (const [i, part] of candidate.split(".").map(Number).entries()) {
    if (part !== installed[i]) return part > installed[i];
  }
  return false;
}

export class UpdateMemory {
  private readonly key: string;

  constructor(
    private readonly current: string | null,
    private readonly channel: "store" | "portable" | "installer",
  ) {
    this.key = "meowcal.availableUpdate." + channel;
  }

  read(): UpdateStatus | null {
    if (!this.current) return null;
    try {
      const version = localStorage.getItem(this.key);
      if (!version) return null;
      // StoreContext only reports availability for the installed package.
      if (this.channel === "store") {
        if (version === this.current) return { kind: "storeAvailable" };
      } else if (newer(version, this.current)) {
        return this.channel === "portable"
          ? { kind: "portableAvailable", version }
          : { kind: "available", version, notes: null };
      }
      localStorage.removeItem(this.key);
    } catch {
      // Storage is optional. A live check still works.
    }
    return null;
  }

  save(status: UpdateStatus): void {
    const version =
      status.kind === "storeAvailable"
        ? this.current
        : status.kind === "available" || status.kind === "portableAvailable"
          ? status.version
          : null;
    try {
      if (version) localStorage.setItem(this.key, version);
      else localStorage.removeItem(this.key);
    } catch {
      // Storage failures must not invalidate a live result.
    }
  }
}
