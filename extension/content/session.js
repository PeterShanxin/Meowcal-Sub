// Owns one translation session: which video, which line is current, and what may be on screen.
(() => {
  if (globalThis.meowcalSession) return;

  const { findVideo, open, scan } = globalThis.meowcalCaptions;
  const CHECK_MS = 500;
  const NOTICE_MS = 6000;
  const NEW_VIDEO_GRACE_MS = 5000;
  const ENGINE_LIMIT_MS = 15_000;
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

    constructor(options) {
      this.#options = options;
      const { engine, source, target } = options;
      this.#port = chrome.runtime.connect({ name: JSON.stringify({ engine, source, target }) });
      this.#port.onMessage.addListener((reply) => this.#receive(reply));
      this.#port.onDisconnect.addListener(() => this.#fail("engine-stopped"));
      notify(message("preparing"));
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
      this.#timer = setInterval(() => this.#check(), CHECK_MS);
      this.#bind();
    }

    #bind() {
      const video = findVideo();
      const source = video && open(video, this.#options.caption);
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
        notify(message("captions-gone"), NOTICE_MS);
      }
    }

    #onLine({ text, upcoming, settling }) {
      this.#setLine(text);
      if (settling) return;
      const wanted = [text, ...upcoming].filter((line) => line && !this.#translations.has(line));
      if (wanted.length) this.#port.postMessage({ lines: wanted });
    }

    #setLine(text) {
      if (text === this.#current) return;
      const keepOld = this.#growsFrom(this.#current, text) && !this.#translations.has(text);
      this.#current = text;
      const pending = text && !this.#translations.has(text);
      this.#waitingSince = pending ? (this.#waitingSince ?? performance.now()) : null;
      if (!keepOld) this.#draw();
    }

    /** Automatic captions add words to the line on screen. Its translation may stay meanwhile. */
    #growsFrom(previous, next) {
      return Boolean(this.#source?.grows && previous && next.startsWith(previous));
    }

    #receive({ ready, loaded, line, translation, error }) {
      if (error) this.#fail(error);
      else if (ready) this.#begin();
      else if (loaded !== undefined)
        notify(message("downloading", String(Math.floor(loaded * 100))));
      else this.#keep(line, translation);
    }

    #keep(line, translation) {
      this.#translations.set(line, translation);
      if (this.#translations.size > CACHED_LINES) {
        this.#translations.delete(this.#translations.keys().next().value);
      }
      if (line === this.#current) this.#waitingSince = null;
      else if (this.#waitingSince !== null) this.#waitingSince = performance.now();
      if (line === this.#current || this.#growsFrom(line, this.#current)) {
        this.#overlay?.show(line, translation);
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

  globalThis.meowcalSession = {
    scan: () => ({ ...scan(), active: session?.options ?? null }),
    start(options) {
      session?.stop();
      session = new Session(options);
      return true;
    },
    stop: () => session?.stop(),
    setLook: (look) => session?.setLook(look),
  };
})();
