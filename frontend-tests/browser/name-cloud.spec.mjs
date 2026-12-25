import { expect, test } from "@playwright/test";
import { defaultSettings } from "../../src/ui/settings-defaults.ts";

const presets = [
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-6-luna",
    models: ["gpt-6-luna", "gpt-6.1-terra"],
  },
  {
    id: "anthropic",
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-haiku-5-5",
    models: ["claude-haiku-5-5"],
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    defaultModel: "deepseek-flash",
    models: ["deepseek-flash"],
  },
  { id: "custom", label: "Custom", baseUrl: "", defaultModel: "", models: [] },
];

async function open(page) {
  let stored = structuredClone(defaultSettings);
  await page.route("**/api/ocr/languages", (route) => route.fulfill({ json: ["en-US"] }));
  await page.route("**/api/engine/status", (route) => route.fulfill({ json: { phase: "ready" } }));
  await page.route("**/api/settings", (route) => {
    if (route.request().method() === "POST") stored = route.request().postDataJSON();
    return route.fulfill({ json: stored });
  });
  await page.goto("/");
  await page.waitForFunction(() => document.querySelector("meowcal-app")?.snapshot.busy === "idle");
  await page.evaluate((presets) => {
    // The real settings page with a stand-in for the native key store.
    const bridge = window.TauriBridge;
    const invoke = bridge.invoke.bind(bridge);
    bridge.isBrowserMode = () => false;
    const state = (window.nameCloudTest = { keys: {}, calls: [], check: "ok", failClear: false });
    bridge.invoke = async (method, args) => {
      if (method === "automatic_profile") return null;
      if (!method.startsWith("name_cloud_")) return invoke(method, args);
      state.calls.push([method, args]);
      if (method === "name_cloud_presets") return presets;
      // Like the native store, a custom key belongs to one address.
      const slot = args?.provider === "custom" ? `custom|${args.baseUrl}` : args?.provider;
      if (method === "name_cloud_key_status") return Boolean(state.keys[slot]);
      if (method === "name_cloud_key_save") state.keys[slot] = args.key;
      if (method === "name_cloud_key_clear") {
        if (state.failClear) throw new Error("Credential Manager refused");
        delete state.keys[slot];
      }
      if (method === "name_cloud_check") return state.check;
    };
  }, presets);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Translation", exact: true }).click();
  return () => stored;
}

test("cloud name detection keeps the key out of settings and checks it", async ({ page }) => {
  const stored = await open(page);
  const cloud = page.getByRole("switch", { name: /Improve name recognition with cloud AI/ });
  await expect(cloud).not.toBeChecked();
  await expect(
    page.getByText(/With a saved key, sends recent text to your provider/),
  ).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Provider" })).toHaveCount(0);

  await cloud.check();
  await expect.poll(() => stored().translation.nameCloud.enabled).toBe(true);
  const model = page.getByRole("combobox", { name: "Model" });
  await expect(model).toHaveAttribute("placeholder", "gpt-6-luna");
  // The provider rows join the Names group, under the switch that shows them.
  await expect(
    page.locator(".list").filter({ has: cloud }).getByRole("combobox", { name: "Provider" }),
  ).toBeVisible();
  const check = page.getByRole("button", { name: "Check", exact: true });
  await expect(check).toHaveCount(0);

  const key = page.getByRole("textbox", { name: "API key" });
  await key.fill("sk-test-key");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved on this PC")).toBeVisible();
  expect(JSON.stringify(stored())).not.toContain("sk-test-key");

  await check.click();
  await expect(page.getByRole("status")).toHaveText(
    "Connected. Names will be checked in the cloud.",
  );
  await page.evaluate(() => (window.nameCloudTest.check = "refused"));
  await check.click();
  await expect(page.getByRole("status")).toHaveText("The provider refused the key or the model.");

  await page.getByRole("combobox", { name: "Provider" }).selectOption("deepseek");
  await expect.poll(() => stored().translation.nameCloud.provider).toBe("deepseek");
  await expect(page.getByRole("textbox", { name: "API key" })).toBeEditable();
  await expect(model).toHaveAttribute("placeholder", "deepseek-flash");
  await page.getByRole("textbox", { name: "API key" }).fill("sk-not-saved");

  // A key typed but not saved stays with the provider it was typed for.
  await page.getByRole("combobox", { name: "Provider" }).selectOption("anthropic");
  await expect(model).toHaveAttribute("placeholder", "claude-haiku-5-5");
  await expect(page.getByRole("textbox", { name: "API key" })).toHaveValue("");

  await page.getByRole("combobox", { name: "Provider" }).selectOption("custom");
  const address = page.getByRole("textbox", { name: "Address" });
  await address.fill("https://llm.example.com/v1");
  await address.blur();
  await expect
    .poll(() => stored().translation.nameCloud.baseUrl)
    .toBe("https://llm.example.com/v1");
  await page.getByRole("textbox", { name: "API key" }).fill("sk-custom-key");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved on this PC")).toBeVisible();

  // A key saved for one address is not offered to another.
  await address.fill("https://other.example.com/v1");
  await address.blur();
  await expect(page.getByRole("textbox", { name: "API key" })).toBeEditable();

  await page.getByRole("combobox", { name: "Provider" }).selectOption("openai");
  // A removal the key store refuses says so on the saved-key row.
  await page.evaluate(() => (window.nameCloudTest.failClear = true));
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Couldn’t remove the key from this PC.");
  await expect(page.getByText("Saved on this PC")).toBeVisible();
  await page.evaluate(() => (window.nameCloudTest.failClear = false));
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "API key" })).toBeEditable();
  expect(await page.evaluate(() => window.nameCloudTest.keys)).toEqual({
    "custom|https://llm.example.com/v1": "sk-custom-key",
  });

  await cloud.uncheck();
  await expect(page.getByRole("combobox", { name: "Provider" })).toHaveCount(0);
  await page.getByRole("switch", { name: /^Keep names consistent/ }).uncheck();
  await expect(cloud).toHaveCount(0);
});

test("cloud AI explains a missing key only after the store answers", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const bridge = window.TauriBridge;
    const invoke = bridge.invoke;
    bridge.invoke = (method, args) =>
      method === "name_cloud_key_status"
        ? new Promise((resolve) => (window.answerKey = resolve))
        : invoke(method, args);
  });
  await page.getByRole("switch", { name: /Improve name/ }).check();
  const input = page.locator("#name-cloud-key");
  await expect(input).toBeDisabled();
  await expect(input).toHaveAccessibleDescription("");
  await page.evaluate(() => window.answerKey(false));
  await expect(input).toHaveAccessibleDescription(/Cloud AI is inactive.*API key/);
  await expect(page.getByText(/While on, recent text/)).toHaveCount(0);
});

for (const selector of ["#name-cloud-key", ".name-cloud-key button"]) {
  test(selector + " explains a missing custom address", async ({ page }) => {
    await open(page);
    await page.getByRole("switch", { name: /Improve name/ }).check();
    await page.getByRole("combobox", { name: "Provider" }).selectOption("custom");
    const control = page.locator(selector);
    await expect(control).toBeDisabled();
    await expect(control).toHaveAccessibleDescription(/address.*API key/);
  });
}
