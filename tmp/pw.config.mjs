import base from "../playwright.linux.config.mjs";
const channel = process.env.CH || undefined;
export default { ...base, testDir: "..", testMatch: (process.env.SPECS || "").split(" ").filter(Boolean), workers: 4, fullyParallel: true,
  outputDir: "../test-results/tmp", reporter: [["list"]], webServer: { ...base.webServer, cwd: new URL("..", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1") },
  use: { ...base.use, channel, trace: "off", screenshot: "only-on-failure" }, projects: [{ name: "desktop", use: { viewport: { width: 1280, height: 720 } } }] };
