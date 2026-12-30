# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: frontend-tests\browser\smoke.spec.mjs >> normal setup presents one private HY-MT engine without infrastructure choices
- Location: frontend-tests\browser\smoke.spec.mjs:127:1

# Error details

```
Test timeout of 30000ms exceeded.
```

```
Error: locator.click: Test timeout of 30000ms exceeded.
Call log:
  - waiting for getByLabel(/Automatically check for updates/i)
    - locator resolved to <input role="switch" class="switch" type="checkbox"/>
  - attempting click action
    2 × waiting for element to be visible, enabled and stable
      - element is not stable
    - retrying click action
    - waiting 20ms
    - waiting for element to be visible, enabled and stable
    - element is not stable
  2 × retrying click action
      - waiting 100ms
      - waiting for element to be visible, enabled and stable
      - element is not enabled
  49 × retrying click action
       - waiting 500ms
       - waiting for element to be visible, enabled and stable
       - element is not enabled
  - retrying click action
    - waiting 500ms
    - waiting for element to be visible, enabled and stable

```

# Page snapshot

```yaml
- generic [ref=e3]:
  - generic [ref=e5]:
    - generic [ref=e6]: Meowcal Sub
    - generic [ref=e12]:
      - button "Feedback" [ref=e13] [cursor=pointer]
      - generic "Capture, translation, and native windows require the Windows app.": Browser preview
  - main "Settings" [ref=e17]:
    - generic [ref=e18]:
      - heading "Settings" [active] [level=1] [ref=e20]
      - navigation "Settings sections" [ref=e22]:
        - button "General" [ref=e23] [cursor=pointer]
        - button "Translation" [ref=e25] [cursor=pointer]
        - button "Engine" [ref=e27] [cursor=pointer]
        - button "Privacy" [ref=e29] [cursor=pointer]
        - button "Logs" [ref=e31] [cursor=pointer]
        - button "Help" [ref=e33] [cursor=pointer]
        - button "About" [ref=e35] [cursor=pointer]
      - region "About" [ref=e37]:
        - paragraph [ref=e38]: Couldn’t load settings. Check the app connection and try again.
        - generic [ref=e39]:
          - generic [ref=e40]:
            - generic [ref=e41]:
              - heading "Meowcal Sub" [level=2] [ref=e47]
              - generic [ref=e48]: Version unavailable
            - link "Meowcal Sub on GitHub" [ref=e50] [cursor=pointer]:
              - /url: https://github.com/PeterShanxin/Meowcal-Sub
              - text: GitHub ↗
          - heading "Updates" [level=2] [ref=e51]
          - generic [ref=e52]:
            - generic [ref=e53]:
              - generic [ref=e54]:
                - strong [ref=e55]: Updates
                - generic [ref=e56]: Updating is handled by the installed app, not the browser preview.
              - button "Unavailable here" [disabled] [ref=e57]
            - group [ref=e61]:
              - generic [ref=e62]:
                - generic [ref=e63]:
                  - strong [ref=e64]: Automatically check for updates
                  - generic [ref=e65]: Once a day, including in the system tray
                - switch "Automatically check for updates Once a day, including in the system tray" [checked] [disabled] [ref=e66]
          - heading "Help and terms" [level=2] [ref=e67]
          - generic [ref=e68]:
            - button [ref=e69] [cursor=pointer]:
              - strong [ref=e70]: Send feedback
            - group [ref=e73]:
              - strong [ref=e75] [cursor=pointer]: Translation model terms
  - navigation "Main navigation" [ref=e78]:
    - generic [ref=e79]:
      - button "Home" [ref=e80] [cursor=pointer]
      - button "Subtitle style" [ref=e84] [cursor=pointer]
      - button "Settings" [ref=e89] [cursor=pointer]
  - alert [ref=e94]:
    - generic [ref=e97]: Couldn’t load settings. Check the app connection and try again.
    - button "Try again" [ref=e98] [cursor=pointer]
```

# Test source

