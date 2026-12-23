import { downloadBytes, planLocal } from "./local-models.js";
import { loadModel, LocalEngineError } from "./local-store.js";

// The models translate one sentence at a time. Given more, they often drop the first one.
// An ellipsis, a title ("Mr."), and an initial ("J.") do not end a sentence.
const SENTENCE_BREAK =
  /(?<=[。！？])\s*(?=[^\s。！？」』”’）])|(?<=[.!?])(?<!\.\.|\b(?:Mr|Mrs|Ms|Dr|Prof|St|\p{Lu})\.)\s+(?=\P{Ll})/u;

const FULL_WIDTH = { ",": "，", "?": "？", "!": "！", ":": "：", ";": "；" };

/** The models mix ASCII punctuation into Chinese and Japanese. */
function fixPunctuation(text) {
  return text.replace(
    /(?<=[\u3040-\u30ff\u3400-\u9fff”」』])[,?!:;]\s?/g,
    (mark) => FULL_WIDTH[mark[0]],
  );
}

/** On-device translator with the shape of the browser's built-in `Translator`. */
export class LocalTranslator {
  #worker = new Worker(new URL("./local-worker.js", import.meta.url));
  #pending = new Map();
  #nextId = 0;
  #closed = null;
  #writesFullWidth;

  constructor(targetLanguage) {
    this.#writesFullWidth = ["zh", "ja"].includes(targetLanguage);
    this.#worker.onmessage = ({ data: { id, result, error } }) => {
      const { resolve, reject } = this.#pending.get(id);
      this.#pending.delete(id);
      if (error) reject(new LocalEngineError("engine-failed", error));
      else resolve(result);
    };
    this.#worker.onerror = (event) =>
      this.#close(new LocalEngineError("engine-failed", event.message));
  }

  static async create({ sourceLanguage, targetLanguage, monitor }) {
    const plan = planLocal(sourceLanguage, targetLanguage);
    const progress = new EventTarget();
    monitor(progress);
    const total = downloadBytes(plan);
    let received = 0;
    const onBytes = (count) => {
      received += count;
      const loaded = received / total;
      progress.dispatchEvent(new ProgressEvent("downloadprogress", { loaded, total: 1 }));
    };
    const buffers = await Promise.all(plan.map((id) => loadModel(id, onBytes)));

    const translator = new LocalTranslator(targetLanguage);
    try {
      await translator.#request({ buffers }, buffers.flat());
    } catch (error) {
      translator.destroy();
      throw error;
    }
    return translator;
  }

  /** Each line of `text` is translated on its own, so join wrapped lines before the call. */
  async translate(text) {
    const lines = text.split("\n").map((line) => line.split(SENTENCE_BREAK));
    const translated = await this.#request({ texts: lines.flat() });
    const spacing = this.#writesFullWidth ? "" : " ";
    const result = lines
      .map((sentences) => translated.splice(0, sentences.length).join(spacing))
      .join("\n");
    return this.#writesFullWidth ? fixPunctuation(result) : result;
  }

  destroy() {
    this.#close(new LocalEngineError("engine-destroyed", "Translator was destroyed"));
  }

  #request(message, transfer = []) {
    if (this.#closed) return Promise.reject(this.#closed);
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#worker.postMessage({ id, ...message }, transfer);
    });
  }

  #close(error) {
    this.#closed ??= error;
    this.#worker.onmessage = null;
    this.#worker.terminate();
    for (const { reject } of this.#pending.values()) reject(this.#closed);
    this.#pending.clear();
  }
}
