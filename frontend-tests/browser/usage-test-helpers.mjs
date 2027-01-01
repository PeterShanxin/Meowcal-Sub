import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defaultSettings } from "../../src/ui/settings-defaults.ts";
import { subtitleCatalog } from "../subtitle-catalog.ts";

export const body = JSON.stringify(
  JSON.parse(
    readFileSync(new URL("../../services/feedback/usage-example.v4.json", import.meta.url), "utf8"),
  ),
);

export async function capture(page, name) {
  const folder = process.env.MEOWCAL_USAGE_SCREENSHOTS;
  if (folder) {
    await page.screenshot({ path: join(folder, name + ".png"), animations: "disabled" });
  }
}

export async function open(
  page,
  {
    available = true,
    language = "en",
    setup = false,
    legacy = false,
    optedOut = false,
    compact = false,
    lastAreas = false,
    clipped = false,
    legacyReinvite = false,
    invitationSeen = false,
    family = defaultSettings.appearance.family,
  } = {},
) {
  await page.setViewportSize(compact ? { width: 560, height: 430 } : { width: 680, height: 500 });
  const settings = {
    ...defaultSettings,
    uiLanguage: language,
    appearance: { ...defaultSettings.appearance, family },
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
      content: ".usage-notice, .invite-card { max-height: 24px; overflow: hidden; }",
    });
    await style.evaluate((element) => (element.id = "usage-test-clipping"));
  }
  await page.evaluate(
    ({ available, body, setup, legacy, optedOut, lastAreas, legacyReinvite, invitationSeen }) => {
      // Use the real surfaces, but no native data, consent storage or network.
      document.querySelector("#browser-mode-indicator")?.remove();
      const bridge = window.TauriBridge;
      const invoke = bridge.invoke.bind(bridge);
      bridge.isBrowserMode = () => false;
      const state = (window.usageTest = {
        decisions: [],
        noticeReceipts: 0,
        inviteReceipts: 0,
        invitationSeen,
        wizardClose: null,
        fail: false,
        asked: optedOut,
        enabled: legacy && !optedOut,
        installation_consent: false,
        body,
      });
      bridge.invoke = async (method, args) => {
        if (method === "automatic_profile") return null;
        if (method === "close_engine_wizard") {
          state.wizardClose = args;
          return;
        }
        if (method === "usage_status") {
          const ask = available && !state.asked && args.prompt;
          return {
            available,
            ask,
            reinvite:
              available &&
              args.prompt &&
              legacyReinvite &&
              optedOut &&
              !state.enabled &&
              !state.invitationSeen,
            enabled: state.enabled,
            installation_consent: state.installation_consent,
          };
        }
        if (method === "usage_notice_shown") {
          state.noticeReceipts++;
          if (!state.asked) {
            state.asked = true;
            state.enabled = true;
            state.installation_consent = true;
          }
          return state.enabled && state.installation_consent;
        }
        if (method === "usage_reinvite_shown") {
          state.inviteReceipts++;
          if (!legacyReinvite || !optedOut || state.enabled || state.invitationSeen) return false;
          state.invitationSeen = true;
          return true;
        }
        if (method === "usage_preview") return available && state.enabled ? state.body : null;
        if (method === "usage_choose") {
          if (state.fail) throw new Error("Save failed");
          state.decisions.push(args.enabled);
          state.enabled = args.enabled;
          state.installation_consent = args.enabled;
          state.asked = true;
          state.invitationSeen = true;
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
        localStorage.setItem("meowcal.featureTour.findSubtitles.v1", "1");
        localStorage.setItem("meowcal.featureTour.subtitleAreas.v1", "1");
        document.querySelector("meowcal-app").controller.publish({
          engine: { phase: "ready" },
          lastAreas,
        });
      }
    },
    { available, body, setup, legacy, optedOut, lastAreas, legacyReinvite, invitationSeen },
  );
}

export const button = (page, name) => page.getByRole("button", { name, exact: true });
