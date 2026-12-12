import { expect, test } from "@playwright/test";
import { subtitleCatalog } from "../subtitle-catalog.ts";

async function openPacks(page) {
  const catalog = structuredClone(subtitleCatalog);
  const reader = catalog.find((l) => l.tag === "ru").readers[0];
  const pack = {
    id: reader.id,
    size: reader.size,
    installed: false,
    tags: ["ru"],
    license: "Apache-2.0",
  };
  const settings = { uiLanguage: "en", sourceLanguage: "ru", targetLanguage: "en-US" };
  await page.route("**/api/settings", (route) => route.fulfill({ json: settings }));
  await page.route("**/api/subtitle-languages", (route) => route.fulfill({ json: catalog }));
  await page.route("**/api/engine/{status,refresh}", (route) =>
    route.fulfill({ json: { phase: "ready" } }),
  );
  await page.goto("/");
  await expect(page.locator(".language-source")).toBeEnabled();
  await page.evaluate((pack) => {
    const bridge = window.TauriBridge;
    const original = bridge.invoke.bind(bridge);
    bridge.isBrowserMode = () => false;
    localStorage.setItem("meowcal.readerHint.ru", "1");
    let cancel;
    let attempts = 0;
    bridge.invoke = async (method, params) => {
      if (method === "get_recognition_packs") return { packs: [pack], installing: null };
      if (method === "check_repair") {
        window.repairDownload = params.allowDownload;
        return {
          translation: { state: "healthy" },
          recognition: { state: "healthy" },
          acceleration: { state: "healthy" },
          recognitionPacks: [
            {
              id: pack.id,
              tags: pack.tags,
              state: params.allowDownload ? "restored" : "needsDownload",
            },
          ],
        };
      }
      if (method === "cancel_recognition_pack") {
        cancel("PACK_INSTALL_CANCELLED");
        return true;
      }
      if (method === "remove_recognition_pack") {
        pack.installed = false;
        return;
      }
      if (method === "install_recognition_pack") {
        if (params.id !== pack.id) throw Error("Wrong pack");
        attempts++;
        if (attempts === 1) {
          await bridge.event.emit("recognition-pack", {
            id: pack.id,
            state: "progress",
            line: "Recognition pack: 42% (ETA: 12s)",
          });
          return new Promise((_, reject) => {
            cancel = reject;
          });
        }
        if (attempts === 2) throw "ENGINE_DOWNLOAD_REQUEST";
        pack.installed = true;
        await bridge.event.emit("recognition-pack", { id: pack.id, state: "finished" });
        return;
      }
      return original(method, params);
    };
  }, pack);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Engine and updates" }).click();
  const list = page.locator("meowcal-recognition-packs");
  await expect(list).toContainText("Russian");
  return list;
}

test("a dismissed reader remains available for install, cancel, retry and removal", async ({
  page,
}) => {
  const list = await openPacks(page);
  async function capture(state) {
    for (const locale of ["zh-CN", "en"]) {
      await page.evaluate(
        (locale) => window.TauriBridge.event.emit("ui-language-changed", locale),
        locale,
      );
      await expect(list).toContainText(locale === "en" ? "Recognition languages" : "识别语言");
      await expect(list).not.toContainText(/Recommended for|In our tests|推荐用于|在我们的测试中/);
      await test.info().attach(state + "-" + locale, {
        body: await list.locator("..").screenshot({ animations: "disabled" }),
        contentType: "image/png",
      });
    }
  }
  const click = (name) => list.getByRole("button", { name, exact: true }).click();

  await capture("idle");
  await click("Install");
  await expect(list.locator("progress")).toHaveAttribute("value", "42");
  await expect(list).toContainText("About 12 sec left");
  await capture("downloading");
  await click("Cancel");
  await click("Install");
  await expect(list.getByRole("alert")).toContainText("Check your connection");
  await capture("failed");
  await click("Try again");
  await expect(list).toContainText("Installed");
  await capture("installed");
  await click("Remove");
  await expect(list.getByRole("button", { name: "Install", exact: true })).toBeEnabled();
  await expect(list).toContainText("Available");
});

test("an inactive damaged pack and a healthy active reader stay separate", async ({ page }) => {
  const list = await openPacks(page);
  await page.getByRole("button", { name: "Check & Repair", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Check & Repair" });
  await expect(dialog.locator(".list-row").filter({ hasText: "Text recognition" })).toContainText(
    "Ready",
  );
  await expect(dialog.locator(".list-row").filter({ hasText: "Russian" })).toContainText(
    "Download needed",
  );
  await expect(list).toContainText("Needs repair");
  await dialog.getByRole("button", { name: "Download needed files" }).click();
  await expect(dialog).toContainText("Repaired");
  expect(await page.evaluate(() => window.repairDownload)).toBe(true);
});

test("automatic acceleration keeps both actions clear of the label at laptop width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 680, height: 500 });
  await openPacks(page);
  await page.evaluate(() => {
    const app = document.querySelector("meowcal-app");
    const settings = structuredClone(app.snapshot.settings);
    settings.translation.localEngine.cpuOnly = false;
    app.controller.publish({
      settings,
      automatic: {
        canCalibrate: true,
        canDownload: true,
        downloadBytes: 112588240,
        selected: "cpu",
      },
    });
  });
  const row = page.locator(".list-row").filter({ hasText: "Automatic acceleration" });
  await expect(row.getByRole("button")).toHaveCount(2);
  await page.evaluate(() => document.fonts.ready);
  expect(
    await row.evaluate((element) => {
      const title = element.querySelector("strong");
      const actions = element.querySelector(".row-end");
      return title.scrollWidth <= title.clientWidth && actions.scrollWidth <= actions.clientWidth;
    }),
  ).toBe(true);
});

test("pack findings survive navigation and a completed repair clears them", async ({ page }) => {
  const list = await openPacks(page);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Home").click();
  await expect(list).toHaveCount(0);
  await page.evaluate(() => document.querySelector("meowcal-app").openRepair());
  const dialog = page.getByRole("dialog", { name: "Check & Repair" });
  await expect(dialog).toContainText("Download needed");
  await dialog.getByRole("button", { name: "Close" }).click();
  await button("Settings").click();
  await button("Engine and updates").click();
  await expect(list).toContainText("Needs repair");
  await button("General").click();
  await expect(list).toHaveCount(0);
  await button("Engine and updates").click();
  await expect(list).toContainText("Needs repair");
  await button("Check & Repair").click();
  await dialog.getByRole("button", { name: "Download needed files" }).click();
  await expect(dialog).toContainText("Repaired");
  await dialog.getByRole("button", { name: "Close" }).click();
  await button("General").click();
  await button("Engine and updates").click();
  await expect(list).toContainText("Available");
  await expect(list).not.toContainText("Needs repair");
});
