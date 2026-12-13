// In-app update sources for the native app. Loads after `tauri-bridge.js`
// and adds `TauriBridge.updates`; browser mode leaves it undefined.
(function () {
  "use strict";

  // In-app update. The plugins publish themselves on `window.__TAURI__`
  // because the app builds with `withGlobalTauri`, so there is nothing to
  // import - but a build without the plugins registered would leave these
  // undefined, and the Settings screen has to degrade rather than throw.
  //
  // `check()` resolves to null when the endpoint answered and this install is
  // already current. Older plugin builds returned an object with
  // `available: false` instead, so both are treated as "nothing to do".
  //
  // GitHub is asked first. When it cannot be reached, or its download fails,
  // the release mirror (`check_mirror_update`) is asked for the same release.
  // The mirror serves GitHub's own signatures, and the updater verifies every
  // package against the release key whichever source delivered it.
  const updater = () => window.__TAURI__?.updater;
  const bridge = window.TauriBridge;
  if (!bridge?.isTauri || !updater()) {
    return;
  }
  const checkMirror = async (timeout) => {
    const metadata = await window.__TAURI__.core.invoke("check_mirror_update", {
      timeoutMs: timeout,
    });
    return metadata ? new (updater().Update)(metadata) : null;
  };
  const pendingUpdate = (update, timeout, fromMirror) => ({
    version: update.version,
    notes: update.body || null,
    // Download requests have their own lifetime, separate from the check timeout.
    install: async (onProgress) => {
      if (fromMirror) {
        return update.downloadAndInstall(onProgress);
      }
      try {
        await update.download(onProgress);
      } catch (downloadError) {
        // Only the version the user agreed to install may come from
        // the mirror; anything else keeps the GitHub failure.
        const mirrored = await checkMirror(timeout).catch(() => null);
        if (!mirrored || mirrored.version !== update.version) {
          await mirrored?.close().catch(() => {});
          throw downloadError;
        }
        return mirrored.downloadAndInstall(onProgress);
      }
      return update.install();
    },
    close: () => update.close(),
  });
  bridge.updates = {
    currentVersion: () => window.__TAURI__.app.getVersion(),
    check: async (options) => {
      let update;
      let fromMirror = false;
      try {
        update = await updater().check(options);
      } catch (githubError) {
        try {
          update = await checkMirror(options?.timeout);
          fromMirror = true;
        } catch {
          throw githubError;
        }
      }
      if (!update || update.available === false) {
        return null;
      }
      return pendingUpdate(update, options?.timeout, fromMirror);
    },
    restart: () => window.__TAURI__.process.relaunch(),
  };
})();
