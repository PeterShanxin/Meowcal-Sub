// Computers and films that a persona can sit in front of.

export const SCREEN = { width: 1280, height: 720 };
/** The box that holds every line of every film. */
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
/** A box around the subtitle, as a user draws it: from one corner to the other. */
export const DRAWN = [340, 600, 940, 660];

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
  "zh-CN": { skip: "跳过", minimize: "最小化", find: "试试自动找字幕（测试版）" },
  "en-US": { skip: "Skip", minimize: "Minimize", find: "Try automatic finding (Beta)" },
};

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
};
