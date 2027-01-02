import { beforeEach, expect, it, vi } from "vitest";

type Turn = (typeof import("../../src/ui/prompt-turn"))["promptTurn"];
let turn: Turn;

/** A new start of the app. */
beforeEach(async () => {
  vi.resetModules();
  turn = (await import("../../src/ui/prompt-turn")).promptTurn;
});

it("shows nothing before it is known whether the statistics question is due", () => {
  expect(turn.free("areas")).toBe(false);
  turn.settle(false);
  expect(turn.free("areas")).toBe(true);
});

it("gives the start to the statistics question when that is due", () => {
  turn.settle(true);
  expect(turn.free("usage")).toBe(true);
  expect(turn.free("areas")).toBe(false);
  // Answered, but the start is used up.
  turn.settle(false);
  expect(turn.free("themes")).toBe(false);
});

it("lets nothing follow the first one", () => {
  turn.settle(false);
  turn.take("areas");
  turn.take("find");
  turn.settle(true);
  expect(turn.free("areas")).toBe(true);
  expect(turn.holds("areas")).toBe(true);
  for (const other of ["usage", "find", "themes", "update"] as const) {
    expect(turn.free(other)).toBe(false);
    expect(turn.holds(other)).toBe(false);
  }
});
