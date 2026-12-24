// Sketches of the Windows permission question, for docs/user-flows/settings.json.

const words = {
  "zh-CN": {
    consent: "用户帐户控制",
    consentQuestion: "你要允许此应用对你的设备进行更改吗？",
    verified: "已验证的发布者",
    yes: "是",
    no: "否",
  },
  "en-US": {
    consent: "User Account Control",
    consentQuestion: "Do you want to allow this app to make changes to your device?",
    verified: "Verified publisher",
    yes: "Yes",
    no: "No",
  },
};

const bodies = {
  "settings-uac": (t) => `
    <main class="consent">
      <header>${t.consent}</header>
      <h1>${t.consentQuestion}</h1>
      <p><b>Windows PowerShell</b></p>
      <p>${t.verified}: Microsoft Windows</p>
      <footer><span class="button">${t.yes}</span><span class="button">${t.no}</span></footer>
    </main>`,
};

const style = `
  .consent footer { position: absolute; inset: auto 36px 30px; display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }`;

export const sketches = { words, bodies, style };
