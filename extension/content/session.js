// Owns one translation session: which video, which line is current, and what may be on screen.
(() => {
  if (globalThis.meowcalSession) return;

  const { findVideo, joinRows, open, scan } = globalThis.meowcalCaptions;
  const { LOWER_THIRD, pictureSource, readable } = globalThis.meowcalPicture;
  const CHECK_MS = 500;
  const NOTICE_MS = 6000;
  const NEW_VIDEO_GRACE_MS = 5000;
  const ENGINE_LIMIT_MS = 15_000;
  const PARTS = 2;
  // Core gives itself nearly two minutes to start its engine.
  const START_LIMIT_MS = 130_000;
  const CACHED_LINES = 500;

  const message = (code, ...values) => chrome.i18n.getMessage(code.replaceAll("-", "_"), values);

  let session = null;
  let clearNotice = () => {};

  /** Says something over the video. A later notice, or a new session, takes its place. */
  function notify(text, lifetime) {
    clearNotice();
    const video = findVideo();
    if (!video) return;
    const overlay = globalThis.meowcalOverlay.create(video);
    overlay.notice(text);
    const timer = lifetime && setTimeout(() => clearNotice(), lifetime);
    clearNotice = () => {
      clearTimeout(timer);
      overlay.remove();
      clearNotice = () => {};
    };
  }

  class Session {
    #options;
    #port;
    #timer = null;
    #source = null;
    #overlay = null;
    #videoEvents;
    #current = "";
    #translations = new Map();
    #waitingSince = null;
    #lostSince = null;
    #readyParts = 0;

    constructor(options) {
      this.#options = options;
      this.#port = chrome.runtime.connect();
      this.#port.onMessage.addListener((reply) => this.#receive(reply));
      this.#port.onDisconnect.addListener(() => this.#fail("engine-stopped"));
      this.#port.postMessage({ open: { target: options.target } });
      notify(message("preparing"));
      this.#timer = setTimeout(() => this.#fail("engine-stopped"), START_LIMIT_MS);
    }

    get options() {
      return this.#options;
    }

    setLook(look) {
      this.#options = { ...this.#options, look };
      this.#overlay?.setLook(look);
      this.#draw();
    }

    stop() {
      clearInterval(this.#timer);
      this.#port.disconnect();
      this.#release();
      clearNotice();
      if (session === this) session = null;
    }

    #fail(code) {
      this.stop();
      // The messages are gone once the extension itself was reloaded or removed.
      if (chrome.runtime?.id) notify(message(code), NOTICE_MS);
    }

    /** The page keeps its own subtitles until translation can take over. */
    #begin() {
      clearNotice();
      clearTimeout(this.#timer);
      this.#timer = setInterval(() => this.#check(), CHECK_MS);
      this.#bind();
    }

    #bind() {
      const video = findVideo();
      const source = video && this.#open(video);
      if (!source) return;
      clearNotice();
      this.#source = source;
      this.#overlay = globalThis.meowcalOverlay.create(video);
      this.#overlay.setLook(this.#options.look);
      this.#videoEvents = new AbortController();
      const { signal } = this.#videoEvents;
      video.addEventListener("seeking", () => this.#setLine(""), { signal });
      video.addEventListener("seeked", () => source.read(), { signal });
      video.addEventListener("emptied", () => this.#release(), { signal });
      source.start((line) => this.#onLine(line));
    }

    /** `caption` is null when the user chose the text in the picture. */
    #open(video) {
      const { caption, area } = this.#options;
      if (caption) return open(video, caption);
      if (!video.videoWidth || video.mediaKeys || !readable(video)) return null;
      const send = (frame) => this.#port.postMessage({ frame });
      return pictureSource(video, area ?? LOWER_THIRD, send, joinRows);
    }

    #release() {
      this.#videoEvents?.abort();
      this.#source?.stop();
      this.#overlay?.remove();
      this.#source = this.#overlay = null;
      this.#current = "";
      this.#waitingSince = null;
      this.#lostSince = null;
    }

    #check() {
      const now = performance.now();
      if (this.#source && !this.#source.isLive()) this.#release();
      if (!this.#source) {
        this.#lookForCaptions(now);
      } else if (this.#waitingSince !== null && now - this.#waitingSince > ENGINE_LIMIT_MS) {
        this.#fail("engine-slow");
      } else if (this.#source.isStuck?.()) {
        this.#fail("engine-stopped");
      }
    }

    /** The next video may start with an advertisement, so the session waits for captions. */
    #lookForCaptions(now) {
      const video = findVideo();
      if (video?.mediaKeys) {
        this.#fail("protected-detail");
        return;
      }
      if (!video?.readyState) return;
      this.#lostSince ??= now;
      this.#bind();
      if (!this.#source && now - this.#lostSince > NEW_VIDEO_GRACE_MS) {
        this.#lostSince = Infinity;
        const reason = this.#options.caption ? "captions-gone" : "picture-blocked-detail";
        notify(message(reason), NOTICE_MS);
      }
    }

    #onLine({ text, upcoming, settling, box }) {
      this.#setLine(text);
      if (box) this.#overlay.avoid(box);
      if (settling) return;
      const wanted = [text, ...upcoming].filter((line) => line && !this.#translations.has(line));
      if (wanted.length) this.#port.postMessage({ lines: wanted });
    }

    #setLine(text) {
      if (text === this.#current) return;
      const keepOld = this.#continues(this.#current, text) && !this.#translations.has(text);
      this.#current = text;
      const pending = text && !this.#translations.has(text);
      this.#waitingSince = pending ? (this.#waitingSince ?? performance.now()) : null;
      if (!keepOld) this.#draw();
    }

    /** The old translation may stay while the changed line is being translated. */
    #continues(previous, next) {
      return Boolean(previous && next && this.#source?.continues(previous, next));
    }

    #receive({ ready, read, translated, error }) {
      if (error) this.#fail(error);
      else if (read) this.#source?.receive?.(read);
      else if (translated) this.#keep(translated.line, translated.translation);
      else if (ready && (this.#readyParts += 1) === PARTS) this.#begin();
    }

    /** `translation` is null when Core failed at this line. The next lines may work. */
    #keep(line, translation) {
      if (translation) this.#translations.set(line, translation);
      if (this.#translations.size > CACHED_LINES) {
        this.#translations.delete(this.#translations.keys().next().value);
      }
      if (line === this.#current) this.#waitingSince = null;
      else if (this.#waitingSince !== null) this.#waitingSince = performance.now();
      if (line === this.#current || this.#continues(line, this.#current)) {
        // The page's own subtitle is hidden, so the original is better than nothing.
        const original = this.#options.caption ? line : "";
        this.#overlay?.show(line, translation ?? original);
      }
    }

    #draw() {
      if (this.#current) {
        this.#overlay?.show(this.#current, this.#translations.get(this.#current) ?? "");
      } else {
        this.#overlay?.clear();
      }
    }
  }

  function start(options) {
    session?.stop();
    session = new Session(options);
    return true;
  }

  globalThis.meowcalSession = {
    scan() {
      const video = findVideo();
      const picture = Boolean(video && !video.mediaKeys && readable(video));
      return { ...scan(), picture, site: location.hostname, active: session?.options ?? null };
    },
    start,
    /** Starts once the user drew the area, and remembers it for this site. */
    async chooseArea(options) {
      const video = findVideo();
      if (!video) return;
      const area = await globalThis.meowcalArea.choose(
        video,
        options.area ?? LOWER_THIRD,
        message("area-hint"),
      );
      if (!area) return;
      start({ ...options, caption: null, area });
      const { areas } = await chrome.storage.local.get({ areas: {} });
      await chrome.storage.local.set({ areas: { ...areas, [location.hostname]: area } });
    },
    stop: () => session?.stop(),
    setLook: (look) => session?.setLook(look),
  };
})();
