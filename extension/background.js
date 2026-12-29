// Connects the page that is being translated to the Meowcal program on this computer. An open
// connection to a native program also keeps this worker running.
import { HOST, errorCode } from "./native.js";

let current = null;

function connect(page) {
  const host = chrome.runtime.connectNative(HOST);
  const end = (error) => {
    if (current?.page !== page) return;
    current = null;
    host.disconnect();
    if (error) page.postMessage({ error });
    page.disconnect();
  };
  // One translation at a time: every host process holds its own copy of the AI model.
  current?.end("moved");
  current = { page, end };

  host.onMessage.addListener((reply) => page.postMessage(reply));
  host.onDisconnect.addListener(() => {
    end(errorCode(chrome.runtime.lastError?.message));
  });
  page.onMessage.addListener((request) => host.postMessage(request));
  page.onDisconnect.addListener(() => end());
}

chrome.runtime.onConnect.addListener(connect);
