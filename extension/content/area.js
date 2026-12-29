// Lets the user draw a box around the subtitles in the picture.
(() => {
  if (globalThis.meowcalArea) return;

  const SMALLEST = { width: 0.05, height: 0.03 };
  const STYLE = `
    :host {
      all: initial;
      position: fixed;
      inset: auto;
      margin: 0;
      padding: 0;
      border: 0;
      overflow: hidden;
      background: rgb(8 10 15 / 45%);
      cursor: crosshair;
      touch-action: none;
      user-select: none;
    }
    .hint {
      position: absolute;
      inset: 8% 0 auto;
      color: #fff;
      font: 600 18px/1.4 "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif;
      text-align: center;
      text-shadow: 0 1px 6px rgb(0 0 0 / 70%);
      pointer-events: none;
    }
    .box {
      position: absolute;
      border: 2px solid #fff;
      border-radius: 4px;
      background: rgb(255 255 255 / 10%);
      box-shadow: 0 0 0 1px rgb(0 0 0 / 45%);
      pointer-events: none;
    }
  `;

  const share = (value, size) => Math.min(1, Math.max(0, value / size));

  /** The box between two corners, as shares of a picture of this size. */
  function boxBetween(from, to, { width, height }) {
    const x = [share(from.x, width), share(to.x, width)].sort((a, b) => a - b);
    const y = [share(from.y, height), share(to.y, height)].sort((a, b) => a - b);
    return { left: x[0], top: y[0], width: x[1] - x[0], height: y[1] - y[0] };
  }

  let cancel = () => {};

  /** Resolves to the area, or to null when the user pressed Escape or drew almost nothing. */
  function choose(video, current, hintText) {
    cancel();
    const host = document.createElement("div");
    host.dataset.meowcalArea = "";
    host.popover = "manual";
    const root = host.attachShadow({ mode: "open" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLE);
    root.adoptedStyleSheets = [sheet];
    const hint = document.createElement("div");
    hint.className = "hint";
    hint.textContent = hintText;
    const box = document.createElement("div");
    box.className = "box";
    root.append(hint, box);

    const picture = globalThis.meowcalPicture.pictureRect(video);
    for (const [name, value] of Object.entries(picture)) host.style[name] = `${value}px`;
    const draw = (area) => {
      for (const [name, value] of Object.entries(area)) box.style[name] = `${value * 100}%`;
    };
    draw(current);
    document.documentElement.append(host);
    host.showPopover();

    return new Promise((resolve) => {
      const listeners = new AbortController();
      const { signal } = listeners;
      const finish = (area) => {
        listeners.abort();
        host.remove();
        cancel = () => {};
        resolve(area);
      };
      cancel = () => finish(null);
      const point = ({ clientX, clientY }) => ({
        x: clientX - picture.left,
        y: clientY - picture.top,
      });
      let from = null;
      host.addEventListener(
        "pointerdown",
        (event) => {
          event.preventDefault();
          host.setPointerCapture(event.pointerId);
          from = point(event);
        },
        { signal },
      );
      host.addEventListener(
        "pointermove",
        (event) => from && draw(boxBetween(from, point(event), picture)),
        { signal },
      );
      host.addEventListener(
        "pointerup",
        (event) => {
          if (!from) return;
          const area = boxBetween(from, point(event), picture);
          const large = area.width >= SMALLEST.width && area.height >= SMALLEST.height;
          finish(large ? area : null);
        },
        { signal },
      );
      addEventListener(
        "keydown",
        (event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          finish(null);
        },
        { signal, capture: true },
      );
      // The box would no longer match what it was drawn on.
      for (const name of ["resize", "scroll"]) addEventListener(name, cancel, { signal });
      document.addEventListener("fullscreenchange", cancel, { signal });
    });
  }

  globalThis.meowcalArea = { boxBetween, choose };
})();
