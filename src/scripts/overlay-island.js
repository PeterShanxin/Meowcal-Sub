import { setupAreaActions, suggestedArea } from "./island-suggestions";
import { t, subscribeLocale } from "../i18n/index";
import { describeError } from "../ui/error-copy";
import { languageLabel, resolveLanguage } from "../ui/languages";
import { TranslationIsland } from "./translation-island";
import { cancelPreparation, listenOverlaySession, needsRepair } from "./overlay-session";
import { setupLanguagePicker } from "./island-language-picker";
import { setupStylePanel } from "./island-style-panel";
import {
  islandDimensions as dimensions,
  islandTiming,
  prefersReducedMotion,
} from "./island-motion";
import { playFarewell } from "./island-farewell";
import { anchor, anchorTop } from "./island-anchor";
import { paintLatency } from "./island-latency";

const dot = { width: 12, height: 12 };

// Repositioning and cursor polling must not repeat a live-region announcement.
function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

export async function setupIsland({
  frame,
  onInteraction,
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
  const face = surface.querySelector(".island-face");
  const note = surface.querySelector(".island-farewell");
  const find = (selector) => face.querySelector(selector);
  const style = find("#settings-button"),
    exit = find("#exit-translation-button");
  const cancel = find("#island-cancel"),
    home = find("#island-home");
  // A suggestion takes precedence over the lowest area.
  const place = (size) => {
    const region = suggestedArea(model, areas) ?? getRegion();
    return region ? anchor(surface, region, size) : anchorTop(surface, size);
  };
  const message = find(".island-message"),
    target = find(".island-target"),
    time = find(".island-time"),
    backend = find(".island-backend");
  const error = find("#island-exit-error");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const bridge = window.TauriBridge;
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
    setupAreaActions(face, model, areas, render),
  ];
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
      ["started", "controls", "waiting", "finding", "noAreas"].includes(kind) ||
      (slow && !view.compact);
    const suggesting = kind === "suggestion";
    const redraw = view.redrawId !== undefined;
    face.toggleAttribute("data-redraw", redraw);
    face.dataset.kind = kind;
    paintPanels.forEach((paintPanel) => paintPanel(view));
    find(".island-row").hidden = kind === "picker" || kind === "style";
    face.classList.toggle("stacked", stacked);
    face.classList.toggle("compact", slow && view.compact);
    find(".island-orbit").style.display = kind === "preparing" || view.eager ? "" : "none";
    find(".island-row > .island-arrow").style.display = kind === "started" ? "" : "none";
    find(".island-alert").hidden = !stacked && !slow;
    find(".island-divider").hidden = style.hidden = exit.hidden = !tools;
    cancel.hidden = kind !== "preparing";
    home.hidden = !stacked;
    if (stacked) setText(home, t(needsRepair(view) ? "overlay.exitAndRepair" : "overlay.home"));
    home.disabled = exit.disabled = exiting;
    exit.title = t(exiting ? "overlay.exiting" : "overlay.exit");
    exit.removeAttribute("data-i18n-title");
    target.hidden = kind !== "started";
    message.hidden = kind === "controls";
    message.setAttribute("role", stacked ? "alert" : "status");
    if (kind !== "started") message.removeAttribute("aria-label");
    if (kind === "started") {
      const source = languageLabel(view.source);
      setText(target, languageLabel(view.target));
      setText(message, source);
      message.setAttribute(
        "aria-label",
        t("overlay.languagePair", { source, target: target.textContent }),
      );
    } else if (redraw) {
      setText(message, t(suggesting ? "overlay.redrawQuestion" : "overlay.moved"));
    } else if (suggesting) {
      setText(message, t(`overlay.suggest.${view.suggestion.kind}`));
    } else if (kind !== "controls" && kind !== "picker") {
      setText(message, kind === "failed" ? describeError(view.message).text : t(`overlay.${kind}`));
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

  let hitFrame, dismissedFailure, plateLanguage;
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
    const quiet = view.redrawId !== undefined || face.hasAttribute("data-redraw");
    const animate = changed && !quiet && !prefersReducedMotion();

    if (kind === "hidden" && !changed) return;
    const from = surface.hidden ? dot : surface.getBoundingClientRect();
    const focused =
      previous !== "picker" && document.hasFocus() && face.contains(document.activeElement)
        ? document.activeElement
        : null;
    const old = animate && !surface.hidden && !face.hidden ? face.cloneNode(true) : null;
    face.hidden = kind === "hidden";
    let next = dot;
    if (!face.hidden) {
      paint(view);
      surface.hidden = false;
      face.style.maxHeight = "";
      if ((kind === "picker" || kind === "style") && getRegion()) {
        const r = getRegion();
        if (Math.max(r.x, innerWidth - r.x - r.width) < face.offsetWidth + 22) {
          face.style.maxHeight = `${Math.max(42, r.y - 18, innerHeight - r.y - r.height - 22)}px`;
        }
      }
      fitSlowNotice();
      next = { width: face.offsetWidth, height: face.offsetHeight };
      if (!place(next)) {
        // A panel that cannot be placed gives way to the controls that opened it.
        if (kind === "style" && getRegion()) {
          model.closePanel();
          return render();
        }
        resize?.cancel();
        surface.hidden = true;
        surface.dataset.state = "hidden";
        if (getRegion() && kind === "failed" && dismissedFailure !== view.requestId) {
          dismissedFailure = view.requestId;
          void bridge
            .invoke("dismiss_preparation_failure", { requestId: view.requestId })
            .catch(console.warn);
        }
        previous = "hidden";
        size = dot;
        return;
      }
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
    if (animate && !face.hidden) {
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
      const motion = islandTiming(quiet || prefersReducedMotion(), face.hidden);
      if (motion.duration) {
        resize = surface.animate([dimensions(from), dimensions(next)], motion);
        hitFrame = requestAnimationFrame(trackMorph);
        resize.onfinish = () => {
          surface.hidden = face.hidden;
          void refreshHitTest();
        };
      } else surface.hidden = face.hidden;
      size = next;
    }
    previous = kind;
    surface.dataset.state = kind;
    surface.setAttribute("aria-busy", String(exiting));
    if (focused && !face.hidden && !focused.getClientRects().length) focusAction();
  }

  function endFarewell() {
    farewell = null;
    previous = "hidden";
    size = dot;
    surface.dataset.state = "hidden";
  }

  function focusAction() {
    if (!surface.hidden)
      [...face.querySelectorAll("button:not(:disabled)")]
        .find((button) => button.getClientRects().length)
        ?.focus();
  }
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
    if (view.kind === "preparing") return cancelPreparation(view.requestId, bridge.invoke);
    exiting = true;
    returnHome = home;
    exitError = null;
    render();
    try {
      await bridge.invoke("exit_translation", {
        returnHome: home,
        ...(home && needsRepair(view) ? { openRepair: true } : {}),
      });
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
    "overlay-exit-requested": () => leave(),
    "overlay-focus-lost": () => model.closePanel(),
    "overlay-preparing": (p) => {
      model.prepare(p.requestId, performance.now() - (p.elapsedMs ?? 0));
      frame.classList.remove("faded");
    },
    "overlay-preparation-failed": (p) => {
      model.fail(p.requestId, p.message);
      scheduleFade();
    },
    "overlay-session-started": (p) => {
      model.start(p, performance.now());
      scheduleFade();
      renderPlate();
    },
    "session-languages-changed": changedLanguages,
    "capture-area-suggestion": (p) => model.suggest(p, performance.now()),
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
      return listenOverlaySession(bridge.event, visibility, paintLine, (snapshot) => {
        restoreAreas(snapshot.areas);
        void visibility(true).catch(console.warn);
        const { event, payload } = snapshot;
        if (event === "overlay-preparation-failed")
          model.prepare(payload.requestId, performance.now());
        handlers[event](payload);
        if (snapshot.interrupted) model.interrupt(payload.sessionId);
        render();
      });
    },
    reposition: render,
    areas(snapshot) {
      const drawn = snapshot.areas.filter((area) => area.origin === "drawn");
      model.areas(snapshot.areas.length, snapshot.autoFind, performance.now(), drawn);
      render();
    },
    canAdjustRegion: () => model.canAdjustRegion(),
    hit: (x, y) => !surface.hidden && surface.contains(document.elementFromPoint(x, y)),
    visibility(visible) {
      exitError = null;
      model.visibility(visible);
      // A control left in focus would show its tooltip over the next session.
      if (!visible && face.contains(document.activeElement)) document.activeElement.blur();
      if (farewell) {
        farewell.stop();
        endFarewell();
      }
      if (!visible && exiting && !returnHome && !prefersReducedMotion() && !surface.hidden) {
        resize?.cancel();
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
