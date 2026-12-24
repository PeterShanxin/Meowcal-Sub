// Sketches of the desktop and the tray, for docs/user-flows/daily-use.json.

import { trayMenu } from "../mockups.mjs";

const words = {
  "zh-CN": {
    player: "视频播放器",
    trayTip: "Meowcal Sub · 妙影 - 点击显示",
  },
  "en-US": {
    player: "Video player",
    trayTip: "Meowcal Sub - Click to show",
  },
};

const bodies = {
  "daily-desktop": (t) => `
    <main class="desktop">
      <figure class="picked"><i class="logo"></i>Meowcal Sub</figure>
      <figure><i class="logo plain"></i>${t.player}</figure>
      <div class="taskbar"><span>20:00</span></div>
    </main>`,
  "daily-tray-menu": (t) => `
    <main class="corner">
      ${trayMenu(t)}
      <div class="taskbar"><i class="logo"></i><span>20:00</span></div>
    </main>`,
  "daily-two-copies": () => `
    <main class="desktop">
      <section class="window">Meowcal Sub</section>
      <section class="window second">Meowcal Sub</section>
      <div class="taskbar"><i class="logo"></i><i class="logo"></i><span>20:00</span></div>
    </main>`,
  "daily-in-tray": (t) => `
    <main class="corner">
      <p class="tip">${t.trayTip}</p>
      <div class="taskbar"><i class="logo"></i><span>22:40</span></div>
    </main>`,
};

const style = `
  .desktop { padding: 0; background: #c4cfdd; }
  .desktop figure { display: grid; justify-items: center; gap: 8px; width: 130px; margin: 22px 0 0 18px;
                    padding: 12px 6px; font-size: 14px; text-align: center; }
  .desktop .picked { background: #dbe6f5; }
  .desktop figure .logo { width: 56px; height: 56px; border-radius: 12px; background: #29486f; }
  .desktop figure .plain { background: #8b96a8; }
  .desktop .taskbar { position: absolute; bottom: 0; }
  .window { position: absolute; top: 36px; left: 40px; width: 330px; height: 210px; padding: 10px 14px;
            background: #fff; border: 1px solid #a9afba; font-size: 14px; }
  .window.second { top: 82px; left: 150px; box-shadow: 0 6px 18px #0003; }
  .tip { margin: 0 24px 10px 0; padding: 7px 12px; background: #fff; border: 1px solid #a9afba; font-size: 14px; }`;

export const sketches = { words, bodies, style };
