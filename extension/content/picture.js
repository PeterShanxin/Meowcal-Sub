// Takes pictures of a video and turns what Core reads in them into subtitle lines.
(() => {
  if (globalThis.meowcalPicture) return;

  const TAKE_EVERY_MS = 150;
  const ANSWER_LIMIT_MS = 30_000;
  const MAX_WIDTH = 1280;
  // A pixel counts as changed past this difference, and a picture past this share of pixels.
  const PIXEL_DIFFERENCE = 24;
  const CHANGED_SHARE = 0.001;
  const COMPARED_BYTES = 16;
  // Text this close to the current line may be that line with a letter misread.
  const CLOSE_TEXT = 0.8;
  const MAX_HEIGHT = 1024;

  let nextId = 1;

  /** The part of the video that is read, as shares of its picture. */
  const LOWER_THIRD = { left: 0.04, top: 0.66, width: 0.92, height: 0.32 };

  function changed(before, after) {
    if (before?.length !== after.length) return true;
    let count = 0;
    // Green carries most of the brightness.
    for (let index = 1; index < after.length; index += COMPARED_BYTES) {
      if (Math.abs(before[index] - after[index]) > PIXEL_DIFFERENCE) count += 1;
    }
    return count > (after.length / COMPARED_BYTES) * CHANGED_SHARE;
  }

  /** How much two lines share, from 0 to 1. Core may read one letter differently each time. */
  function likeness(first, second) {
    const longest = Math.max(first.length, second.length);
    if (!longest) return 1;
    let row = Array.from({ length: second.length + 1 }, (_, index) => index);
    for (let i = 1; i <= first.length; i += 1) {
      const next = [i];
      for (let j = 1; j <= second.length; j += 1) {
        const replaced = row[j - 1] + (first[i - 1] === second[j - 1] ? 0 : 1);
        next.push(Math.min(replaced, row[j] + 1, next[j - 1] + 1));
      }
      row = next;
    }
    return 1 - row.at(-1) / longest;
  }

  /** What two readings of one line have in common. Dashes and dots come and go. */
  const lettersOf = (text) => text.replace(/[^\p{L}\p{N}]+/gu, "");

  /**
   * Decides when what Core read is a new line. A small change, or no text at all, has to be read
   * twice, because Core can misread a letter, or miss a line, while the scene behind it moves.
   */
  class LineWatch {
    #current = "";
    #candidate = null;

    /** Returns `true` for a new line, `false` for no change, and `null` to look again. */
    read(text) {
      const letters = lettersOf(text);
      if (letters === this.#current) {
        this.#candidate = null;
        return false;
      }
      const doubtful =
        this.#current && (!letters || likeness(this.#current, letters) >= CLOSE_TEXT);
      if (doubtful && letters !== this.#candidate) {
        this.#candidate = letters;
        return null;
      }
      this.#current = letters;
      this.#candidate = null;
      return true;
    }
  }

  class Camera {
    #canvas = document.createElement("canvas");
    #context = this.#canvas.getContext("2d", { willReadFrequently: true });

    /** Throws a `SecurityError` for a video that another site serves without permission. */
    take(video, area) {
      const { videoWidth, videoHeight } = video;
      const width = Math.round(videoWidth * area.width);
      const height = Math.round(videoHeight * area.height);
      const scale = Math.min(1, MAX_WIDTH / width, MAX_HEIGHT / height);
      const size = [Math.round(width * scale), Math.round(height * scale)];
      if (!size[0] || !size[1]) return null;
      if (this.#canvas.width !== size[0]) this.#canvas.width = size[0];
      if (this.#canvas.height !== size[1]) this.#canvas.height = size[1];
      const from = [videoWidth * area.left, videoHeight * area.top, width, height];
      this.#context.drawImage(video, ...from, 0, 0, ...size);
      return this.#context.getImageData(0, 0, ...size);
    }
  }

  /** Where the text is, as shares of the whole picture's height. */
  const boxOf = (lines, area) => ({
    top: area.top + area.height * Math.min(...lines.map(({ top }) => top)),
    bottom: area.top + area.height * Math.max(...lines.map(({ bottom }) => bottom)),
  });

  /** How much a picture is scaled to fill its element, for each CSS `object-fit`. */
  const SCALES = {
    contain: (x, y) => Math.min(x, y),
    cover: (x, y) => Math.max(x, y),
    none: () => 1,
    "scale-down": (x, y) => Math.min(1, x, y),
  };

  /** One part of a computed `object-position`, in pixels. Other forms than these are rare. */
  function offset(position, free) {
    const value = Number.parseFloat(position);
    if (Number.isNaN(value) || position.startsWith("calc")) return free / 2;
    return position.endsWith("%") ? (free * value) / 100 : value;
  }

  /** Where the picture is on the page. It can be smaller or larger than the video element. */
  function pictureRect(video) {
    const { left, top, width, height } = video.getBoundingClientRect();
    const { videoWidth, videoHeight } = video;
    const { objectFit, objectPosition } = getComputedStyle(video);
    const scaleOf = SCALES[objectFit];
    if (!videoWidth || !scaleOf) return { left, top, width, height };
    const scale = scaleOf(width / videoWidth, height / videoHeight);
    const size = { width: videoWidth * scale, height: videoHeight * scale };
    const [x, y] = objectPosition.split(" ");
    return {
      left: left + offset(x, width - size.width),
      top: top + offset(y ?? "50%", height - size.height),
      ...size,
    };
  }

  function readable(video) {
    if (!video.videoWidth) return true;
    try {
      new Camera().take(video, { left: 0, top: 0, width: 0.01, height: 0.01 });
      return true;
    } catch {
      return false;
    }
  }

  /** `send` passes one picture to Core. Its answer has to come back through `receive`. */
  function pictureSource(video, area, send, joinRows) {
    const camera = new Camera();
    let timer = null;
    let onLine;
    let last = null;
    let pending = null;
    let sentAt = 0;
    let watch = new LineWatch();

    const take = () => {
      if (pending !== null) return;
      const at = Date.now();
      const picture = camera.take(video, area);
      if (!picture || !changed(last, picture.data)) return;
      last = picture.data;
      pending = nextId;
      nextId += 1;
      sentAt = performance.now();
      const { width, height, data } = picture;
      send({ id: pending, width, height, pixels: new Uint8Array(data.buffer).toBase64(), at });
    };
    return {
      continues: () => false,
      /** Core has a limit of its own. Past this one, it no longer answers at all. */
      isStuck: () => pending !== null && performance.now() - sentAt > ANSWER_LIMIT_MS,
      receive({ id, lines }) {
        if (id !== pending) return;
        pending = null;
        const read = joinRows(lines.map((line) => line.text));
        const text = lettersOf(read) ? read : "";
        const isNew = watch.read(text);
        // An unchanged picture is not sent again by itself.
        if (isNew === null) last = null;
        if (isNew) onLine({ text, upcoming: [], box: text ? boxOf(lines, area) : null });
      },
      /** After a jump, a picture that is still being read shows the old place. */
      read() {
        pending = null;
        last = null;
        watch = new LineWatch();
      },
      isLive: () => video.isConnected && !video.mediaKeys,
      start(callback) {
        onLine = callback;
        timer = setInterval(take, TAKE_EVERY_MS);
        take();
      },
      stop: () => clearInterval(timer),
    };
  }

  globalThis.meowcalPicture = {
    LOWER_THIRD,
    LineWatch,
    changed,
    pictureRect,
    pictureSource,
    readable,
  };
})();
