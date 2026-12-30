# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: frontend-tests\browser\check-repair.spec.mjs >> installing a recognition language in Repair updates the language list used by Home
- Location: frontend-tests\browser\check-repair.spec.mjs:177:1

# Error details

```
Error: expect(locator).toContainText(expected) failed

Locator: getByRole('dialog', { name: 'Check & Repair' })
Timeout: 5000ms
- Expected substring  -  1
+ Received string     + 53

- Check complete.
+
+       Check & Repair
+       
+         
+         
+                 
+                   
+                       Local translation
+                       
+                         
+                           Ready
+                           
+                         
+                         
+                       
+                     
+                       Text recognition
+                       
+                         
+                           Recognition language needed
+                           
+                         
+                         
+                       
+                     
+                       Hardware acceleration
+                       
+                         
+                           Ready
+                           
+                         
+                         
+                       
+                     
+                   
+                 
+         readerUnavailable
+         
+       
+       
+         
+           
+           
+           
+           
+           Install recognition language
+           
+           
+             Close
+           
+         
+       
+     

Call log:
  - Expect "toContainText" getByRole('dialog', { name: 'Check & Repair' }) with timeout 5000ms
  - waiting for getByRole('dialog', { name: 'Check & Repair' })
    14 × locator resolved to <dialog open="" class="feedback-dialog" aria-labelledby="repair-title">…</dialog>
       - unexpected value "
      Check & Repair
      
        
        
                
                  
                      Local translation
                      
                        
                          Ready
                          
                        
                        
                      
                    
                      Text recognition
                      
                        
                          Recognition language needed
                          
                        
                        
                      
                    
                      Hardware acceleration
                      
                        
                          Ready
                          
                        
                        
                      
                    
                  
                
        readerUnavailable
        
      
      
        
          
          
          
          
          Install recognition language
          
          
            Close
          
        
      
    "

```

```yaml
- dialog "Check & Repair":
  - banner:
    - heading "Check & Repair" [level=2]
  - term: Local translation
  - definition: Ready
  - term: Text recognition
  - definition: Recognition language needed
  - term: Hardware acceleration
  - definition: Ready
  - alert: readerUnavailable
  - contentinfo:
    - button "Install recognition language"
    - button "Close"
```

# Test source