```ts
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
  107 |   const display = await request.get(`${backendOrigin}/api/display-context`);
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
> 172 |   await autoCheckInput.click();
      |                        ^ Error: locator.click: Test timeout of 30000ms exceeded.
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
  208 | 
  209 | test("guided engine setup has one install action and no infrastructure choices", async ({
  210 |   page,
  211 | }) => {
  212 |   await page.setViewportSize({ width: 680, height: 500 });
  213 |   await page.route("**/api/subtitle-languages", (route) =>
  214 |     route.fulfill({ json: subtitleCatalog }),
  215 |   );
  216 |   await page.goto("/wizard.html");
  217 | 
  218 |   await expect(page.getByRole("heading", { name: "Welcome to Meowcal Sub" })).toBeVisible();
  219 |   await expect(page.getByRole("button", { name: /Continue/ })).toBeVisible();
  220 |   await expect(page.locator("body")).not.toContainText(
  221 |     /\b(?:Foundry|endpoint|port|model ID|cache directory)\b|llama\.cpp/i,
  222 |   );
  223 |   await expect(page.locator(".step-dots i")).toHaveCount(5);
  224 |   await expect(page.getByText("Step 1 of 5")).toBeVisible();
  225 |   await expect(page.getByRole("heading", { name: "Welcome to Meowcal Sub" })).toBeFocused();
  226 | 
  227 |   await page.getByRole("button", { name: /Continue/ }).click();
  228 |   await expect(page.getByRole("heading", { name: "Choose your languages" })).toBeFocused();
  229 |   await expect(page.getByRole("button", { name: /^Original subtitles/ })).toBeVisible();
  230 |   await expect(page.getByRole("button", { name: /^Translate into/ })).toBeVisible();
  231 |   await page.getByRole("button", { name: "Back", exact: true }).click();
  232 |   await expect(page.getByRole("heading", { name: "Welcome to Meowcal Sub" })).toBeFocused();
  233 |   await page.getByRole("button", { name: /Continue/ }).click();
  234 |   await page.getByRole("button", { name: /^Original subtitles/ }).click();
  235 |   await page.getByRole("option", { name: "Japanese", exact: true }).click();
  236 |   await page.getByRole("button", { name: /Continue/ }).click();
  237 |   await expect(page.getByRole("heading", { name: "Review the downloads" })).toBeVisible();
  238 |   await expect(page.getByRole("list", { name: "Downloads" })).toContainText("AI translation model");
  239 |   const consent = page.getByRole("checkbox", { name: /I agree to the model license/ });
  240 |   await expect(consent).not.toBeChecked();
  241 |   await expect(page.getByText(/Not affiliated with/)).toBeVisible();
  242 |   const contact = page.getByRole("link", { name: "Shanxin Li (@PeterShanxin)" });
  243 |   await expect(contact).toBeVisible();
  244 |   await expect(contact).toHaveAttribute("href", "https://github.com/PeterShanxin");
  245 |   await expect(contact).toHaveAttribute("target", "_blank");
  246 |   const terms = page.locator(".model-license summary");
  247 |   const restrictions = page.getByText(/The model license excludes use/);
  248 |   await expect(terms).toHaveText("Model license and usage terms");
  249 |   await expect(terms).toBeInViewport({ ratio: 1 });
  250 |   await expect(consent).toBeInViewport({ ratio: 1 });
  251 |   await expect(restrictions).toBeHidden();
  252 |   await terms.focus();
  253 |   await page.keyboard.press("Enter");
  254 |   await expect(restrictions).toBeVisible();
  255 |   await expect(page.locator('a[href^="mailto:"]')).toHaveCount(0);
  256 |   await expect(page.getByLabel("Tencent HY Community License Agreement")).toContainText(
  257 |     "ACCEPTABLE USE POLICY",
  258 |   );
  259 |   await page.keyboard.press("Enter");
  260 |   await expect(restrictions).toBeHidden();
  261 |   // Exercise the UI gate without downloading a model or accepting terms for a real user.
  262 |   const prepare = page.getByRole("button", { name: "Install", exact: true });
  263 |   await expect(prepare).toBeDisabled();
  264 |   await consent.check();
  265 |   await expect(prepare).toBeEnabled();
  266 |   await consent.uncheck();
  267 |   await expect(prepare).toBeDisabled();
  268 | });
  269 | 
```