// Sketches of installers, downloads and the Microsoft Store, for docs/user-flows/updates.json.

import { trayMenu, warning } from "../mockups.mjs";

/** The versions that the flow of an update goes from and to. */
export const UPDATE = { from: "0.18.0", to: "0.18.1" };

const windowsDialog = (title, body, buttons) => `
  <main class="dialog"><header>${title}</header>${body}
    <footer>${buttons.map((label) => `<span class="button">${label}</span>`).join("")}</footer></main>`;

const fileRows = (rows) =>
  rows.map(([name, type]) => `<tr><td>${name}</td><td>${type}</td></tr>`).join("");

const words = {
  "zh-CN": {
    release: "发行版",
    assets: "资源",
    setup: "Meowcal Sub 安装",
    installing: "正在安装",
    installingBody: "Meowcal Sub 正在安装，请稍候。",
    locked: "无法打开要写入的文件：",
    lockedHelp: "点击 [Abort] 停止安装，[Retry] 重新尝试写入文件，或者 [Ignore] 忽略这个文件。",
    lockedButtons: ["中止", "重试", "忽略"],
    remove: "你确定要卸载这个产品吗？",
    yes: "是",
    no: "否",
    account: "用户帐户控制",
    allow: "你要允许来自未知发布者的此应用对你的设备进行更改吗？",
    origin: "文件源",
    drive: "此计算机上的硬盘驱动器",
    browser: "下载记录",
    openFile: "打开文件",
    file: "文件",
    library: "应用程序扩展",
    update: "更新",
  },
  "en-US": {
    release: "Releases",
    assets: "Assets",
    setup: "Meowcal Sub Setup",
    installing: "Installing",
    installingBody: "Please wait while Meowcal Sub is being installed.",
    locked: "Error opening file for writing:",
    lockedHelp:
      "Click Abort to stop the installation, Retry to try again, or Ignore to skip this file.",
    lockedButtons: ["Abort", "Retry", "Ignore"],
    remove: "Are you sure you want to uninstall this product?",
    yes: "Yes",
    no: "No",
    account: "User Account Control",
    allow:
      "Do you want to allow this app from an unknown publisher to make changes to your device?",
    origin: "File origin",
    drive: "Hard drive on this computer",
    browser: "Downloads",
    openFile: "Open file",
    file: "File",
    library: "Application extension",
    update: "Update",
  },
};

const bodies = {
  "update-tray": (t) => `
    <main class="corner">
      ${trayMenu(t)}
      <div class="taskbar"><i class="logo"></i><span>20:24</span></div>
    </main>`,
  "update-release-page": (t) => `
    <main class="page">
      <header>github.com › PeterShanxin › Meowcal-Sub › ${t.release}</header>
      <h1>Meowcal Sub v${UPDATE.to}</h1>
      <p><u>简体中文</u></p>
      <p><b>Translation on the CPU uses less processor time.</b> This update brings Meowcal Core 0.3.6 …</p>
      <h2>Highlights</h2><p>Lighter CPU translation. …</p>
      <h2>${t.assets}</h2><p>Meowcal.Sub_${UPDATE.to}_x64-setup.exe</p>
    </main>`,
  "update-installer": (t) => `
    <main class="dialog"><header>${t.setup}</header>
      <h1>${t.installing}</h1><p>${t.installingBody}</p>
      <div class="bar"><i></i></div></main>`,
  "update-file-locked": (t) =>
    windowsDialog(
      t.setup,
      `<p>${t.locked}</p><p class="path">…\\Meowcal Sub\\resources\\core\\meowcal-core.exe</p>
       <p>${t.lockedHelp}</p>`,
      t.lockedButtons,
    ),
  "msi-remove": (t) => windowsDialog("Windows Installer", `<p>${t.remove}</p>`, [t.yes, t.no]),
  "msi-permission": (t) =>
    windowsDialog(
      t.account,
      `<h1>${t.allow}</h1>
       <dl><dt>${t.publisher}</dt><dd>${t.unknown}</dd><dt>${t.origin}</dt><dd>${t.drive}</dd></dl>`,
      [t.yes, t.no],
    ),
  "update-zip": (t) => `
    <main class="page">
      <header>${t.browser}</header>
      <h2>Meowcal.Sub_${UPDATE.to}_x64-portable.zip</h2>
      <div class="bar full"><i></i></div><p><u>${t.openFile}</u></p>
    </main>`,
  "update-folder": (t) => `
    <main class="folder">
      <header>${t.downloads} › Meowcal.Sub_${UPDATE.to}_x64-portable</header>
      <table><tr><th>${t.name}</th><th>${t.type}</th></tr>
        ${fileRows([
          ["licenses", t.folder],
          ["resources", t.folder],
          ["LICENSE", t.file],
        ])}
        <tr class="picked"><td>Meowcal Sub.exe</td><td>${t.program}</td></tr>
        ${fileRows([
          ["README.txt", t.text],
          ["vcruntime140.dll", t.library],
        ])}</table>
    </main>`,
  "update-zip-warning": (t, version) => warning(t, version, false),
  "update-store-page": (t) => `
    <main class="store">
      <header>${t.store}</header>
      <section><i class="logo"></i><div><h1>Meowcal Sub</h1><p>${t.tagline}</p>
        <p>${t.free}</p><span class="button solid">${t.update}</span></div></section>
      <h2>${t.shots}</h2><div class="shots"><i></i><i></i><i></i></div>
    </main>`,
};

const style = `
  .dialog > header { padding-bottom: 12px; border-bottom: 1px solid #e3e6eb; }
  .dialog footer { position: absolute; right: 36px; bottom: 30px; display: flex; gap: 12px; }
  .path { font-family: Consolas, monospace; font-size: 14px; }
  .bar { height: 18px; margin-top: 40px; border: 1px solid #a9afba; }
  .bar i { display: block; width: 62%; height: 100%; background: #29486f; }
  .bar.full { height: 6px; margin-top: 14px; }
  .bar.full i { width: 100%; }`;

export const sketches = { words, bodies, style };
