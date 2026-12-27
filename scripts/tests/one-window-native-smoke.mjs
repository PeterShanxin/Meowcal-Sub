import assert from "node:assert/strict";
import { once } from "node:events";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { expect } from "@playwright/test";

export const windowState = (page) =>
  page.evaluate(async () => {
    const window = globalThis.__TAURI__.window.getCurrentWindow();
    return { visible: await window.isVisible(), minimized: await window.isMinimized() };
  });

const windowDoes = (page, action) =>
  page.evaluate((name) => globalThis.__TAURI__.window.getCurrentWindow()[name](), action);

/** Start the native app while it runs. The second one hands over and exits. */
export async function startAgain(start) {
  const second = start();
  const exited = once(second, "exit");
  const code = await Promise.race([
    exited.then(([value]) => value),
    delay(20000, "running", { ref: false }),
  ]);
  if (code === "running") second.kill();
  assert.equal(code, 0, "A second start must hand over and exit");
}

/** Close, minimize and start the native app again. `start` launches its executable. */
export async function verifyOneWindow(page, start, output) {
  const becomes = (visible, minimized) =>
    expect.poll(() => windowState(page), { timeout: 15000 }).toEqual({ visible, minimized });

  const notice = page.getByRole("dialog", { name: "妙影会留在后台" });
  await windowDoes(page, "close");
  await expect(notice).toBeVisible();
  await becomes(true, false);
  await page.screenshot({ path: join(output, "12-first-close.png") });
  await notice.getByRole("button", { name: "留在后台" }).click();
  await becomes(false, false);

  await startAgain(start);
  await becomes(true, false);
  await windowDoes(page, "minimize");
  await becomes(true, true);
  await startAgain(start);
  await becomes(true, false);

  await windowDoes(page, "close");
  await becomes(false, false);
  await expect(notice).toBeHidden();
  await startAgain(start);
  await becomes(true, false);
}
