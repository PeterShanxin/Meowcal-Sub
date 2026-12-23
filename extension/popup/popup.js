import { HOST, errorCode } from "../native.js";
import { blockedReason, matchLanguage, preferredFrame } from "./choices.js";

const $ = (id) => document.getElementById(id);
const text = (key) => chrome.i18n.getMessage(key.replaceAll("-", "_"));
const CONTENT_FILES = ["captions", "picture", "overlay", "area", "session"].map(
  (name) => `content/${name}.js`,
);
const PICTURE = "picture";

let tabId;
let frame;
let areas;

const look = () => $("settings").elements.look;

async function inFrame(func, ...args) {
  const target = { tabId, frameIds: [frame.frameId] };
  const [{ result }] = await chrome.scripting.executeScript({ target, func, args });
  return result;
}

/** Asks the program on this computer what is installed. */
async function checkHost() {
  try {
    return await chrome.runtime.sendNativeMessage(HOST, { check: {} });
  } catch (error) {
    return { error: errorCode(error.message) };
  }
}

async function scanTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab.id;
  const nothing = { captions: [], reason: "no-access" };
  try {
    // A page that is still loading can already be playing.
    const common = { target: { tabId, allFrames: true }, injectImmediately: true };
    await chrome.scripting.executeScript({ ...common, files: CONTENT_FILES });
    const scans = await chrome.scripting.executeScript({
      ...common,
      func: () => globalThis.meowcalSession?.scan(),
    });
    return preferredFrame(scans) ?? nothing;
  } catch {
    return nothing;
  }
}

function showBlocked(reason) {
  const missing = ["host-missing", "core-missing", "core-version"].includes(reason);
  $("blocked-title").textContent = text(`${reason}-title`) || text("engine-failed-title");
  $("blocked-detail").textContent = text(`${reason}-detail`) || text("engine-failed-detail");
  $("get-program").hidden = !missing;
  document.querySelector("footer").hidden = missing;
  $("blocked").hidden = false;
}

function refresh() {
  $("area-row").hidden = $("caption").value !== PICTURE;
  $("toggle").textContent = text(frame.active ? "stop" : "start");
}

function options() {
  const caption = frame.captions[$("caption").value];
  return {
    target: $("target").value,
    look: look().value,
    caption: caption ? { label: caption.label, language: caption.language } : null,
    area: areas[frame.site],
  };
}

const save = () => chrome.storage.local.set({ target: $("target").value, look: look().value });

async function toggle(event) {
  event.preventDefault();
  if (frame.active) {
    await inFrame(() => globalThis.meowcalSession.stop());
  } else {
    save();
    const started = await inFrame((value) => globalThis.meowcalSession?.start(value), options());
    if (!started) {
      $("problem").textContent = text("page-changed");
      $("problem").hidden = false;
      return;
    }
  }
  window.close();
}

async function chooseArea() {
  save();
  await inFrame(
    // Not returned, because the popup has to close before the user can draw.
    (value) => void globalThis.meowcalSession.chooseArea(value),
    options(),
  );
  window.close();
}

function fillCaptions() {
  const choices = frame.captions.map(
    ({ label }, index) => new Option(label || text("caption-page"), String(index)),
  );
  if (frame.picture) choices.push(new Option(text("caption-picture"), PICTURE));
  $("caption").replaceChildren(...choices);
  const { active, captions } = frame;
  const showing = captions.findIndex((caption) =>
    active?.caption ? caption.label === active.caption.label : caption.showing,
  );
  const picture = active ? !active.caption : showing < 0;
  $("caption").value = picture && frame.picture ? PICTURE : String(Math.max(0, showing));
}

function fillLanguages(tags, wanted) {
  const names = new Intl.DisplayNames(chrome.i18n.getUILanguage(), { type: "language" });
  $("target").replaceChildren(...tags.map((tag) => new Option(names.of(tag), tag)));
  $("target").value = tags.includes(wanted)
    ? wanted
    : matchLanguage(tags, chrome.i18n.getUILanguage());
}

async function openSettings(host) {
  const saved = await chrome.storage.local.get({ target: "", look: "plate", areas: {} });
  areas = saved.areas;
  const { active } = frame;
  const languages = host.checked?.languages.map(({ tag }) => tag) ?? [active.target];
  fillCaptions();
  fillLanguages(languages, active?.target ?? saved.target);
  look().value = active?.look ?? saved.look;
  // Only the look and the area can change while a translation runs.
  for (const select of [$("caption"), $("target")]) select.disabled = Boolean(active);
  $("settings").hidden = false;
  refresh();
}

async function main() {
  for (const element of document.querySelectorAll("[data-text]")) {
    element.textContent = text(element.dataset.text);
  }
  document.documentElement.lang = chrome.i18n.getUILanguage();
  const [scanned, host] = await Promise.all([scanTab(), checkHost()]);
  frame = scanned;
  const reason = blockedReason(frame, host);
  if (reason) showBlocked(reason);
  else await openSettings(host);
}

$("settings").addEventListener("submit", toggle);
$("area").addEventListener("click", chooseArea);
$("settings").addEventListener("change", async ({ target }) => {
  refresh();
  if (target.name === "look" && frame.active) {
    save();
    await inFrame((value) => globalThis.meowcalSession.setLook(value), target.value);
  }
});

await main();
