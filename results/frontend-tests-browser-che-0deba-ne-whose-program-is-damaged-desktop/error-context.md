# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: frontend-tests\browser\check-repair.spec.mjs >> one press on Home repairs an engine whose program is damaged
- Location: frontend-tests\browser\check-repair.spec.mjs:289:1

# Error details

```
Error: expect(locator).toHaveText(expected) failed

Locator:  locator('#home-description')
Expected: "Your settings are safe. Repair checks and restores the engine."
Received: "Couldn’t load settings. Check the app connection and try again."
Timeout:  5000ms

Call log:
  - Expect "toHaveText" locator('#home-description') with timeout 5000ms
  - waiting for locator('#home-description')
    14 × locator resolved to <p id="home-description" class="home-description">…</p>
       - unexpected value "Couldn’t load settings. Check the app connection and try again."

```

```yaml
- paragraph: Couldn’t load settings. Check the app connection and try again.
```

# Test source

```ts
  228 |   await page.goto("/");
  229 |   await page.waitForFunction(() => document.querySelector("meowcal-app")?.snapshot.busy === "idle");
  230 |   await page.evaluate(() => {
  231 |     const bridge = window.TauriBridge;
  232 |     const invoke = bridge.invoke.bind(bridge);
  233 |     bridge.isBrowserMode = () => false;
  234 |     window.previewed = [];
  235 |     const busy = "CORE_ASSETS_BUSY: another Core process is using the installation";
  236 |     const answers = [
  237 |       { translation: { state: "failed", detail: busy }, recognition: { state: "healthy" } },
  238 |       {
  239 |         translation: { state: "failed", detail: "ENGINE_START_FAILED: closed" },
  240 |         recognition: { state: "healthy" },
  241 |       },
  242 |       new Error("CORE_REQUEST_TIMEOUT: no answer"),
  243 |       {
  244 |         translation: { state: "failed", detail: "CORE_NOT_REGISTERED" },
  245 |         recognition: { state: "failed", detail: "CORE_NOT_REGISTERED" },
  246 |       },
  247 |     ];
  248 |     bridge.invoke = (method, params) => {
  249 |       if (method === "feedback_preview") {
  250 |         window.previewed.push(params.faultCode);
  251 |         return Promise.resolve(null);
  252 |       }
  253 |       if (method !== "check_repair") return invoke(method, params);
  254 |       const answer = answers.shift();
  255 |       return answer instanceof Error
  256 |         ? Promise.reject(answer)
  257 |         : Promise.resolve({ acceleration: { state: "unchecked" }, ...answer });
  258 |     };
  259 |   });
  260 |   await page.getByRole("button", { name: "Settings", exact: true }).click();
  261 |   await page.getByRole("button", { name: "Engine", exact: true }).click();
  262 |   await page.getByRole("button", { name: "Check & Repair", exact: true }).click();
  263 |   const dialog = page.getByRole("dialog", { name: "Check & Repair" });
  264 |   const again = dialog.getByRole("button", { name: "Try again" });
  265 |   await expect(dialog.getByRole("status")).toHaveText(
  266 |     "Another Meowcal app is using the engine. Close it or restart this PC.",
  267 |   );
  268 |   await again.click();
  269 |   const restart = "Restart this PC and check again. If it still fails, report the problem.";
  270 |   await expect(dialog.getByRole("status")).toHaveText(restart);
  271 |   // The check itself can fail too.
  272 |   await again.click();
  273 |   await expect(dialog.getByRole("alert")).toHaveText(restart);
  274 |   await again.click();
  275 |   await expect(dialog.getByRole("status")).toHaveText(
  276 |     "App files are missing or changed. Reinstall Meowcal Sub.",
  277 |   );
  278 |   // Another try cannot help, so the window leads to the installer.
  279 |   await expect(again).toHaveCount(0);
  280 |   await expect(dialog.getByRole("button", { name: "Download Meowcal Sub" })).toBeVisible();
  281 | 
  282 |   await page.evaluate(() => (window.previewed = []));
  283 |   await dialog.getByRole("button", { name: "Report this problem" }).click();
  284 |   await expect(dialog).toBeHidden();
  285 |   await expect(page.locator("meowcal-feedback .feedback-dialog")).toBeVisible();
  286 |   expect(await page.evaluate(() => window.previewed)).toEqual(["CORE_NOT_REGISTERED"]);
  287 | });
  288 | 
  289 | test("one press on Home repairs an engine whose program is damaged", async ({ page }) => {
  290 |   await page.goto("/");
  291 |   await page.waitForFunction(() => document.querySelector("meowcal-app")?.snapshot.busy === "idle");
  292 |   await page.evaluate(() => {
  293 |     const bridge = window.TauriBridge;
  294 |     const originalListen = bridge.event.listen.bind(bridge.event);
  295 |     const invoke = bridge.invoke.bind(bridge);
  296 |     bridge.isBrowserMode = () => false;
  297 |     bridge.event.listen = async (name, handler) => {
  298 |       if (name !== "repair-progress") return originalListen(name, handler);
  299 |       window.repairFrame = (payload) => handler({ payload });
  300 |       return () => {};
  301 |     };
  302 |     window.repairRequests = [];
  303 |     bridge.invoke = (method, params) => {
  304 |       if (method === "plugin:opener|open_url") {
  305 |         window.opened = params.url;
  306 |         return Promise.resolve();
  307 |       }
  308 |       if (method === "refresh_engine_status")
  309 |         return window.repaired
  310 |           ? Promise.resolve({ phase: "ready", serviceRunning: true })
  311 |           : Promise.reject("CORE_NOT_REGISTERED");
  312 |       if (method !== "check_repair") return invoke(method, params);
  313 |       window.repairRequests.push(params.allowDownload);
  314 |       return new Promise((resolve, reject) => {
  315 |         window.failRepair = reject;
  316 |         window.finishRepair = () => {
  317 |           window.repaired = true;
  318 |           resolve({
  319 |             translation: { state: "restored" },
  320 |             acceleration: { state: "notInstalled" },
  321 |             recognition: { state: "healthy" },
  322 |           });
  323 |         };
  324 |       });
  325 |     };
  326 |     document.querySelector("meowcal-app").controller.publish({ engine: { phase: "error" } });
  327 |   });
> 328 |   await expect(page.locator("#home-description")).toHaveText(
      |                                                   ^ Error: expect(locator).toHaveText(expected) failed
  329 |     "Your settings are safe. Repair checks and restores the engine.",
  330 |   );
  331 |   await page.getByRole("button", { name: "Check & Repair", exact: true }).click();
  332 |   const dialog = page.getByRole("dialog", { name: "Check & Repair" });
  333 |   await page.waitForFunction(() => typeof window.finishRepair === "function");
  334 |   await page.evaluate(() => window.repairFrame("Repair: program 62%"));
  335 |   await expect(dialog.getByRole("progressbar")).toHaveAttribute("value", "62");
  336 |   await expect(dialog).toContainText("Downloading engine…");
  337 | 
  338 |   await page.evaluate(() => window.failRepair("CORE_PROGRAM_READ_ONLY: denied (os error 5)"));
  339 |   await expect(dialog.getByRole("alert")).toContainText("Run the .exe installer");
  340 |   await expect(dialog.getByRole("button", { name: "Try again" })).toHaveCount(0);
  341 |   await dialog.getByRole("button", { name: "Download Meowcal Sub" }).click();
  342 |   await expect
  343 |     .poll(() => page.evaluate(() => window.opened))
  344 |     .toBe("https://meowcal.shanxin.dev/#download");
  345 |   await dialog.getByRole("button", { name: "Close" }).click();
  346 | 
  347 |   await page.evaluate(() => (window.finishRepair = undefined));
  348 |   await page.getByRole("button", { name: "Check & Repair", exact: true }).click();
  349 |   await page.waitForFunction(() => typeof window.finishRepair === "function");
  350 |   await page.evaluate(() => window.finishRepair());
  351 |   await expect(dialog).toContainText("Repaired");
  352 |   await dialog.getByRole("button", { name: "Close" }).click();
  353 |   await expect(page.getByRole("button", { name: "Check & Repair", exact: true })).toHaveCount(0);
  354 |   expect(await page.evaluate(() => window.repairRequests)).toEqual([false, false]);
  355 | });
  356 | 
```