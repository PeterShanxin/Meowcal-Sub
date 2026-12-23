import { downloadBytes, planLocal } from "../engine/local-models.js";
import { LANGUAGES, guessLanguage, preferredFrame, toLanguage } from "./choices.js";

const $ = (id) => document.getElementById(id);
const text = (key, ...values) => chrome.i18n.getMessage(key.replaceAll("-", "_"), values);
const CONTENT_FILES = ["content/captions.js", "content/overlay.js", "content/session.js"];
const MODEL_HOST = { origins: ["https://storage.googleapis.com/*"] };
const hasBuiltin = "Translator" in globalThis;

let tabId;
let frame;

const field = (name) => $("settings").elements[name];

async function inFrame(func, ...args) {
  const target = { tabId, frameIds: [frame.frameId] };
  const [{ result }] = await chrome.scripting.executeScript({ target, func, args });
  return result;
}

function showBlocked(reason) {
  $("blocked-title").textContent = text(`${reason}_title`);
  $("blocked-detail").textContent = text(`${reason}_detail`);
  $("desktop").hidden = ["protected", "no-access"].includes(reason);
  $("blocked").hidden = false;
}

function fillLanguages(select, chosen) {
  const options = LANGUAGES.map((code) => new Option(text(`language_${code}`), code));
  if (!chosen) options.unshift(new Option(text("language_choose"), ""));
  select.replaceChildren(...options);
  select.value = chosen ?? "";
}

function choice() {
  return {
    engine: field("engine").value,
    source: $("source").value,
    target: $("target").value,
  };
}

function refresh() {
  const { source, target } = choice();
  const plan = planLocal(source, target);
  $("local-label").textContent = plan
    ? text("engine_local_size", String(Math.round(downloadBytes(plan) / 1e6)))
    : text("engine_local");
  $("toggle").textContent = text(frame.active ? "stop" : "start");
  $("toggle").disabled = !frame.active && !plan;
  showProblem(source && source === target ? "same-language" : "");
}

function showProblem(code) {
  $("problem").textContent = code && text(code);
  $("problem").hidden = !code;
}

class StartError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

async function ensureEngine() {
  if (await chrome.offscreen.hasDocument()) return;
  await chrome.offscreen.createDocument({
    url: "offscreen/offscreen.html",
    reasons: ["WORKERS"],
    justification: "Translates subtitles on this device",
  });
}

/** The browser only downloads its language pack after a click, so the popup has to ask for it. */
async function downloadBuiltin({ source, target }) {
  const languages = { sourceLanguage: source, targetLanguage: target };
  if ((await Translator.availability(languages)) === "unavailable") {
    throw new StartError("pair-unavailable");
  }
  const translator = await Translator.create({
    ...languages,
    monitor: (progress) =>
      progress.addEventListener("downloadprogress", ({ loaded }) => {
        $("progress").hidden = false;
        $("progress").value = loaded;
      }),
  });
  translator.destroy();
}

async function start() {
  const chosen = choice();
  if (chosen.engine === "builtin") {
    await downloadBuiltin(chosen);
  } else if (!(await chrome.permissions.request(MODEL_HOST))) {
    throw new StartError("download-not-allowed");
  }
  await ensureEngine();
  const { label, language } = frame.captions[$("caption").selectedIndex];
  const options = { ...chosen, look: field("look").value, caption: { label, language } };
  if (!(await inFrame((value) => globalThis.meowcalSession?.start(value), options))) {
    throw new StartError("page-changed");
  }
}

async function save() {
  const { engine, target } = choice();
  await chrome.storage.local.set({ engine, target, look: field("look").value });
}

async function toggle(event) {
  event.preventDefault();
  if (frame.active) {
    await inFrame(() => globalThis.meowcalSession.stop());
    window.close();
    return;
  }
  showProblem("");
  $("toggle").disabled = true;
  $("toggle").textContent = text("keep-open");
  save();
  try {
    await start();
    window.close();
  } catch (error) {
    $("progress").hidden = true;
    refresh();
    showProblem(error instanceof StartError ? error.code : "start-failed");
  }
}

async function suggestSource(caption) {
  if (caption.language) return toLanguage(caption.language);
  return guessLanguage(caption.sample, await chrome.i18n.detectLanguage(caption.sample));
}

async function openSettings() {
  const saved = await chrome.storage.local.get(["engine", "target", "look"]);
  const { active } = frame;
  const captions = active ? [active.caption] : frame.captions;
  $("caption").replaceChildren(...captions.map(({ label }) => new Option(label)));
  $("caption-row").hidden = captions.length === 1;
  const showing = captions.findIndex((caption) => caption.showing);
  $("caption").selectedIndex = Math.max(0, showing);

  const source = active?.source ?? (await suggestSource(captions[$("caption").selectedIndex]));
  const wanted = active?.target ?? saved.target ?? toLanguage(chrome.i18n.getUILanguage()) ?? "zh";
  fillLanguages($("source"), source);
  fillLanguages(
    $("target"),
    wanted === source ? LANGUAGES.find((code) => code !== source) : wanted,
  );
  field("look").value = active?.look ?? saved.look ?? "plate";
  field("engine").value = active?.engine ?? (hasBuiltin ? (saved.engine ?? "builtin") : "local");
  $("settings").querySelector('[value="builtin"]').disabled = !hasBuiltin;

  // Languages and engine belong to a running session; only the look can change in place.
  for (const control of [$("caption"), $("source"), $("target"), ...field("engine")]) {
    control.disabled ||= Boolean(active);
  }
  $("settings").hidden = false;
  refresh();
}

async function main() {
  for (const element of document.querySelectorAll("[data-text]")) {
    element.textContent = text(element.dataset.text);
  }
  document.documentElement.lang = chrome.i18n.getUILanguage();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab.id;
  let scans;
  try {
    // A page that is still loading can already be playing.
    const common = { target: { tabId, allFrames: true }, injectImmediately: true };
    await chrome.scripting.executeScript({ ...common, files: CONTENT_FILES });
    scans = await chrome.scripting.executeScript({
      ...common,
      func: () => globalThis.meowcalSession?.scan(),
    });
  } catch {
    showBlocked("no-access");
    return;
  }
  frame = preferredFrame(scans) ?? { captions: [], reason: "no-access" };
  if (!frame.captions.length && !frame.active) showBlocked(frame.reason);
  else await openSettings();
}

$("settings").addEventListener("submit", toggle);
$("settings").addEventListener("change", async ({ target }) => {
  if (target === $("caption")) {
    fillLanguages($("source"), await suggestSource(frame.captions[$("caption").selectedIndex]));
  }
  refresh();
  if (target.name === "look" && frame.active) {
    save();
    await inFrame((look) => globalThis.meowcalSession.setLook(look), target.value);
  }
});

await main();
