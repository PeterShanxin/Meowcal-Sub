// Draws the translation over the video.
(() => {
  if (globalThis.meowcalOverlay) return;

  const TOP_PART = 0.3;
  const GAP = 8;

  const STYLE = `
    :host {
      all: initial;
      position: fixed;
      inset: auto;
      margin: 0;
      padding: 0;
      border: 0;
      overflow: visible;
      background: transparent;
      pointer-events: none;
    }
    .place {
      position: absolute;
      inset: auto 4% max(9%, 52px);
      display: flex;
      justify-content: center;
    }
    .plate {
      max-width: 100%;
      box-sizing: border-box;
      padding: 0.28em 0.72em 0.36em;
      border: 1px solid rgb(255 255 255 / 9%);
      border-radius: 10px;
      background: rgb(11 11 11 / 78%);
      box-shadow: inset 0 1px 0 rgb(255 255 255 / 7%);
      color: #fff;
      font: 500 var(--size) / 1.4 "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif;
      text-align: center;
      overflow-wrap: anywhere;
      white-space: pre-line;
    }
    .plate[hidden], .source[hidden], .line[hidden] { display: none; }
    .source {
      color: #d5dbe6;
      font-size: 0.68em;
      font-weight: 400;
    }
    .plate[data-look="outline"] {
      padding: 0;
      border: 0;
      background: none;
      box-shadow: none;
      font-weight: 700;
      -webkit-text-stroke: 0.16em rgb(0 0 0 / 88%);
      paint-order: stroke fill;
    }
    .plate[data-look="notice"] {
      font-size: max(14px, 0.62em);
      font-weight: 400;
    }
  `;

  function create(video) {
    const host = document.createElement("div");
    host.dataset.meowcalSub = "";
    // The top layer keeps the plate above a full-screen player without touching the page's layout.
    host.popover = "manual";
    const root = host.attachShadow({ mode: "open" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLE);
    root.adoptedStyleSheets = [sheet];

    const place = document.createElement("div");
    place.className = "place";
    const plate = document.createElement("div");
    plate.className = "plate";
    plate.hidden = true;
    const source = document.createElement("div");
    source.className = "source";
    const line = document.createElement("div");
    line.className = "line";
    plate.append(source, line);
    place.append(plate);
    root.append(place);

    let look = "plate";
    let read = null;

    function align() {
      const { left, top, width, height } = video.getBoundingClientRect();
      const box = { left, top, width, height };
      for (const [name, value] of Object.entries(box)) host.style[name] = `${value}px`;
      host.style.setProperty("--size", `${Math.min(40, Math.max(16, width * 0.026))}px`);
      if (read) avoid(read, { top, height });
    }

    /** Keeps the plate off the text it translates: above it, or below text near the top. */
    function avoid(box, element) {
      const picture = globalThis.meowcalPicture.pictureRect(video);
      const y = (share) => picture.top + picture.height * share - element.top;
      const below = box.top < TOP_PART;
      place.style.top = below ? `${y(box.bottom) + GAP}px` : "auto";
      place.style.bottom = below ? "auto" : `${element.height - y(box.top) + GAP}px`;
    }

    // A player that goes full screen is added to the top layer last and would cover the plate.
    function raise() {
      if (host.matches(":popover-open")) host.hidePopover();
      host.showPopover();
      align();
    }

    function draw(shownLook, sourceText, lineText) {
      plate.dataset.look = shownLook;
      source.textContent = sourceText;
      source.hidden = !sourceText;
      line.textContent = lineText;
      line.hidden = !lineText;
      plate.hidden = !sourceText && !lineText;
    }

    const resize = new ResizeObserver(align);
    resize.observe(video);
    const listeners = new AbortController();
    const options = { signal: listeners.signal, passive: true };
    addEventListener("resize", align, options);
    addEventListener("scroll", align, { ...options, capture: true });
    document.addEventListener("fullscreenchange", raise, options);
    video.addEventListener("timeupdate", align, options);
    document.documentElement.append(host);
    raise();

    return {
      setLook: (value) => (look = value),
      /** `box` is where the original text is in the picture. */
      avoid(box) {
        read = box;
        align();
      },
      /** `translation` is empty while the line is still being translated. */
      show: (original, translation) =>
        draw(look, look === "bilingual" ? original : "", translation),
      notice: (text) => draw("notice", "", text),
      clear: () => draw(look, "", ""),
      remove() {
        listeners.abort();
        resize.disconnect();
        host.remove();
      },
    };
  }

  globalThis.meowcalOverlay = { create };
})();
