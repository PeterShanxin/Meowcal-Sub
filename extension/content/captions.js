// Finds the video on the page and the captions the page already provides for it.
(() => {
  if (globalThis.meowcalCaptions) return;

  // Text drawn by the page's own player. The class names are not a documented interface: YouTube's
  // match Firefox's picture-in-picture caption reader, Bilibili's come from user scripts.
  const SITES = [
    {
      host: /(^|\.)youtube\.com$/,
      player: "#movie_player, #shorts-player",
      lines: ".caption-visual-line",
      hide: ".caption-window",
      available: (player) => shown(player.querySelector(".ytp-subtitles-button")),
      on: (player) =>
        player.querySelector(".ytp-subtitles-button").getAttribute("aria-pressed") === "true",
    },
    {
      host: /(^|\.)bilibili\.com$/,
      player: ".bpx-player-container",
      lines: ".bili-subtitle-x-subtitle-panel-text, .bpx-player-subtitle-panel-text",
      hide: ".bili-subtitle-x-subtitle-panel-position, .bpx-player-subtitle-panel-position",
      available: (player) => shown(player.querySelector(".bpx-player-ctrl-subtitle")),
      on(player) {
        return Boolean(player.querySelector(this.lines));
      },
      offReason: "captions-off-bilibili",
    },
  ];

  // Automatic captions grow word by word. Wait for a pause in the changes before translating.
  const SETTLE_MS = 150;
  const LONGEST_WAIT_MS = 600;
  // After a jump the player may still show the old caption for a moment.
  const AFTER_SEEK_MS = 500;
  const PAGE_FIGHT_MS = 250;
  const UPCOMING_CUES = 4;
  const SAMPLE_CUES = 10;
  const CJK = /[\u3040-\u30ff\u3400-\u9fff]/;

  /** False for a removed video and for one that moved to a picture-in-picture window. */
  const onThisPage = (video) =>
    video.isConnected && video.ownerDocument === document && !video.mediaKeys;

  function shown(element) {
    return Boolean(element?.getClientRects().length);
  }

  /** One subtitle wrapped over several rows becomes one line; two speakers stay on two. */
  function joinRows(rows) {
    const texts = rows.map((row) => row.replace(/\s+/g, " ").trim()).filter(Boolean);
    if (texts.length > 1 && texts.every((text) => /^[-–—]/.test(text))) return texts.join("\n");
    return texts.reduce((line, text) => {
      if (!line) return text;
      return CJK.test(line.at(-1)) && CJK.test(text[0]) ? line + text : `${line} ${text}`;
    }, "");
  }

  function cueText(cue) {
    if (!cue.getCueAsHTML) return joinRows(cue.text.split("\n"));
    const content = cue.getCueAsHTML();
    for (const reading of content.querySelectorAll("rt")) reading.remove();
    return joinRows(content.textContent.split("\n"));
  }

  const linesOf = (cues) => [...(cues ?? [])].map(cueText).filter(Boolean);

  /** The largest video. A playing one counts more, but a small clip never beats a paused film. */
  function findVideo() {
    const weight = (video) => {
      const { width, height } = video.getBoundingClientRect();
      return width * height * (video.paused || video.ended ? 1 : 4);
    };
    return [...document.querySelectorAll("video")]
      .filter((video) => weight(video) > 0)
      .sort((a, b) => weight(b) - weight(a))[0];
  }

  function readableTracks(video) {
    const failed = new Set(
      [...video.querySelectorAll("track")]
        .filter((element) => element.readyState === HTMLTrackElement.ERROR)
        .map((element) => element.track),
    );
    return [...video.textTracks].filter(
      (track) => ["subtitles", "captions"].includes(track.kind) && !failed.has(track),
    );
  }

  function pagePlayer(video) {
    const site = SITES.find(({ host }) => host.test(location.hostname));
    const player = site && video.closest(site.player);
    return player && site.available(player) ? { site, player } : null;
  }

  /** What the popup can offer for this frame. `reason` says why `captions` is empty. */
  function scan() {
    const video = findVideo();
    if (!video) return { area: 0, captions: [], reason: "no-video" };
    const { width, height } = video.getBoundingClientRect();
    const area = width * height;
    if (video.mediaKeys) return { area, captions: [], reason: "protected" };

    const tracks = readableTracks(video);
    if (tracks.length) {
      const captions = tracks.map((track) => ({
        label: track.label || track.language,
        language: track.language,
        showing: track.mode === "showing",
        sample: linesOf(track.cues).slice(0, SAMPLE_CUES).join(" "),
      }));
      return { area, captions };
    }

    const page = pagePlayer(video);
    if (!page) return { area, captions: [], reason: "no-captions" };
    if (!page.site.on(page.player)) {
      return { area, captions: [], reason: page.site.offReason ?? "captions-off" };
    }
    const sample = readRows(page);
    return { area, captions: [{ label: "", language: "", showing: true, sample }] };
  }

  /** Opens the caption the user chose, or its closest match after the video changed. */
  function open(video, wanted) {
    if (video.mediaKeys) return null;
    const tracks = readableTracks(video);
    const track =
      tracks.find(
        ({ label, language }) => label === wanted.label && language === wanted.language,
      ) ?? tracks.find(({ language }) => language === wanted.language);
    if (track) return trackSource(video, track);
    const page = pagePlayer(video);
    return page && !tracks.length ? pageSource(video, page) : null;
  }

  function trackSource(video, track) {
    const modes = new Map();
    let onLine;
    let timer;

    // `hidden` keeps cues firing without the browser drawing them under the translation.
    const keepHidden = () => {
      for (const item of video.textTracks) {
        if (!modes.has(item)) modes.set(item, item.mode);
        if (item === track) {
          if (item.mode !== "hidden") item.mode = "hidden";
        } else if (item.mode === "showing") {
          item.mode = "disabled";
        }
      }
    };
    // The page may set the modes back each time. Answering at once would never end.
    const keepHiddenSoon = () => {
      clearTimeout(timer);
      timer = setTimeout(keepHidden, PAGE_FIGHT_MS);
    };
    const read = () => {
      const later = [...(track.cues ?? [])].filter((cue) => cue.startTime > video.currentTime);
      onLine({
        text: linesOf(track.activeCues).join("\n"),
        upcoming: linesOf(later.slice(0, UPCOMING_CUES)),
      });
    };

    return {
      grows: false,
      read,
      isLive: () => onThisPage(video) && readableTracks(video).includes(track),
      start(callback) {
        onLine = callback;
        keepHidden();
        track.addEventListener("cuechange", read);
        video.textTracks.addEventListener("change", keepHiddenSoon);
        video.textTracks.addEventListener("addtrack", keepHiddenSoon);
        read();
      },
      stop() {
        clearTimeout(timer);
        track.removeEventListener("cuechange", read);
        video.textTracks.removeEventListener("change", keepHiddenSoon);
        video.textTracks.removeEventListener("addtrack", keepHiddenSoon);
        for (const [item, mode] of modes) item.mode = mode;
      },
    };
  }

  function readRows({ site, player }) {
    return joinRows([...player.querySelectorAll(site.lines)].map((row) => row.textContent));
  }

  function pageSource(video, page) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`${page.site.hide} { visibility: hidden !important; }`);
    let onLine;
    let seen = null;
    let settlingSince = null;
    let timer;

    const settle = () => {
      settlingSince = null;
      onLine({ text: seen, upcoming: [] });
    };
    const check = () => {
      const text = readRows(page);
      if (text === seen) return;
      seen = text;
      onLine({ text, upcoming: [], settling: true });
      clearTimeout(timer);
      const now = performance.now();
      settlingSince ??= now;
      timer = setTimeout(settle, Math.min(SETTLE_MS, settlingSince + LONGEST_WAIT_MS - now));
    };
    const observer = new MutationObserver(check);

    return {
      grows: true,
      read() {
        clearTimeout(timer);
        timer = setTimeout(settle, AFTER_SEEK_MS);
      },
      isLive: () => onThisPage(video) && shown(page.player),
      start(callback) {
        onLine = callback;
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        observer.observe(page.player, { childList: true, characterData: true, subtree: true });
        check();
      },
      stop() {
        observer.disconnect();
        clearTimeout(timer);
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter((item) => item !== sheet);
      },
    };
  }

  globalThis.meowcalCaptions = { findVideo, joinRows, open, scan };
})();
