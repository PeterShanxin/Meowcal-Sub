// Runs inside a page of the app and reports what a person could make out on it:
// the controls, the text, and where the keyboard is. It changes nothing.

export function readScreen() {
  /* global document, window, NodeFilter, getComputedStyle, innerWidth, innerHeight */
  const CONTROL =
    'a[href],button,input,select,textarea,summary,[role="button"],[role="option"],[role="switch"],[role="tab"],[role="menuitem"],[role="combobox"],[tabindex]:not([tabindex="-1"])';
  const tidy = (text) => (text ?? "").replace(/\s+/g, " ").trim();
  const inside = (box) =>
    box.width > 1 &&
    box.height > 1 &&
    box.right > 0 &&
    box.bottom > 0 &&
    box.left < innerWidth &&
    box.top < innerHeight;
  const shown = (element) =>
    element.checkVisibility({ opacityProperty: true, visibilityProperty: true });

  // A point of the element that a click would really reach.
  const reach = (element) => {
    const box = element.getBoundingClientRect();
    if (!inside(box) || !shown(element)) return null;
    for (const [across, down] of [
      [0.5, 0.5],
      [0.2, 0.5],
      [0.8, 0.5],
      [0.5, 0.2],
      [0.5, 0.8],
    ]) {
      const x = box.left + box.width * across;
      const y = box.top + box.height * down;
      const hit = document.elementFromPoint(x, y);
      if (hit && (element.contains(hit) || hit.closest("label")?.control === element))
        return { x: Math.round(x), y: Math.round(y) };
    }
    return null;
  };
  const rect = (box) => ({
    x: Math.round(box.left),
    y: Math.round(box.top),
    width: Math.round(box.width),
    height: Math.round(box.height),
  });
  const byIds = (ids) =>
    tidy(
      ids
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent)
        .join(" "),
    );
  const nameOf = (element) =>
    tidy(element.getAttribute("aria-label")) ||
    byIds(element.getAttribute("aria-labelledby") ?? "") ||
    tidy([...(element.labels ?? [])].map((label) => label.textContent).join(" ")) ||
    tidy(element.innerText) ||
    tidy(element.title) ||
    tidy(element.placeholder);

  const elements = new Set(document.querySelectorAll(CONTROL));
  // Something that only looks clickable is a place where people click too.
  for (const element of document.querySelectorAll("body *"))
    if (
      getComputedStyle(element).cursor === "pointer" &&
      !element.parentElement.closest(CONTROL) &&
      getComputedStyle(element.parentElement).cursor !== "pointer"
    )
      elements.add(element);

  const counts = new Map();
  const targets = [];
  for (const element of elements) {
    if (element.closest("[inert]")) continue;
    const at = reach(element);
    if (!at) continue;
    const role =
      element.getAttribute("role") ??
      { A: "link", SUMMARY: "disclosure", SELECT: "list", TEXTAREA: "text field" }[
        element.tagName
      ] ??
      (element.tagName === "INPUT"
        ? { checkbox: "checkbox", radio: "radio button", range: "slider" }[element.type]
        : undefined) ??
      { BUTTON: "button", INPUT: "text field" }[element.tagName] ??
      "unmarked";
    const name = nameOf(element).slice(0, 80);
    const same = `${role}|${name}`;
    counts.set(same, (counts.get(same) ?? -1) + 1);
    targets.push({
      role,
      name,
      nth: counts.get(same),
      at,
      box: rect(element.getBoundingClientRect()),
      disabled: element.disabled === true,
      // It says that it is not available, and a press can still say why.
      unavailable: element.getAttribute("aria-disabled") === "true" || undefined,
      description: byIds(element.getAttribute("aria-describedby") ?? "") || undefined,
      checked: element.checked ?? (element.getAttribute("aria-checked") === "true" || undefined),
      expanded: element.getAttribute("aria-expanded") ?? undefined,
      value: /text field|combobox/.test(role) ? element.value : undefined,
      focused: element === document.activeElement || undefined,
      ring: element.matches(":focus-visible") || undefined,
      main: element.matches(".primary-button") || undefined,
    });
  }

  // Text, one entry for each block, with the part of it that is on screen.
  const blocks = new Map();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!tidy(node.data) || !node.parentElement || !shown(node.parentElement)) continue;
    let block = node.parentElement;
    while (getComputedStyle(block).display.startsWith("inline") && block.parentElement)
      block = block.parentElement;
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    if (!inside(box)) continue;
    const middle = document.elementFromPoint(
      Math.min(innerWidth - 1, Math.max(0, box.left + box.width / 2)),
      Math.min(innerHeight - 1, Math.max(0, box.top + box.height / 2)),
    );
    if (!middle || !(block.contains(middle) || middle.contains(block))) continue;
    const entry = blocks.get(block) ?? { text: "", box: null };
    entry.text = tidy(`${entry.text} ${node.data}`);
    entry.box = entry.box
      ? {
          left: Math.min(entry.box.left, box.left),
          top: Math.min(entry.box.top, box.top),
          right: Math.max(entry.box.right, box.right),
          bottom: Math.max(entry.box.bottom, box.bottom),
        }
      : { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
    blocks.set(block, entry);
  }
  const texts = [...blocks].map(([block, { text, box }]) => ({
    text,
    heading: Boolean(block.closest("h1,h2,h3")),
    control: Boolean(block.closest(CONTROL)),
    box: rect({ ...box, width: box.right - box.left, height: box.bottom - box.top }),
  }));

  const scrollers = [...document.querySelectorAll("body *")].filter(
    (element) =>
      element.scrollHeight > element.clientHeight + 4 &&
      /auto|scroll/.test(getComputedStyle(element).overflowY) &&
      shown(element),
  );
  // What a hand can take hold of besides controls: the user's areas and their
  // translations, and the box in the selector.
  const held = (kind, selector) =>
    [...document.querySelectorAll(selector)]
      .map((element) => ({ kind, box: rect(element.getBoundingClientRect()) }))
      .filter(({ box }) => box.width > 1 && box.height > 1);
  const frames = "#capture-frames.visible:not(.exiting)";
  const grips = [
    ...held("plate", ".subtitle-container.visible .plate-card"),
    ...held(
      "frame",
      `${frames}[data-all] .capture-frame, ${frames} .capture-frame:is([data-main], [data-linked], [data-origin="drawn"])`,
    ),
    ...held("box", ".selection-box.has-selection"),
  ];

  const heading = ["dialog[open] h2", "h1"]
    .flatMap((selector) => [...document.querySelectorAll(selector)])
    .find((element) => shown(element) && inside(element.getBoundingClientRect()));
  const drawn = document.querySelector("#selection-box.has-selection");
  return {
    drawn: drawn ? rect(drawn.getBoundingClientRect()) : null,
    heading: tidy(heading?.textContent),
    state: document.querySelector("#translation-island")?.dataset.state ?? "",
    phase: document.body.dataset.phase ?? "",
    targets,
    texts,
    grips,
    drawing: Boolean(document.querySelector("#area-draw:not([hidden])")),
    popup: Boolean(document.querySelector('dialog[open], [aria-expanded="true"], :popover-open')),
    scroll: scrollers.map((element) => Math.round(element.scrollTop)),
    canScroll: {
      up: scrollers.some((element) => element.scrollTop > 2),
      down: scrollers.some(
        (element) => element.scrollTop + element.clientHeight < element.scrollHeight - 4,
      ),
    },
  };
}