```ts
  114 |     };
  115 |     window.repairActions = [];
  116 |     let attempts = 0;
  117 |     bridge.invoke = async (name, args) => {
  118 |       if (name === "automatic_profile") {
  119 |         if (args?.action === "download") {
  120 |           window.repairActions.push("install");
  121 |           if (++attempts === 1) throw new Error("offline");
  122 |           profile.canDownload = false;
  123 |         }
  124 |         return { ...profile };
  125 |       }
  126 |       if (name === "check_repair") {
  127 |         window.repairActions.push(args.allowDownload);
  128 |         return {
  129 |           translation: { state: "healthy" },
  130 |           acceleration: { state: profile.canDownload ? "notInstalled" : "healthy" },
  131 |           recognition: { state: "healthy" },
  132 |         };
  133 |       }
  134 |       return invoke(name, args);
  135 |     };
  136 |   });
  137 |   await page.getByRole("button", { name: "Settings", exact: true }).click();
  138 |   await page.getByRole("button", { name: "Engine", exact: true }).click();
  139 |   await page.getByRole("button", { name: "Check & Repair", exact: true }).click();
  140 |   const dialog = page.getByRole("dialog", { name: "Check & Repair" });
  141 |   const install = dialog.getByRole("button", { name: "Install acceleration (108 MiB)" });
  142 |   await expect(install).toBeVisible();
  143 |   await page.evaluate(() => window.TauriBridge.event.emit("ui-language-changed", "zh-CN"));
  144 |   const localized = page.getByRole("dialog", { name: "检查与修复" });
  145 |   const optional = localized.getByText("可选 · 尚未安装", { exact: true });
  146 |   const localizedInstall = localized.getByRole("button", { name: /安装加速组件/ });
  147 |   const ready = localized.getByText("已就绪", { exact: true }).first();
  148 |   await expect(localizedInstall).toBeVisible();
  149 |   await page.evaluate(() => document.fonts.ready);
  150 |   const statusBounds = await optional.boundingBox();
  151 |   const installBounds = await localizedInstall.boundingBox();
  152 |   const readyBounds = await ready.boundingBox();
  153 |   const centerY = ({ y, height }) => y + height / 2;
  154 |   expect(Math.abs(centerY(statusBounds) - centerY(installBounds))).toBeLessThanOrEqual(1);
  155 |   expect(statusBounds.x + statusBounds.width).toBeLessThan(installBounds.x);
  156 |   expect(
  157 |     Math.abs(installBounds.x + installBounds.width - readyBounds.x - readyBounds.width),
  158 |   ).toBeLessThanOrEqual(1);
  159 |   await page.evaluate(() => window.TauriBridge.event.emit("ui-language-changed", "en"));
  160 |   await expect(install).toBeVisible();
  161 |   expect(await page.evaluate(() => window.repairActions)).toEqual([false]);
  162 |   await install.click();
  163 |   await expect(dialog.getByRole("alert")).toContainText("installation did not finish");
  164 |   await install.click();
  165 |   await expect(install).toHaveCount(0);
  166 |   await expect(
  167 |     dialog.locator("dt").filter({ hasText: "Hardware acceleration" }).locator(".."),
  168 |   ).toContainText("Ready");
  169 |   expect(await page.evaluate(() => window.repairActions)).toEqual([
  170 |     false,
  171 |     "install",
  172 |     "install",
  173 |     false,
  174 |   ]);
  175 | });
  176 | 
  177 | test("installing a recognition language in Repair updates the language list used by Home", async ({
  178 |   page,
  179 | }) => {
  180 |   await page.goto("/");
  181 |   await page.waitForFunction(() => document.querySelector("meowcal-app")?.snapshot.busy === "idle");
  182 |   await page.evaluate(() => {
  183 |     const app = document.querySelector("meowcal-app");
  184 |     const settings = structuredClone(app.snapshot.settings);
  185 |     settings.sourceLanguage = "ko-KR";
  186 |     settings.translation.ocr.engine = "windows";
  187 |     app.controller.publish({ settings, ocrLanguages: new Set(["en-US"]) });
  188 |     const bridge = window.TauriBridge;
  189 |     const original = bridge.invoke.bind(bridge);
  190 |     bridge.isBrowserMode = () => false;
  191 |     let installed = false;
  192 |     bridge.invoke = async (name, args) => {
  193 |       if (name === "get_settings") return settings;
  194 |       if (name === "get_ocr_languages") return installed ? ["en-US", "ko-KR"] : ["en-US"];
  195 |       if (name === "install_ocr_language") {
  196 |         if (args.languageTag !== "ko-KR") throw new Error("Wrong language");
  197 |         installed = true;
  198 |         return;
  199 |       }
  200 |       if (name === "check_repair")
  201 |         return {
  202 |           translation: { state: "healthy" },
  203 |           acceleration: { state: "healthy" },
  204 |           recognition: { state: installed ? "healthy" : "needsLanguage" },
  205 |         };
  206 |       return original(name, args);
  207 |     };
  208 |   });
  209 |   await page.getByRole("button", { name: "Settings", exact: true }).click();
  210 |   await page.getByRole("button", { name: "Engine", exact: true }).click();
  211 |   await page.getByRole("button", { name: "Check & Repair", exact: true }).click();
  212 |   const dialog = page.getByRole("dialog", { name: "Check & Repair" });
  213 |   await dialog.getByRole("button", { name: "Install recognition language" }).click();
> 214 |   await expect(dialog).toContainText("Check complete.");
      |                        ^ Error: expect(locator).toContainText(expected) failed
  215 |   await dialog.getByRole("button", { name: "Close" }).click();
  216 |   await page.getByRole("button", { name: "Home", exact: true }).click();
  217 |   await expect
  218 |     .poll(() =>
  219 |       page.evaluate(() => document.querySelector("meowcal-app").snapshot.ocrLanguages.has("ko-KR")),
  220 |     )
  221 |     .toBe(true);
  222 |   await expect(page.getByRole("heading", { name: "Install the recognition language" })).toHaveCount(
  223 |     0,
  224 |   );
  225 | });
  226 | 
  227 | test("a failed repair says the next step and hands the problem to feedback", async ({ page }) => {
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
```