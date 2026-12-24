// Computers and films that a persona can sit in front of.

export const SCREEN = { width: 1280, height: 720 };
/** What a wait stands for. */
export const WAIT_SECONDS = 45;
/** The box that holds every line of a film that fills the screen. */
export const SUBTITLE = { x: 360, y: 610, width: 560, height: 44 };
/** Whether an area holds the whole line, give or take its edges. */
export function covers(area, line = SUBTITLE) {
  return (
    area.x <= line.x + 20 &&
    area.y <= line.y + 6 &&
    area.x + area.width >= line.x + line.width - 20 &&
    area.y + area.height >= line.y + line.height - 6
  );
}
/** A box around a line, as a user draws it: from one corner to the other. */
export const boxAround = ({ x, y, width, height }) => [
  x - 20,
  y - 10,
  x + width + 20,
  y + height + 6,
];
export const DRAWN = boxAround(SUBTITLE);

/** The films of an evening. `window` is where one plays that does not fill the screen. */
export const films = ({ film, nextFilm }) => (nextFilm ? [film, nextFilm] : [film]);
/** Where the lines of a film are on the screen. `line` is their box in the film itself. */
export function lineBox({ line = SUBTITLE, window }) {
  if (!window) return line;
  const scale = window.width / SCREEN.width;
  return {
    x: Math.round(window.x + line.x * scale),
    y: Math.round(window.y + line.y * scale),
    width: Math.round(line.width * scale),
    height: Math.round(line.height * scale),
  };
}

const ja = {
  language: "ja",
  name: "a Japanese animation",
  lines: [
    {
      original: "今出れば、まだ最終電車に間に合う。",
      "zh-CN": "现在出发的话，还能赶上末班车。",
      "en-US": "If we leave now, we can still catch the last train.",
    },
    { original: "" },
    {
      original: "約束したでしょう。絶対に帰るって。",
      "zh-CN": "我们约好了吧，一定会回去的。",
      "en-US": "You promised, didn’t you? That you would come home.",
    },
  ],
};
const en = {
  language: "en",
  name: "an English cartoon",
  lines: [
    {
      original: "We have to find the lighthouse before dark.",
      "zh-CN": "我们得在天黑前找到灯塔。",
    },
    { original: "" },
    { original: "Look! There is a light on the hill.", "zh-CN": "快看！山上有一盏灯。" },
  ],
};
const ko = {
  language: "ko",
  name: "a Korean drama",
  lines: [
    { original: "오늘은 꼭 말해야 할 게 있어요.", "zh-CN": "今天有件事我一定要告诉你。" },
    { original: "" },
    { original: "이 편지를 왜 이제야 보여 주는 거예요?", "zh-CN": "为什么现在才给我看这封信？" },
  ],
};
// Two short films for one evening. The lines of a film are equally long, so that an
// area around one of them holds the other.
const firstFilm = {
  language: "ja",
  name: "a Japanese animation",
  line: { x: 480, y: 610, width: 320, height: 44 },
  lines: [
    {
      original: "もう少しだけ待って。",
      "zh-CN": "再等我一会儿。",
      "en-US": "Wait just a little longer.",
    },
    {
      original: "あの店でまた会おう。",
      "zh-CN": "我们在那家店再见吧。",
      "en-US": "Let’s meet at that shop again.",
    },
    { original: "" },
  ],
};
const nextFilm = {
  language: "ja",
  name: "the next one, in a smaller window at another place",
  window: { x: 16, y: 56, width: 560 },
  line: { x: 378, y: 568, width: 524, height: 74 },
  lines: [
    {
      original: "やっと雨がやんだね。",
      "zh-CN": "雨终于停了。",
      "en-US": "The rain has finally stopped.",
    },
    {
      original: "明日は海に行きたい。",
      "zh-CN": "明天我想去海边。",
      "en-US": "I want to go to the sea tomorrow.",
    },
    { original: "" },
  ],
};

const zh = (source) => [
  ["原字幕", source],
  ["翻译为", "中文（简体）"],
];
const english = (source) => [
  ["Original subtitles", source],
  ["Translate into", "English"],
];

/** The words on buttons that some people look for. */
export const WORDS = {
  "zh-CN": {
    skip: "跳过",
    minimize: "最小化",
    find: "试试自动找字幕（测试版）",
    findSwitch: "自动寻找字幕",
    home: "首页",
    lastAreas: "使用上次区域",
    stop: "停止翻译",
    exit: "退出翻译",
    addArea: "添加字幕区域",
    redraw: "重新框选",
    close: "关闭",
  },
  "en-US": {
    skip: "Skip",
    minimize: "Minimize",
    find: "Try automatic finding (Beta)",
    findSwitch: "Find subtitles automatically",
    home: "Home",
    lastAreas: "Use last areas",
    stop: "Stop translation",
    exit: "Exit translation",
    addArea: "Add a subtitle area",
    redraw: "Redraw",
    close: "Close",
  },
};

/** What a tester is told about the moment when the test starts. */
const FIRST_RUN =
  "You have just installed an app called Meowcal Sub (妙影) and started it for the first time. The film is already playing behind it. You know nothing else about the app.";
const EVENING =
  "You have an app called Meowcal Sub (妙影) on this computer and have used it before. You have just opened it again. The first of tonight's two films is already playing behind it, and the second one starts by itself. About the app you remember only what is written above.";

/**
 * An evening of someone who comes back. `lastNight` is the area that the app kept,
 * and `warm` tells whether the translation model is still in memory.
 */
const evening = (locale, pair, extra) => ({
  pc: {
    locale,
    film: firstFilm,
    nextFilm,
    displays: 1,
    lastNight: { area: { x: 340, y: 600, width: 600, height: 60 }, warm: false },
    // Beside the next film, where the user left it.
    window: { x: 592, y: 80, width: 680, height: 500 },
    trayIcon: true,
  },
  pair,
  situation: EVENING,
  ...extra,
});

/** `pair` is what the user must set: the label on the button and the language. */
export const scenarios = {
  "zh-anime": { pc: { locale: "zh-CN", film: ja, displays: 1 }, pair: zh("日语") },
  "zh-cartoon": { pc: { locale: "zh-CN", film: en, displays: 1 }, pair: zh("英语") },
  "zh-korean": { pc: { locale: "zh-CN", film: ko, displays: 1 }, pair: zh("韩语") },
  "en-anime": { pc: { locale: "en-US", film: ja, displays: 1 }, pair: english("Japanese") },
  "en-keyboard": {
    pc: { locale: "en-US", film: ja, displays: 1 },
    pair: english("Japanese"),
    keyboard: true,
  },
  "zh-bad-network": {
    pc: { locale: "zh-CN", film: ja, displays: 1, downloadFails: true },
    pair: zh("日语"),
  },
  "zh-evening": evening("zh-CN", zh("日语")),
  "en-evening-keyboard": evening("en-US", english("Japanese"), { keyboard: true }),
};

export const situation = (scenario) => scenario.situation ?? FIRST_RUN;

/**
 * Whether the user has what they came for: a translated line of every film. An
 * evening also ends, with the session stopped and the app's window closed.
 * `seen` counts the translated lines of each film.
 */
export function reached(scenario, { seen, session, windowOpen }) {
  const watched = films(scenario.pc).every((_, index) => seen[index] > 0);
  return watched && (!scenario.pc.lastNight || (!session && !windowOpen));
}
