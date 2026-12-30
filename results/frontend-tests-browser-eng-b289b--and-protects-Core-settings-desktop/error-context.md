# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: frontend-tests\browser\engine-folder.spec.mjs >> checking a disconnected drive leaves Choose folder available and protects Core settings
- Location: frontend-tests\browser\engine-folder.spec.mjs:153:1

# Error details

```
Error: expect(locator).toBeEnabled() failed

Locator: getByRole('button', { name: 'Remove', exact: true })
Expected: enabled
Timeout: 6500ms
Error: element(s) not found

Call log:
  - Expect "toBeEnabled" getByRole('button', { name: 'Remove', exact: true }) with timeout 6500ms
  - waiting for getByRole('button', { name: 'Remove', exact: true })

```

```yaml
- text: Meowcal Sub
- button "Feedback"
- text: Browser preview
- main "Settings":
  - heading "Settings" [level=1]
  - navigation "Settings sections":
    - button "General"
    - button "Translation"
    - button "Engine"
    - button "Privacy"
    - button "Logs"
    - button "Help"
    - button "About"
  - region "Engine":
    - strong: Translation engine
    - text: Ready
    - button "Test"
    - button "Check & Repair"
    - group:
      - strong:
        - text: CPU compatibility mode
        - button "About CPU compatibility mode"
      - text: Use only the CPU for translation and text detection
      - switch "CPU compatibility mode"
    - strong: Recognition languages
    - text: Built in · Chinese, Japanese and Latin scripts
    - strong: Russian
    - text: Available · 0.0 MB · test
    - button "Install"
- navigation "Main navigation":
  - button "Home"
  - button "Subtitle style"
  - button "Settings"
```

# Test source

```ts
  103 |         const invoke = window.TauriBridge.invoke;
  104 |         window.TauriBridge.invoke = async (name, args) => {
  105 |           if (name === "locate_engine_folder") return;
  106 |           if (name === "refresh_engine_status") return { phase: "ready", serviceRunning: true };
  107 |           return invoke(name, args);
  108 |         };
  109 |       });
  110 |       await choose.press("Enter");
  111 |       await expect(choose).toHaveCount(0);
  112 |       await expect(repair).toHaveCount(0);
  113 |       await expect(page.locator(".home-action")).toBeEnabled();
  114 |     });
  115 |   }
  116 | }
  117 | 
  118 | test("reopening Setup counts a model checked since the last visit", async ({ page }) => {
  119 |   await page.route("**/api/settings", (route) =>
  120 |     route.fulfill({ json: { ...defaultSettings, uiLanguage: "en" } }),
  121 |   );
  122 |   await page.route("**/api/subtitle-languages", (route) =>
  123 |     route.fulfill({ json: subtitleCatalog }),
  124 |   );
  125 |   await page.route("**/api/ocr/languages", (route) => route.fulfill({ json: ["en-US"] }));
  126 |   await page.goto("/wizard.html");
  127 |   const next = page.getByRole("button", { name: "Continue", exact: true });
  128 |   await next.click();
  129 |   await next.click();
  130 |   await expect(page.locator(".wizard-lead")).toContainText("1.13 GB");
  131 |   await page.evaluate(() => {
  132 |     const bridge = window.TauriBridge;
  133 |     bridge.isBrowserMode = () => false;
  134 |     const invoke = bridge.invoke.bind(bridge);
  135 |     window.modelBytes = 0;
  136 |     bridge.invoke = async (name, args) =>
  137 |       name === "wizard_downloads"
  138 |         ? { modelBytes: window.modelBytes, runtimeBundled: true }
  139 |         : invoke(name, args);
  140 |     return bridge.event.emit("wizard-reset", false);
  141 |   });
  142 |   await next.click();
  143 |   await next.click();
  144 |   await expect(page.locator(".wizard-lead")).toContainText("0 MB");
  145 |   await page.getByRole("button", { name: "Back", exact: true }).click();
  146 |   await page.evaluate(() => {
  147 |     window.modelBytes = 1_133_080_512;
  148 |   });
  149 |   await next.click();
  150 |   await expect(page.locator(".wizard-lead")).toContainText("1.13 GB");
  151 | });
  152 | 
  153 | test("checking a disconnected drive leaves Choose folder available and protects Core settings", async ({
  154 |   page,
  155 | }) => {
  156 |   let connected = false;
  157 |   await page.route("**/api/settings", (route) =>
  158 |     route.fulfill({ json: { ...defaultSettings, uiLanguage: "en" } }),
  159 |   );
  160 |   await page.route("**/api/subtitle-languages", (route) =>
  161 |     route.fulfill({ json: subtitleCatalog }),
  162 |   );
  163 |   await page.route("**/api/engine/{status,refresh}", (route) =>
  164 |     route.fulfill({
  165 |       json: connected ? { phase: "ready" } : { phase: "busy", searching: true, missingDrive: "D" },
  166 |     }),
  167 |   );
  168 |   await page.goto("/");
  169 |   await expect.soft(page.locator("#home-title")).toHaveText("Connect drive D:", { timeout: 1500 });
  170 |   await expect
  171 |     .soft(page.getByRole("button", { name: "Choose folder" }))
  172 |     .toBeEnabled({ timeout: 1000 });
  173 |   await expect.soft(page.getByText("Checking files…")).toBeVisible({ timeout: 1000 });
  174 |   await expect(page.getByRole("button", { name: /Repair \(/ })).toHaveCount(0);
  175 |   await page.evaluate(
  176 |     (id) => {
  177 |       const original = window.TauriBridge.invoke.bind(window.TauriBridge);
  178 |       window.TauriBridge.invoke = async (method, params) =>
  179 |         method === "get_recognition_packs"
  180 |           ? {
  181 |               packs: [
  182 |                 { id, tags: ["ru"], size: 1234, installed: window.installed, license: "test" },
  183 |               ],
  184 |             }
  185 |           : original(method, params);
  186 |     },
  187 |     subtitleCatalog.find((entry) => entry.tag === "ru").readers[0].id,
  188 |   );
  189 |   const button = (name) => page.getByRole("button", { name, exact: true });
  190 |   await button("Settings").click();
  191 |   await button("Translation").click();
  192 |   await expect
  193 |     .soft(page.getByRole("combobox", { name: /^Profile/ }))
  194 |     .toBeDisabled({ timeout: 1000 });
  195 |   await button("Engine").click();
  196 |   const cpu = page.getByRole("switch", { name: "CPU compatibility mode" });
  197 |   await expect.soft(cpu).toBeDisabled({ timeout: 1000 });
  198 |   await expect.soft(button("Check & Repair")).toBeDisabled({ timeout: 1000 });
  199 |   await expect.soft(button("Install")).toBeDisabled({ timeout: 1000 });
  200 |   await page.evaluate(() => (window.installed = true));
  201 |   connected = true;
  202 |   await expect(cpu).toBeEnabled();
> 203 |   await expect(button("Remove")).toBeEnabled({ timeout: 6500 });
      |                                  ^ Error: expect(locator).toBeEnabled() failed
  204 | });
  205 | 
```