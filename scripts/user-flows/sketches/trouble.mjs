// Sketches of the Windows file picker, for docs/user-flows/trouble.json.

const words = {
  "zh-CN": {
    openTitle: "打开",
    documents: "文档",
    fileName: "文件名",
    openButton: "打开",
    cancel: "取消",
  },
  "en-US": {
    openTitle: "Open",
    documents: "Documents",
    fileName: "File name",
    openButton: "Open",
    cancel: "Cancel",
  },
};

const bodies = {
  "trouble-file-picker": (t) => `
    <main class="folder">
      <header>${t.openTitle} · ${t.documents}</header>
      <table><tr><th>${t.name}</th><th>${t.type}</th></tr>
        <tr class="picked"><td>repair-notes.txt</td><td>${t.text}</td></tr>
        <tr><td>watch-list.txt</td><td>${t.text}</td></tr></table>
      <p>${t.fileName}: repair-notes.txt</p>
      <p><span class="button solid">${t.openButton}</span> <span class="button">${t.cancel}</span></p>
    </main>`,
};

export const sketches = { words, bodies };
