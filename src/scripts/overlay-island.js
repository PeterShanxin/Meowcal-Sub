import { setupOverlayKeyboard } from "./overlay-keyboard";
import { suggestionMessage, setupAreaActions, suggestedArea } from "./island-suggestions";
import { t, subscribeLocale } from "../i18n/index";
import { isStore, windowsRepair } from "../ui/store-repair";
import { startFailure } from "../ui/repair-next-step";
import { describeError } from "../ui/error-copy";
import { resolveLanguage } from "../ui/languages";
import { TranslationIsland } from "./translation-island";
import * as session from "./overlay-session";
import { setupLanguagePicker } from "./island-language-picker";
import { setupStylePanel } from "./island-style-panel";
import {
  islandDimensions as dimensions,
  islandTiming,
  prefersReducedMotion,
} from "./island-motion";
import { restingSize, sharesRow } from "./island-glide";
import { playFarewell } from "./island-farewell";
import { anchor, anchorTop } from "./island-anchor";
import { paintLatency } from "./island-latency";
import { setupIslandTooltip } from "./island-tooltip";

const dot = { width: 12, height: 12 };

// Repositioning and cursor polling must not repeat a live-region announcement.
function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

export async function setupIsland({
  frame,
  onInteraction,
  displayNotice,
  getRegion,
  refreshHitTest,
  scheduleFade,
  renderPlate,
  setSubtitleLanguage,
  clearPlate,
  subtitleStyle,
  areas,
}) {
  const model = new TranslationIsland();
  const surface = document.getElementById("translation-island");
  const tooltip = setupIslandTooltip(surface);
  const face = surface.querySelector(".island-face");
  const note = surface.querySelector(".island-farewell");
  const find = (selector) => face.querySelector(selector);
  const style = find("#settings-button"),
    exit = find("#exit-translation-button");
  const cancel = find("#island-cancel"),
    home = find("#island-home");
  // The island follows the lowest subtitle area, or the area a suggestion is
  // about; with none it waits at the top.
  const place = (size, panel) => {
    const region = suggestedArea(model, areas) ?? getRegion();
    return region ? anchor(surface, region, size, areas, panel) : anchorTop(surface, size);
  };
  const message = find(".island-message"),
    time = find(".island-time"),
    backend = find(".island-backend");
  const error = find("#island-exit-error");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const bridge = window.TauriBridge;
  const store = isStore(await bridge.appIdentifier?.().catch(() => null));
  let timer,
    resize,
    exiting = false,
    returnHome = false,
    exitError,
    farewell;
  let previous = "hidden",
    size = dot;

  function changedLanguages(session) {
    if (model.replace(session)) clearPlate();
  }
  const paintPanels = [
    setupLanguagePicker(face, model, render, changedLanguages),
    setupStylePanel(face, model, render, subtitleStyle),
  ];
  const paintAreas = setupAreaActions(face, model, areas, render);
  // Too narrow for one line, the latency goes first, then the notice takes its own row.
  function fitSlowNotice() {
    face.classList.remove("narrow", "stack");
    if (face.dataset.kind !== "slow" || face.classList.contains("compact")) return;
    for (const step of ["narrow", "stack"]) {
      if (message.offsetHeight <= parseFloat(getComputedStyle(message).lineHeight) * 1.5) return;
      face.classList.add(step);
    }
  }
  function paint(view) {
    const kind = view.kind;
    const stacked = ["failed", "interrupted", "engineStopped"].includes(kind);
    // A slow computer keeps the full controls; faded, it shrinks to the notice.
    const slow = kind === "slow";
    const tools =
      ["started", "controls", "waiting", "finding", "noAreas", "recovering"].includes(kind) ||
      (slow && !view.compact);
    face.dataset.kind = kind;
    paintPanels.forEach((paintPanel) => paintPanel(view));
    find(".island-row").hidden = kind === "picker" || kind === "style";
    face.classList.toggle("stacked", stacked);
    face.classList.toggle("compact", slow && view.compact);
    face.classList.toggle("eager", Boolean(view.eager));
    find(".island-orbit").style.display = kind === "preparing" || view.eager ? "" : "none";
    find(".island-alert").hidden = !stacked && !slow;
    find(".island-divider").hidden = style.hidden = exit.hidden = !tools;
    cancel.hidden = kind !== "preparing";
    home.hidden = !stacked;
    const failure = kind === "failed" ? startFailure(view.message) : null;
    if (stacked) setText(home, failure?.action.label ?? session.exitLabel(view));
    home.disabled = exit.disabled = exiting;
    exit.dataset.islandTooltip = t(exiting ? "overlay.exiting" : "overlay.exit");
    exit.removeAttribute("data-i18n-title");
    message.hidden = kind === "controls" || kind === "started";
    message.setAttribute("role", stacked ? "alert" : "status");
    if (kind === "suggestion") {
      setText(message, suggestionMessage(view));
    } else if (kind !== "controls" && kind !== "picker" && kind !== "started") {
      setText(message, failure?.text ?? t(`overlay.${kind}`));
    }
    paintLatency(time, backend, view);
    const reason = model.changeError;
    error.hidden = !exitError && !reason;
    setText(
      error,
      exitError
        ? t(exitError)
        : reason
          ? t("overlay.changeFailed", { reason: describeError(reason).text })
          : "",
    );
  }

  let hitFrame, plateLanguage;
  function trackMorph() {
    void refreshHitTest();
    if (resize?.playState === "running") hitFrame = requestAnimationFrame(trackMorph);
  }
  function render() {
    const tag = model.targetLanguage ?? "";
    // A catalog read can finish after the first line. Reapply when its entry arrives.
    const language = tag && (resolveLanguage(tag) ?? tag);
    if (language !== plateLanguage) {
      plateLanguage = language;
      setSubtitleLanguage(tag);
    }
    if (farewell) return;
    clearTimeout(timer);
    const faded = frame.classList.contains("faded");
    model.frameFade(faded);
    const view = model.view(performance.now(), faded);
    if (view.nextTick) timer = setTimeout(render, Math.ceil(view.nextTick));
    const kind = view.kind;
    const changed = previous !== kind;
    const pairFaces = ["started", "controls", "waiting", "finding", "noAreas", "slow"];
    const crossfade = changed && !(pairFaces.includes(previous) && pairFaces.includes(kind));
    const still = prefersReducedMotion() || kind === "recovering" || previous === "recovering";

    if (kind === "hidden") paintPanels[0](view);
    if (kind === "hidden" && !changed) return;
    const from = surface.hidden ? dot : surface.getBoundingClientRect();
    const focused =
      previous !== "picker" && document.hasFocus() && face.contains(document.activeElement)
        ? document.activeElement
        : null;
    const old =
      crossfade && !surface.hidden && !face.hidden && !still ? face.cloneNode(true) : null;
    face.hidden = kind === "hidden";
    // The marks on the areas lie outside the face, so they also leave when it hides.
    paintAreas(view);
    let next = dot;
    if (!face.hidden) {
      paint(view);
      surface.hidden = false;
      face.style.maxHeight = "";
      if ((kind === "picker" || kind === "style") && getRegion()) {
        const r = getRegion();
        if (Math.max(r.x, innerWidth - r.x - r.width) < face.offsetWidth + 22) {
          const space = Math.max(r.y - 18, innerHeight - r.y - r.height - 22);
          if (space >= 42) face.style.maxHeight = `${space}px`;
        }
      }
      fitSlowNotice();
      next = restingSize(face);
      place(
        next,
        kind === "picker" || kind === "style" || face.classList.contains("stacked") ? face : null,
      );
    }
    if (old) {
      old.inert = true;
      old.querySelectorAll("input").forEach((input) => input.removeAttribute("name"));
      old.setAttribute("aria-hidden", "true");
      old.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
      surface.append(old);
      const fade = old.animate(
        [
          { opacity: 1, filter: "blur(0)", transform: "scale(1)" },
          { opacity: 0, filter: "blur(6px)", transform: "scale(.92)" },
        ],
        { duration: 160, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" },
      );
      fade.finished.then(
        () => old.remove(),
        () => old.remove(),
      );
    }
    if (crossfade && !face.hidden && !still) {
      face.getAnimations().forEach((a) => a.cancel());
      face.animate(
        [
          { opacity: 0, filter: "blur(6px)", transform: "scale(.94)" },
          { opacity: 1, filter: "blur(0)", transform: "scale(1)" },
        ],
        { duration: 300, delay: 90, fill: "backwards", easing: "cubic-bezier(.2,.8,.2,1)" },
      );
    }
    if (changed || next.width !== size.width || next.height !== size.height) {
      cancelAnimationFrame(hitFrame);
      resize?.cancel();
      Object.assign(surface.style, dimensions(next));
      const motion = islandTiming(still, face.hidden);
      face.classList.toggle("gliding", motion.duration > 0 && sharesRow(previous, kind));
      if (motion.duration) {
        resize = surface.animate([dimensions(from), dimensions(next)], motion);
        hitFrame = requestAnimationFrame(trackMorph);
        resize.onfinish = () => {
          face.classList.remove("gliding");
          surface.hidden = face.hidden;
          void refreshHitTest();
          render();
        };
      } else surface.hidden = face.hidden;
      size = next;
    }
    previous = kind;
    surface.dataset.state = kind;
    surface.setAttribute("aria-busy", String(exiting));
    if (focused && !face.hidden && !focused.getClientRects().length) keyboard.focusAction();
  }

  function endFarewell() {
    farewell = null;
    previous = "hidden";
    size = dot;
    surface.dataset.state = "hidden";
  }

  const keyboard = setupOverlayKeyboard(face, revealControls);
  function revealControls() {
    if (
      !frame.classList.contains("visible") ||
      frame.classList.contains("exiting") ||
      !frame.classList.contains("faded")
    )
      return;
    frame.classList.remove("faded");
    render();
    scheduleFade();
  }
  async function leave(home = false) {
    if (exiting) return;
    const view = model.view(performance.now());
    if (view.kind === "preparing") return session.cancelPreparation(view.requestId, bridge.invoke);
    exiting = true;
    returnHome = home;
    exitError = null;
    render();
    try {
      await session.exitTranslation(bridge, view, home);
    } catch (reason) {
      exitError = String(reason).includes("Capture is still stopping")
        ? "overlay.captureStopping"
        : "overlay.exitFailed";
    } finally {
      exiting = false;
      render();
    }
  }
  cancel.onclick = exit.onclick = () => leave();
  home.onclick = () => leave(true);
  surface.addEventListener("mouseenter", onInteraction);
  surface.addEventListener("focusin", onInteraction);
  window.addEventListener("focus", revealControls);
  window.addEventListener("keydown", (event) => {
    // Reveal before the browser computes the next Tab stop.
    if (event.key === "Tab") revealControls();
  });
  const handlers = {
    "overlay-exit-requested": () => displayNotice.dismiss() || leave(),
    "translation-shortcut-invoked": keyboard.shortcut,
    "overlay-focus-lost": () => {
      paintPanels[0]({ kind: "hidden" });
      keyboard.clear();
      model.closePanel();
    },
    "overlay-preparing": (p) => {
      if (model.prepare(p.requestId, performance.now() - (p.elapsedMs ?? 0)))
        frame.classList.remove("faded");
    },
    "overlay-preparation-failed": (p) => {
      model.fail(
        p.requestId,
        windowsRepair(p.message, store) ? "CORE_PROGRAM_PACKAGED" : p.message,
      );
      scheduleFade();
    },
    "overlay-session-started": (p) => {
      model.start(p, performance.now());
      scheduleFade();
      renderPlate();
    },
    "session-languages-changed": changedLanguages,
    "capture-area-suggestion": (p) => model.suggest(p, performance.now(), p.sessionId),
    "moved-area-withdrawn": () => model.withdrawMoved(),
    "capture-status": (p) => model.capture(p.isError, p.sessionId, p.faultCode),
    "subtitle-activity": (p) => model.activity(p),
    "translation-interrupted": (p) => {
      if (model.interrupt(p.sessionId)) clearPlate();
    },
  };
  for (const [name, handler] of Object.entries(handlers)) {
    await bridge.event.listen(name, ({ payload }) => {
      handler(payload);
      render();
    });
  }
  new MutationObserver(render).observe(frame, {
    attributes: true,
    attributeFilter: ["class", "style"],
  });
  new ResizeObserver(render).observe(face);
  window.addEventListener("resize", render);
  reduced.addEventListener("change", () => {
    surface
      .getAnimations({ subtree: true })
      .filter((a) => a.effect.getTiming().iterations !== Infinity)
      .forEach((a) => a.finish());
    render();
  });
  const unsubscribe = subscribeLocale(render);
  window.addEventListener("pagehide", unsubscribe, { once: true });
  return {
    connectSession({ visibility, paintLine, restoreAreas }) {
      const restore = ({ event, payload, areas, interrupted }) => {
        restoreAreas(areas);
        void visibility(true).catch(console.warn);
        if (event === "overlay-preparation-failed")
          model.prepare(payload.requestId, performance.now());
        handlers[event](payload);
        if (interrupted) model.interrupt(payload.sessionId);
        render();
      };
      return session.listenOverlaySession(bridge.event, visibility, paintLine, restore, (event) => {
        model.engine(event, render);
        render();
      });
    },
    reposition: render,
    /** The session's areas changed: how many there are, and whether more are looked for. */
    areas(snapshot) {
      const drawn = snapshot.areas.filter((area) => area.origin === "drawn");
      model.areas(snapshot.areas.length, snapshot.autoFind, performance.now(), drawn);
      render();
    },
    canAdjustRegion: () => model.canAdjustRegion(),
    hit(x, y) {
      const element = document.elementFromPoint(x, y);
      tooltip.hover(element);
      return Boolean(element?.closest("#translation-island, #area-proposal button"));
    },
    visibility(visible) {
      exitError = null;
      if (!visible) keyboard.release();
      displayNotice.visibility(!visible && !exiting ? model.sessionId : undefined);
      model.visibility(visible);
      // A control left in focus would show its tooltip over the next session.
      if (!visible && face.contains(document.activeElement)) document.activeElement.blur();
      if (farewell) {
        farewell.stop();
        endFarewell();
      }
      if (!visible && exiting && !returnHome && !prefersReducedMotion() && !surface.hidden) {
        resize?.cancel();
        face.classList.remove("gliding");
        paintAreas({ kind: "hidden" });
        const current = (farewell = playFarewell(surface, face, note, place));
        void current.done.then(() => farewell === current && endFarewell());
      }
      render();
    },
    translation(payload) {
      const accepted = model.translation(payload);
      if (accepted) render();
      return accepted;
    },
    preparing: () => model.view(performance.now()).kind === "preparing",
  };
}
