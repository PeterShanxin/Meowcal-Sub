// Sketches of screens that belong to Windows or the Microsoft Store and cannot be
// captured by a script. They carry the real words but not the real design, and
// every one is labelled as a sketch.

const TEXT = {
  "zh-CN": {
    tag: "示意图",
    font: '"Microsoft YaHei UI", "Microsoft YaHei"',
    protectedTitle: "Windows 已保护你的电脑",
    protectedBody:
      "Microsoft Defender SmartScreen 阻止了无法识别的应用启动。运行此应用可能会导致你的电脑存在风险。",
    more: "更多信息",
    dont: "不运行",
    run: "仍要运行",
    app: "应用",
    publisher: "发布者",
    unknown: "未知发布者",
    store: "微软商店",
    get: "获取",
    tagline: "看外语视频，翻译屏幕上的字幕",
    free: "免费",
    shots: "应用截图",
    downloads: "下载",
    name: "名称",
    type: "类型",
    folder: "文件夹",
    program: "应用程序",
    text: "文本文档",
    tray: ["显示窗口", "选择区域", "设置", "退出"],
  },
  "en-US": {
    tag: "Sketch",
    font: '"Segoe UI"',
    protectedTitle: "Windows protected your PC",
    protectedBody:
      "Microsoft Defender SmartScreen prevented an unrecognized app from starting. Running this app might put your PC at risk.",
    more: "More info",
    dont: "Don’t run",
    run: "Run anyway",
    app: "App",
    publisher: "Publisher",
    unknown: "Unknown publisher",
    store: "Microsoft Store",
    get: "Get",
    tagline: "Translate on-screen subtitles as you watch",
    free: "Free",
    shots: "Screenshots",
    downloads: "Downloads",
    name: "Name",
    type: "Type",
    folder: "File folder",
    program: "Application",
    text: "Text document",
    tray: ["Show Window", "Select Area", "Settings", "Quit"],
  },
};

export const warning = (t, version, more) => `
  <main class="warning">
    <h1>${t.protectedTitle}</h1>
    <p>${t.protectedBody}</p>
    ${
      more
        ? `<dl><dt>${t.app}</dt><dd>Meowcal.Sub_${version}_x64-setup.exe</dd>
           <dt>${t.publisher}</dt><dd>${t.unknown}</dd></dl>`
        : `<p><u>${t.more}</u></p>`
    }
    <footer>${more ? `<span class="button">${t.run}</span>` : ""}<span class="button">${t.dont}</span></footer>
  </main>`;

/** The menu of the tray icon. */
export const trayMenu = (t) => `<ul>${t.tray.map((label) => `<li>${label}</li>`).join("")}</ul>`;

const bodies = {
  smartscreen: (t, version) => warning(t, version, false),
  "smartscreen-more": (t, version) => warning(t, version, true),
  store: (t) => `
    <main class="store">
      <header>${t.store}</header>
      <section><i class="logo"></i><div><h1>Meowcal Sub</h1><p>${t.tagline}</p>
        <p>${t.free}</p><span class="button solid">${t.get}</span></div></section>
      <h2>${t.shots}</h2><div class="shots"><i></i><i></i><i></i></div>
    </main>`,
  portable: (t, version) => `
    <main class="folder">
      <header>${t.downloads} › Meowcal.Sub_${version}_x64-portable</header>
      <table><tr><th>${t.name}</th><th>${t.type}</th></tr>
        <tr><td>core</td><td>${t.folder}</td></tr>
        <tr><td>LICENSE</td><td>${t.text}</td></tr>
        <tr class="picked"><td>Meowcal Sub.exe</td><td>${t.program}</td></tr></table>
    </main>`,
};

const STYLE = `
  * { box-sizing: border-box; margin: 0; }
  body { width: 680px; height: 500px; background: #dfe2e8; color: #20242c; display: grid; place-items: center; }
  .tag { position: absolute; top: 14px; right: 14px; padding: 3px 10px; border: 1px solid #20242c;
         border-radius: 4px; font-size: 13px; background: #fff; color: #20242c; }
  main { width: 560px; min-height: 372px; background: #fff; border: 1px solid #a9afba; padding: 34px 36px; position: relative; }
  h1 { font-size: 26px; font-weight: 600; line-height: 1.3; }
  p { margin-top: 14px; font-size: 16px; line-height: 1.6; }
  .button { display: inline-block; min-width: 110px; padding: 8px 18px; border: 1px solid currentColor; text-align: center; font-size: 15px; }
  .warning { background: #29486f; color: #fff; border-color: #29486f; }
  .warning footer { position: absolute; right: 36px; bottom: 30px; display: flex; gap: 12px; }
  dl { display: grid; grid-template-columns: 90px 1fr; gap: 6px 0; margin-top: 18px; font-size: 15px; }
  dd { margin: 0; }
  main > header { font-size: 14px; color: #555d6b; margin-bottom: 24px; }
  .store section { display: flex; gap: 24px; }
  .logo { width: 108px; height: 108px; border-radius: 20px; background: #c3cad6; flex: none; }
  .store p { margin-top: 6px; font-size: 15px; }
  .solid { background: #29486f; color: #fff; margin-top: 14px; }
  h2 { font-size: 15px; font-weight: 600; margin: 26px 0 10px; }
  .shots { display: flex; gap: 10px; }
  .shots i { flex: 1; height: 86px; background: #e6e9ee; }
  table { width: 100%; border-collapse: collapse; font-size: 15px; text-align: left; }
  th { font-weight: 400; color: #555d6b; }
  th, td { padding: 10px 12px; border-bottom: 1px solid #e3e6eb; }
  .picked { background: #dbe6f5; }
  .corner { display: flex; flex-direction: column; align-items: flex-end; justify-content: flex-end;
            padding: 0; background: #f3f5f8; }
  .corner ul { list-style: none; margin: 0 64px 10px 0; padding: 6px 0; width: 190px;
               background: #fff; border: 1px solid #a9afba; font-size: 15px; }
  .corner li { padding: 9px 18px; }
  .taskbar { display: flex; align-items: center; justify-content: flex-end; gap: 20px; width: 100%;
             height: 48px; padding: 0 20px; background: #d3d8e0; font-size: 14px; }
  .taskbar .logo { width: 22px; height: 22px; border-radius: 5px; background: #29486f; }`;

/** `sketches` holds the words, pictures and styles that only one flow needs. */
export function mockupHtml(id, locale, version, sketches = {}) {
  const text = { ...TEXT[locale], ...sketches.words?.[locale] };
  const body = sketches.bodies?.[id] ?? bodies[id];
  return `<!doctype html><html lang="${locale}"><meta charset="utf-8"><style>${STYLE}${sketches.style ?? ""}
    body { font-family: ${text.font}, sans-serif; }</style>
    ${body(text, version)}<span class="tag">${text.tag}</span></html>`;
}
