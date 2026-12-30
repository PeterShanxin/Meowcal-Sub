# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: frontend-tests\browser\smoke.spec.mjs >> guided engine setup has one install action and no infrastructure choices
- Location: frontend-tests\browser\smoke.spec.mjs:209:1

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: getByRole('button', { name: /Continue/ })
Expected: visible
Timeout: 5000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" getByRole('button', { name: /Continue/ }) with timeout 5000ms
  - waiting for getByRole('button', { name: /Continue/ })

```

```yaml
- text: Meowcal Sub Setup Browser preview
- heading "Welcome to Meowcal Sub" [level=1]
- paragraph: Meowcal Sub reads subtitles on your screen and translates them on this PC.
- list:
  - listitem:
    - strong: Choose your languages
    - text: The language you watch and the one you read.
  - listitem:
    - strong: Review the downloads
    - text: Each item and its size, before anything downloads.
  - listitem:
    - strong: Install and test
    - text: Setup checks the engine with a sample translation.
- alert: Couldn’t load settings. Check the app connection and try again.
- contentinfo "Step 1 of 5":
  - button "Cancel"
  - text: Step 1 of 5
  - button "Try again"
```

# Test source

```ts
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
> 219 |   await expect(page.getByRole("button", { name: /Continue/ })).toBeVisible();
      |                                                                ^ Error: expect(locator).toBeVisible() failed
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