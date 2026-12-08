import { describe, expect, it } from "vitest";
import { messages } from "../../src/i18n";
import {
  allGreetings,
  greetingPool,
  homeGreeting,
  pickGreeting,
  rollGreeting,
} from "../../src/ui/home-greeting";

describe("home greeting", () => {
  it("offers the lines for the time of day before the ones for any time", () => {
    expect(greetingPool(2)[0]).toBe("Late night. One more episode?");
    expect(greetingPool(5)[0]).toBe("Good morning. A documentary, maybe?");
    expect(greetingPool(12)[0]).toBe("An episode goes well with lunch.");
    expect(greetingPool(15)[0]).toBe("Good afternoon. Something to wake you up?");
    expect(greetingPool(23)[0]).toBe("Good evening. What’s on tonight?");
    expect(greetingPool(23)).toContain("Popcorn ready?");
  });

  it("has a Chinese line for every greeting", () => {
    for (const line of allGreetings) expect(messages[line]?.["zh-CN"], line).toBeTruthy();
  });

  it("picks across the whole pool", () => {
    const pool = greetingPool(20);
    expect(pickGreeting(20, 0)).toBe(pool[0]);
    expect(pickGreeting(20, 0.9999)).toBe(pool.at(-1));
  });

  it("never rolls the line it is already showing", () => {
    const evening = new Date(2026, 0, 1, 20);
    rollGreeting(evening, 0);
    const shown = homeGreeting();
    for (const random of [0, 0.5, 0.9999]) {
      rollGreeting(evening, random);
      expect(homeGreeting()).not.toBe(shown);
      rollGreeting(evening, 0);
    }
  });
});
