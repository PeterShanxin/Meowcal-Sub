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
  // The mirror serves GitHub's own signatures, and every package is verified
  // against the release key whichever source delivered it.
  //
  // Packages are fetched by `download_update` rather than the plugin's own
  // download, which applies the check's timeout to the whole transfer.
  // `download_update` resumes a dropped connection where it stopped, and goes
  // on from what the other source or an earlier try left.
  const updater = () => window.__TAURI__?.updater;
  const bridge = window.TauriBridge;
  if (!bridge?.isTauri || !updater()) {
    return;
  }
  const core = () => window.__TAURI__.core;
  const checkMirror = async (timeout) => {
    const metadata = await core().invoke("check_mirror_update", {
      timeoutMs: timeout,
    });
    return metadata ? new (updater().Update)(metadata) : null;
  };
  const download = (update, onProgress) => {
    const onEvent = new (core().Channel)();
    onEvent.onmessage = onProgress;
    return core().invoke("download_update", { rid: update.rid, onEvent });
  };
  const pendingUpdate = (update, timeout, fromMirror) => {
    // Kept after a failed download, so that the next try starts at the mirror.
    let mirrored = null;
    // Only the version the user agreed to install may come from the mirror.
    const findMirrored = async () => {
      const found = fromMirror ? null : await checkMirror(timeout).catch(() => null);
      if (!found || found.version === update.version) return found;
      await found.close().catch(() => {});
      return null;
    };
    return {
      version: update.version,
      notes: update.body || null,
      install: async (onProgress) => {
        let source = mirrored ?? update;
        const packageRid = await download(source, onProgress).catch(async (error) => {
          if (source === mirrored) {
            source = update;
          } else {
            mirrored = await findMirrored();
            if (!mirrored) throw error;
            source = mirrored;
          }
          return download(source, onProgress).catch((fallbackError) => {
            // A network error at the fallback must not hide a rejected signature.
            throw error === "UPDATE_UNVERIFIED" ? error : fallbackError;
          });
        });
        // The Finished event can arrive after the command rejection.
        try {
          await core().invoke("install_update", { rid: source.rid, packageRid });
        } catch {
          throw new Error("UPDATE_INSTALL_FAILED");
        }
      },
      close: async () => {
        await mirrored?.close().catch(() => {});
        await update.close();
      },
    };
  };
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
