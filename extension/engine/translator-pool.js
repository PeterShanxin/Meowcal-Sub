const IDLE_MS = 60_000;
// The first call loads the rest of the model. Spend it before the first subtitle needs it.
const WARM_UP = { en: "Hello.", zh: "你好。", ja: "こんにちは。", ko: "안녕하세요." };

const keyOf = ({ engine, source, target }) => `${engine}:${source}-${target}`;

// The browser's own errors carry a legacy number in `code`.
const codeOf = (error) => (typeof error.code === "string" ? error.code : "engine-failed");

/** Shares one translator per engine and language pair, and frees them when no tab needs them. */
export class TranslatorPool {
  #factories;
  #onIdle;
  #entries = new Map();
  #sessions = new Set();
  #idleTimer;

  constructor({ factories, onIdle }) {
    this.#factories = factories;
    this.#onIdle = onIdle;
  }

  /**
   * Starts a session. It replies `{ loaded }` during a download, `{ ready }` once, then
   * `{ line, translation }` for each line, or `{ error }`.
   * `want` replaces the lines still waiting, so a skipped subtitle never delays the current one.
   */
  open(pair, reply) {
    let open = true;
    let queue = [];
    let running = false;
    const send = (message) => open && reply(message);
    const session = { onProgress: (loaded) => send({ loaded }) };

    const run = async () => {
      if (running) return;
      running = true;
      while (open && queue.length) {
        const line = queue.shift();
        try {
          send({ line, translation: await this.#translate(pair, line) });
        } catch (error) {
          send({ error: codeOf(error) });
        }
      }
      running = false;
    };

    this.#sessions.add(session);
    clearTimeout(this.#idleTimer);
    this.#entry(pair, session).created.then(
      () => send({ ready: true }),
      (error) => send({ error: codeOf(error) }),
    );
    return {
      want(lines) {
        queue = [...lines];
        run();
      },
      close: () => {
        open = false;
        this.#sessions.delete(session);
        if (!this.#sessions.size) this.#idleTimer = setTimeout(() => this.#free(), IDLE_MS);
      },
    };
  }

  #entry(pair, session) {
    const key = keyOf(pair);
    if (!this.#entries.has(key)) {
      const entry = { listeners: new Set() };
      entry.created = this.#create(pair, (loaded) => {
        for (const { onProgress } of entry.listeners) onProgress(loaded);
      });
      entry.created.catch(() => this.#entries.delete(key));
      this.#entries.set(key, entry);
    }
    const entry = this.#entries.get(key);
    if (session) entry.listeners.add(session);
    return entry;
  }

  async #create({ engine, source, target }, onProgress) {
    const translator = await this.#factories[engine].create({
      sourceLanguage: source,
      targetLanguage: target,
      monitor: (progress) =>
        progress.addEventListener("downloadprogress", ({ loaded }) => onProgress(loaded)),
    });
    try {
      await translator.translate(WARM_UP[source]);
    } catch (error) {
      translator.destroy();
      throw error;
    }
    return translator;
  }

  /** A translator that failed once may be dead, so the next session gets a new one. */
  async #translate(pair, line) {
    const entry = this.#entry(pair);
    const translator = await entry.created;
    try {
      return await translateRows(translator, line);
    } catch (error) {
      if (this.#entries.get(keyOf(pair)) === entry) {
        this.#entries.delete(keyOf(pair));
        translator.destroy();
      }
      throw error;
    }
  }

  async #free() {
    const created = [...this.#entries.values()].map((entry) => entry.created);
    this.#entries.clear();
    for (const { value } of await Promise.allSettled(created)) value?.destroy();
    if (!this.#sessions.size) this.#onIdle();
  }
}

/** Rows belong to different speakers. The leading dash stays out of the text the model sees. */
async function translateRows(translator, text) {
  const rows = [];
  for (const row of text.split("\n")) {
    const [, dash, words] = /^([-–—]?\s*)(.*)$/.exec(row);
    rows.push(dash + (await translator.translate(words)));
  }
  return rows.join("\n");
}
