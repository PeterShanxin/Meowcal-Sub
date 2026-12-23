// Replaces the browser's Translator, whose language packs a test browser cannot download.
// Like the real one, it refuses the first download without a click.
{
  const READY = "stub-language-pack";
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  globalThis.Translator = class {
    static async availability({ sourceLanguage, targetLanguage }) {
      if (sourceLanguage === "ko" && targetLanguage === "ja") return "unavailable";
      return localStorage.getItem(READY) ? "available" : "downloadable";
    }

    static async create({ sourceLanguage, targetLanguage, monitor }) {
      if (sourceLanguage === "ko") throw new DOMException("stub failure", "NetworkError");
      if (!localStorage.getItem(READY)) {
        if (!navigator.userActivation.isActive) {
          throw new DOMException("Needs a user gesture", "NotAllowedError");
        }
        const progress = new EventTarget();
        monitor?.(progress);
        progress.dispatchEvent(new ProgressEvent("downloadprogress", { loaded: 1, total: 1 }));
        localStorage.setItem(READY, "yes");
      }
      return new this(targetLanguage);
    }

    constructor(target) {
      this.target = target;
    }

    async translate(text) {
      if (text.includes("BROKEN")) throw new DOMException("stub failure", "UnknownError");
      await wait(text.includes("SLOW") ? 1200 : 30);
      return `[${this.target}] ${text}`;
    }

    destroy() {}
  };
}
