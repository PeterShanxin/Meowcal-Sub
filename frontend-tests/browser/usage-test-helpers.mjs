import { join } from "node:path";
import { expect } from "@playwright/test";
import { defaultSettings } from "../../src/ui/settings-defaults.ts";
import { subtitleCatalog } from "../subtitle-catalog.ts";

export async function capture(page, name) {
  const folder = process.env.MEOWCAL_USAGE_SCREENSHOTS;
  if (folder) {
    await page.screenshot({ path: join(folder, name + ".png"), animations: "disabled" });
  }
}

/**
 * Opens Home, or Setup at its last step, for one kind of user. `earlier` is what a
 * previous version recorded: "off", "on" before 0.20.1, "counts" in it, or "lines" since; `seen` is
 * whether this one already asked.
 */
export async function open(
  page,
  {
    available = true,
    language = "en",
    setup = false,
    earlier = null,
    seen = false,
    translated = false,
    compact = false,
    lastAreas = false,
    clipped = false,
    family = defaultSettings.appearance.family,
    mode = defaultSettings.appearance.mode,
    appearance = {},
  } = {},
) {
  await page.setViewportSize(compact ? { width: 560, height: 430 } : { width: 680, height: 500 });
  const settings = {
    ...defaultSettings,
    uiLanguage: language,
    appearance: {
      ...defaultSettings.appearance,
      family,
      mode,
      theme:
        family === "classic" && mode === "light" ? "porcelain" : defaultSettings.appearance.theme,
      ...appearance,
    },
  };
  await page.route("**/api/capture-region", (route) => route.fulfill({ json: null }));
  await page.route("**/api/settings", (route) => route.fulfill({ json: settings }));
  await page.route("**/api/subtitle-languages", (route) =>
    route.fulfill({ json: subtitleCatalog }),
  );
  await page.route("**/api/ocr/languages", (route) =>
    route.fulfill({ json: ["zh-Hans-CN", "en-US"] }),
  );
  await page.route("**/api/engine/{status,refresh}", (route) =>
    route.fulfill({ json: { phase: "ready" } }),
  );
  // Prevent an initial Home mount from reading the browser stub before the
  // synthetic native ledger is installed, including when simulating another run.
  if (page.url() !== "about:blank")
    await page.evaluate(() => localStorage.removeItem("meowcal.setupAcknowledged"));
  await page.goto(setup ? "/wizard.html" : "/");
  if (setup) {
    await page.waitForFunction(() => document.querySelector("meowcal-setup")?.loading === false);
  } else {
    await page.waitForFunction(
      () => document.querySelector("meowcal-app")?.snapshot.busy === "idle",
    );
  }
  if (clipped) {
    const style = await page.addStyleTag({
      content: ".invite-card { max-height: 24px; overflow: hidden; }",
    });
    await style.evaluate((element) => (element.id = "usage-test-clipping"));
  }
  await page.evaluate(
    ({ available, setup, earlier, seen, lastAreas, translated }) => {
      // Use the real surfaces, but no native data, consent storage or network.
      document.querySelector("#browser-mode-indicator")?.remove();
      const bridge = window.TauriBridge;
      const invoke = bridge.invoke.bind(bridge);
      bridge.isBrowserMode = () => false;
      const state = (window.usageTest = {
        reads: 0,
        decisions: [],
        invitations: 0,
        wizardClose: null,
        fail: false,
        choice: earlier && earlier !== "off",
        installation_consent: earlier === "counts" || earlier === "lines",
        lines_consent: earlier === "lines",
        themes: [],
        seen,
      });
      // As `Ledger::asks` in usage/queue/ledger.rs.
      const asks = () =>
        available && !state.seen && (setup ? state.choice === null : state.choice !== true);
      bridge.invoke = async (method, args) => {
        if (method === "automatic_profile") return null;
        if (method === "close_engine_wizard") {
          state.wizardClose = args;
          return;
        }
        if (method === "usage_status") {
          state.reads++;
          return {
            available,
            ask: args.prompt && asks(),
            enabled: state.choice === true,
            installation_consent: state.installation_consent,
            lines_consent: state.lines_consent,
          };
        }
        if (method === "usage_invitation_shown") {
          state.invitations++;
          const asked = asks();
          state.seen = true;
          return asked;
        }
        if (method === "usage_theme") {
          state.themes.push(args.theme);
          return;
        }
        if (method === "usage_choose") {
          if (state.fail) throw new Error("Save failed");
          state.decisions.push(args.enabled);
          state.choice = state.installation_consent = state.lines_consent = args.enabled;
          state.seen = true;
          return;
        }
        return invoke(method, args);
      };
      if (setup) {
        const wizard = document.querySelector("meowcal-setup");
        wizard.sampleSource = "Welcome";
        wizard.sample = { translatedText: "欢迎", latencyMs: 580 };
        wizard.step = "ready";
      } else {
        localStorage.setItem("meowcal.setupAcknowledged", "true");
        if (translated) localStorage.setItem("meowcal.translatedOnce.v1", "1");
        else {
          localStorage.setItem("meowcal.featureTour.findSubtitles.v1", "1");
          localStorage.setItem("meowcal.featureTour.subtitleAreas.v1", "1");
        }
        document.querySelector("meowcal-app").controller.publish({
          engine: { phase: "ready" },
          lastAreas,
        });
      }
    },
    { available, setup, earlier, seen, lastAreas, translated },
  );
}

export const button = (page, name) => page.getByRole("button", { name, exact: true });

/** What the native side recorded so far. */
export const recorded = (page) =>
  page.evaluate(() => {
    const { decisions, invitations, choice } = window.usageTest;
    return { decisions, invitations, choice };
  });

/** Waits until Home knows whether to ask. */
export async function statusRead(page) {
  await expect.poll(() => page.evaluate(() => window.usageTest.reads)).toBeGreaterThan(0);
  await settle(page);
}

/** Lets a receipt be sent, when one would be. */
export const settle = (page) =>
  page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );

export async function openPrivacy(page, zh = false) {
  await button(page, zh ? "设置" : "Settings").click();
  await button(page, zh ? "隐私" : "Privacy").click();
}
