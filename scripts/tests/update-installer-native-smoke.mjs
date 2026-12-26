import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { expect } from "@playwright/test";
import { startAgain, windowState } from "./one-window-native-smoke.mjs";
import { signPackage } from "./update-package-fixture.mjs";

/** Serve one newer version. Its installer is a Windows tool that ends by itself. */
async function serveUpdate(port, version) {
  const installer = await readFile(join(process.env.SystemRoot, "System32", "where.exe"));
  const url = `http://127.0.0.1:${port}/setup.exe`;
  const release = { url, signature: signPackage(installer) };
  const feed = JSON.stringify({
    version,
    notes: "Update smoke",
    platforms: { "windows-aarch64": release, "windows-x86_64": release },
  });
  const server = createServer((request, response) =>
    response.end(request.url === "/latest.json" ? feed : installer),
  );
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return server;
}

/**
 * Windows refuses the installer first, and the app has to stay and say so. Then the
 * installer starts, which ends the app. `temp` is where the app writes the installer.
 */
export async function verifyUpdateInstaller(page, { app, start, output, port, temp, version }) {
  const refuse = (...rule) =>
    execFileSync("icacls.exe", [temp, ...rule], { stdio: ["ignore", "ignore", "inherit"] });
  const server = await serveUpdate(port, version);
  try {
    await page.evaluate(async () => {
      globalThis.__updaterSmokeFixture.live = true;
      await globalThis.document.querySelector("meowcal-app").controller.checkForUpdates();
    });
    const install = page.getByRole("button", { name: "下载并安装", exact: true });
    await expect(install).toBeEnabled();
    await expect(page.getByText(`有新版本 ${version}`)).toBeVisible();

    // Everyone, files only by inheritance, no execute.
    refuse("/deny", "*S-1-1-0:(OI)(CI)(X)");
    await install.click();
    const retry = page.getByRole("button", { name: "重试安装", exact: true });
    await expect(retry).toBeEnabled({ timeout: 60000 });
    await expect(page.getByText("安装程序启动失败")).toBeVisible();
    assert.deepEqual(await windowState(page), { visible: true, minimized: false });
    await page.screenshot({ path: join(output, "15-installer-refused.png") });
    await startAgain(start);
    assert.equal(app.exitCode, null, "The app must stay after a refused installer");

    refuse("/remove:d", "*S-1-1-0");
    const exited = once(app, "exit");
    await retry.click();
    const code = await Promise.race([
      exited.then(([value]) => value),
      delay(60000, "running", { ref: false }),
    ]);
    assert.equal(code, 0, "Starting the installer must end the app");
  } finally {
    server.close();
  }
}
