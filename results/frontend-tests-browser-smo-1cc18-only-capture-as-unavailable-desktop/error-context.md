# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: frontend-tests\browser\smoke.spec.mjs >> browser mode reports Tauri-only capture as unavailable
- Location: frontend-tests\browser\smoke.spec.mjs:106:1

# Error details

```
Error: apiRequestContext.get: connect ECONNREFUSED 127.0.0.1:9
Call log:
  - → GET http://127.0.0.1:9/api/display-context
    - user-agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.8154.6 Safari/537.36
    - accept: */*
    - accept-encoding: gzip,deflate,br

```

# Test source

```ts
  7   |   await page.goto("/");
  8   |   await page.waitForFunction(() => customElements.get("meowcal-titlebar"));
  9   |   for (const [identifier, expected] of [
  10  |     ["com.meowcal.sub", "Meowcal Sub"],
  11  |     ["com.meowcal.sub.dev", "Meowcal Sub - Dev"],
  12  |     ["com.meowcal.sub.store", "Meowcal Sub"],
  13  |     ["com.meowcal.sub.store.dev", "Meowcal Sub - Dev"],
  14  |   ]) {
  15  |     await page.evaluate((profile) => {
  16  |       window.TauriBridge.appIdentifier = async () => profile;
  17  |       document.querySelector('[data-testid="profile-titlebar"]')?.remove();
  18  |       const titlebar = document.createElement("meowcal-titlebar");
  19  |       titlebar.dataset.testid = "profile-titlebar";
  20  |       document.body.append(titlebar);
  21  |     }, identifier);
  22  |     await expect(page.getByTestId("profile-titlebar").locator(".titlebar-identity")).toHaveText(
  23  |       expected,
  24  |     );
  25  |   }
  26  | });
  27  | 
  28  | test("status notices do not intercept the primary action in a compact window", async ({ page }) => {
  29  |   await page.setViewportSize({ width: 544, height: 400 });
  30  |   await page.goto("/");
  31  |   await page.waitForFunction(() => document.querySelector("meowcal-app")?.snapshot.busy === "idle");
  32  |   await page.evaluate(() => {
  33  |     const app = document.querySelector("meowcal-app");
  34  |     app.snapshot = {
  35  |       ...app.snapshot,
  36  |       engine: { phase: "ready" },
  37  |       settings: { ...app.snapshot.settings, findSubtitles: false },
  38  |       ocrLanguages: new Set([app.snapshot.settings.sourceLanguage]),
  39  |       region: { x: 10, y: 10, width: 200, height: 50 },
  40  |       notice: "Subtitle area selected",
  41  |     };
  42  |   });
  43  |   await expect(page.locator(".toast.notice")).toContainText("Subtitle area selected");
  44  |   await page
  45  |     .getByRole("button", { name: "Select subtitle area", exact: true })
  46  |     .click({ trial: true });
  47  | });
  48  | 
  49  | test("browser bridge reads backend health, settings, and readiness", async ({ page, request }) => {
  50  |   const pageErrors = [];
  51  |   page.on("pageerror", (error) => pageErrors.push(error.message));
  52  | 
  53  |   await page.goto("/");
  54  |   await expect(page.locator("#browser-mode-indicator")).toBeVisible();
  55  | 
  56  |   const healthResponse = await request.get(`${backendOrigin}/api/health`);
  57  |   expect(healthResponse.ok()).toBe(true);
  58  |   await expect(healthResponse.json()).resolves.toMatchObject({
  59  |     status: "ok",
  60  |     browserMode: true,
  61  |   });
  62  | 
  63  |   const flow = await page.evaluate(async () => {
  64  |     const settings = await window.TauriBridge.invoke("get_settings");
  65  |     const diagnostics = await window.TauriBridge.invoke("get_translation_diagnostics");
  66  | 
  67  |     return {
  68  |       browserMode: window.TauriBridge.isBrowserMode(),
  69  |       settings,
  70  |       diagnostics,
  71  |     };
  72  |   });
  73  | 
  74  |   expect(flow.browserMode).toBe(true);
  75  |   expect(flow.settings).toEqual(
  76  |     expect.objectContaining({
  77  |       sourceLanguage: expect.any(String),
  78  |       targetLanguage: expect.any(String),
  79  |     }),
  80  |   );
  81  |   expect(flow.diagnostics).toEqual(
  82  |     expect.objectContaining({
  83  |       backends: expect.any(Array),
  84  |     }),
  85  |   );
  86  |   expect(pageErrors).toEqual([]);
  87  | });
  88  | 
  89  | test("offline browser explains how to check the desktop app", async ({ page }) => {
  90  |   await page.route("**/api/engine/status", (route) => route.abort());
  91  |   await page.goto("/");
  92  |   await expect(
  93  |     page.getByRole("button", { name: "Backend unavailable", exact: true }),
  94  |   ).toBeDisabled();
  95  | 
  96  |   await page.getByRole("button", { name: "Settings" }).click();
  97  |   await page.getByRole("button", { name: "Engine", exact: true }).click();
  98  |   const engine = page.locator(".list-row", { hasText: "Translation engine" });
  99  |   await expect(engine).toContainText("Backend offline");
  100 |   await engine.getByRole("button", { name: "Check & Repair" }).click();
  101 |   await expect(page.getByRole("dialog")).toContainText(
  102 |     "Open the desktop app to check this device.",
  103 |   );
  104 | });
  105 | 
  106 | test("browser mode reports Tauri-only capture as unavailable", async ({ request }) => {
> 107 |   const display = await request.get(`${backendOrigin}/api/display-context`);
      |                                 ^ Error: apiRequestContext.get: connect ECONNREFUSED 127.0.0.1:9
  108 |   expect(display.status()).toBe(501);
  109 |   await expect(display.json()).resolves.toMatchObject({ browserMode: true });
  110 | });
  111 | 
  112 | test("browser mode refuses native translation exit", async ({ page, request }) => {
  113 |   const response = await request.post(`${backendOrigin}/api/translation/exit`);
  114 |   expect(response.status()).toBe(501);
  115 |   await expect(response.json()).resolves.toMatchObject({ browserMode: true });
  116 |   await page.goto("/");
  117 |   const error = await page.evaluate(async () => {
  118 |     try {
  119 |       await window.TauriBridge.invoke("exit_translation");
  120 |     } catch (reason) {
  121 |       return reason.message;
  122 |     }
  123 |   });
  124 |   expect(error).toContain("Translation control requires Tauri runtime");
  125 | });
  126 | 
  127 | test("normal setup presents one private HY-MT engine without infrastructure choices", async ({
  128 |   page,
  129 | }) => {
  130 |   await page.goto("/");
  131 |   await expect(page).toHaveTitle("Meowcal Sub");
  132 |   await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
  133 |   await expect(page.getByRole("button", { name: /^Original subtitles/ })).toBeVisible();
  134 |   await expect(page.locator("body")).not.toContainText("Foundry Local");
  135 |   await expect(page.locator("body")).not.toContainText("Passthrough");
  136 |   await expect(page.locator("body")).not.toContainText("translateLocally");
  137 |   await expect(page.locator("body")).not.toContainText("Model ID");
  138 |   await expect(page.locator("body")).not.toContainText("endpoint");
  139 | 
  140 |   await page.getByRole("button", { name: "Settings" }).click();
  141 |   await expect(page.getByText("Keep running in the tray")).toHaveCount(0);
  142 |   await expect(page.getByText("Start with Windows")).toHaveCount(0);
  143 |   await page.getByRole("button", { name: "About", exact: true }).click();
  144 |   await expect(page.getByRole("button", { name: "About", exact: true })).toHaveAttribute(
  145 |     "aria-current",
  146 |     "page",
  147 |   );
  148 |   await expect(page.getByRole("heading", { name: "Meowcal Sub", level: 2 })).toBeVisible();
  149 |   await expect(page.getByRole("link", { name: "Meowcal Sub on GitHub" })).toHaveAttribute(
  150 |     "href",
  151 |     "https://github.com/PeterShanxin/Meowcal-Sub",
  152 |   );
  153 |   await expect(page.getByText(/Not affiliated with/)).toBeHidden();
  154 |   const modelTerms = page.locator(".about-terms summary");
  155 |   await expect(page.getByText(/The model license excludes use/)).toBeHidden();
  156 |   await modelTerms.click();
  157 |   await expect(page.getByRole("link", { name: "Shanxin Li (@PeterShanxin)" })).toBeVisible();
  158 |   await expect(page.getByText(/Not affiliated with/)).toBeVisible();
  159 |   await expect(page.getByLabel("Tencent HY Community License Agreement")).toBeVisible();
  160 |   await modelTerms.click();
  161 |   await page.getByRole("button", { name: "Home", exact: true }).click();
  162 |   await page.getByRole("button", { name: "Settings", exact: true }).click();
  163 |   await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeFocused();
  164 |   await expect(page.getByRole("button", { name: "About", exact: true })).toHaveAttribute(
  165 |     "aria-current",
  166 |     "page",
  167 |   );
  168 |   await expect(page.getByRole("heading", { name: "Updates", level: 2 })).toBeVisible();
  169 |   const autoCheckInput = page.getByLabel(/Automatically check for updates/i);
  170 |   await expect(autoCheckInput).toBeVisible();
  171 |   await expect(autoCheckInput).toBeChecked();
  172 |   await autoCheckInput.click();
  173 |   await expect(autoCheckInput).not.toBeChecked();
  174 |   await autoCheckInput.click();
  175 |   await expect(autoCheckInput).toBeChecked();
  176 |   // The saves run one after the other. Leaving the page before the last one keeps the switch off for later tests.
  177 |   await page.waitForFunction(
  178 |     () => document.querySelector("meowcal-app").snapshot.settingsSave.kind === "idle",
  179 |   );
  180 | 
  181 |   // Settings nav indicator appears when update is available and clears when not
  182 |   await expect(
  183 |     page.getByRole("navigation", { name: "Main navigation" }).locator(".nav-indicator"),
  184 |   ).toHaveCount(0);
  185 |   await page.evaluate(() => {
  186 |     const app = document.querySelector("meowcal-app");
  187 |     app.controller.publish({
  188 |       update: { kind: "available", version: "0.6.10", notes: "New fixes" },
  189 |     });
  190 |   });
  191 |   await expect(
  192 |     page.getByRole("navigation", { name: "Main navigation" }).locator(".nav-indicator"),
  193 |   ).toBeVisible();
  194 |   await page.evaluate(() => {
  195 |     const app = document.querySelector("meowcal-app");
  196 |     app.controller.publish({ update: { kind: "upToDate" } });
  197 |   });
  198 |   await expect(
  199 |     page.getByRole("navigation", { name: "Main navigation" }).locator(".nav-indicator"),
  200 |   ).toHaveCount(0);
  201 | 
  202 |   await page.goto("/wizard.html");
  203 |   await expect(page.getByRole("heading", { name: "Welcome to Meowcal Sub" })).toBeVisible();
  204 |   await expect(page.locator("body")).not.toContainText("Foundry");
  205 |   await expect(page.locator("body")).not.toContainText("winget");
  206 |   await expect(page.locator("body")).not.toContainText("Model ID");
  207 | });
```