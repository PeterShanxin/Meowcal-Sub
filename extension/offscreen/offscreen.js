// Runs translation for every tab, so a page reload does not reload a model.
import { LocalTranslator } from "../engine/local-translator.js";
import { TranslatorPool } from "../engine/translator-pool.js";

const pool = new TranslatorPool({
  factories: { builtin: globalThis.Translator, local: LocalTranslator },
  onIdle: () => window.close(),
});

chrome.runtime.onConnect.addListener((port) => {
  const session = pool.open(JSON.parse(port.name), (reply) => port.postMessage(reply));
  port.onMessage.addListener(({ lines }) => session.want(lines));
  port.onDisconnect.addListener(() => session.close());
});