/** Runs in every page before the app. Hands native calls to the desktop. */
export function installNativeSide({ version, storage }) {
  const listeners = new Map();
  if (window.top === window)
    for (const [key, value] of Object.entries(storage))
      if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, value);
  Math.random = () => 0.5;
  const control = (action) => () => window.nativeWindow(action);
  const native = {
    isMaximized: control("isMaximized"),
    minimize: control("minimize"),
    toggleMaximize: control("toggleMaximize"),
    close: control("close"),
    hide: control("hide"),
    setFocus: async () => {},
    setBackgroundColor: async () => {},
    scaleFactor: async () => 1,
    innerPosition: async () => ({ x: 0, y: 0 }),
  };
  // A link opens the user's browser, which is not on this desktop.
  document.addEventListener(
    "click",
    (event) => {
      if (event.target.closest?.('a[href^="http"]')) event.preventDefault();
    },
    true,
  );
  window.nativeEvent = (name, payload) => {
    for (const callback of listeners.get(name) ?? []) callback({ payload });
  };
  window.__TAURI__ = {
    core: {
      invoke: async (command, args) => {
        const { value, error } = await window.nativeCommand(command, args ?? {});
        if (error !== undefined) throw error;
        return value;
      },
    },
    app: {
      getIdentifier: async () => "com.meowcal.sub",
      getVersion: async () => version,
    },
    event: {
      listen: async (name, callback) => {
        listeners.set(name, [...(listeners.get(name) ?? []), callback]);
        return () => {
          listeners.set(
            name,
            listeners.get(name).filter((other) => other !== callback),
          );
        };
      },
      emit: (name, payload) => window.nativeBroadcast(name, payload),
    },
    window: { getCurrentWindow: () => native, cursorPosition: () => window.nativeCursor() },
    webview: { getCurrentWebview: () => native },
  };
}
