import { expect, it, vi } from "vitest";
import {
  applyPackEvent,
  failureText,
  listenForRepairedPacks,
  packRows,
  stallText,
  transferText,
  type PackEvent,
} from "../../src/ui/recognition-packs";
import { defaultSettings } from "../../src/ui/settings-defaults";

it("keeps a damaged pack visible even if no current language recommends it", () => {
  const settings = structuredClone(defaultSettings);
  settings.sourceLanguage = "ru";
  const base = { size: 1000000, installed: false, license: "test" };
  const list = [
    { ...base, id: "old", tags: [] },
    { ...base, id: "unused", tags: [] },
    { ...base, id: "eslav", tags: ["ru", "uk"] },
    { ...base, id: "retired", tags: [], installed: true },
  ];
  const rows = packRows(list, new Map(), new Set(["old"]), settings, "en");
  expect(rows.map((r) => [r.id, r.status])).toEqual([
    ["eslav", "available"],
    ["old", "needsRepair"],
    ["retired", "installed"],
  ]);
  expect(rows[0].languages).toEqual(["Russian", "Ukrainian"]);
});

it("clears only the finished finding, including when the list is not mounted", async () => {
  const damagedPacks = new Set(["eslav", "th"]);
  const publish = vi.fn();
  const stop = vi.fn();
  const listen = vi.fn(
    async (_name: string, _handler: (event: { payload: PackEvent }) => void) => stop,
  );
  vi.stubGlobal("window", { TauriBridge: { event: { listen } } });
  try {
    const unlisten = await listenForRepairedPacks({
      current: () => ({ damagedPacks }),
      publish,
    });
    const send = listen.mock.calls[0][1];
    send({ payload: { id: "eslav", state: "cancelled" } });
    send({ payload: { id: "other", state: "finished" } });
    expect(publish).not.toHaveBeenCalled();
    send({ payload: { id: "eslav", state: "finished" } });
    expect(publish).toHaveBeenCalledWith({ damagedPacks: new Set(["th"]) });
    expect(damagedPacks.size).toBe(2);
    unlisten();
    expect(stop).toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("tracks download progress and lets failed downloads retry independently", () => {
  const id = "eslav";
  let state = applyPackEvent(new Map(), { id, state: "started" });
  state = applyPackEvent(state, {
    id,
    state: "progress",
    line: "Recognition pack: 42% (ETA: 12s)",
  });
  expect(state.get(id)).toMatchObject({
    kind: "downloading",
    transfer: { percent: 42, etaSeconds: 12 },
  });
  expect(transferText(10000000, { percent: 42, etaSeconds: 12 })).toContain("4.2 of 10.0 MB");
  expect(transferText(10000000, {})).toContain("Starting");
  expect(stallText({ note: "waiting" })).toContain("Waiting");
  expect(stallText({ note: "reconnecting" })).toContain("Reconnecting");
  expect(stallText({})).toBeNull();
  state = applyPackEvent(state, { id, state: "failed", error: "OCR_PACK_DAMAGED" });
  expect(state.get(id)).toMatchObject({ kind: "failed", retry: "install" });
  expect(failureText("OCR_PACK_DAMAGED")).toContain("verification");
  expect(failureText("ENGINE_DOWNLOAD_PAGE")).toContain("connection");
  expect(failureText("ENGINE_DISK_SPACE: the drive is full")).toContain("disk space");
  expect(failureText("OTHER")).toContain("Try again");
  expect(applyPackEvent(state, { id, state: "cancelled" }).size).toBe(0);
  expect(applyPackEvent(state, { id, state: "finished" }).size).toBe(0);
});
