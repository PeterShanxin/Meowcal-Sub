import { html } from "lit";
import { styleMap } from "lit/directives/style-map.js";
import { resolveLanguage } from "./languages";
import { subtitleTextStyle } from "./subtitle-text";

/** One line of film dialogue in every language of the catalog. */
export const lastTrain: Readonly<Record<string, string>> = {
  ar: "لم ينطلق القطار الأخير بعد.",
  bn: "শেষ ট্রেন এখনও ছাড়েনি।",
  bo: "མེ་འཁོར་མཐའ་མ་ད་དུང་ཐོན་མེད།",
  cs: "Poslední vlak ještě neodjel.",
  de: "Der letzte Zug ist noch da.",
  en: "The last train hasn’t left yet.",
  es: "El último tren aún no ha salido.",
  fa: "آخرین قطار هنوز نرفته است.",
  fil: "Hindi pa umaalis ang huling tren.",
  fr: "Le dernier train n’est pas parti.",
  gu: "છેલ્લી ટ્રેન હજી ઊપડી નથી.",
  he: "הרכבת האחרונה עוד לא יצאה.",
  hi: "आखिरी ट्रेन अभी नहीं गई।",
  id: "Kereta terakhir belum berangkat.",
  it: "L’ultimo treno deve ancora partire.",
  ja: "最終電車はまだ出ていない。",
  kk: "Соңғы пойыз әлі кеткен жоқ.",
  km: "រថភ្លើងចុងក្រោយមិនទាន់ចេញទេ។",
  ko: "막차는 아직 안 떠났어.",
  mn: "Сүүлчийн галт тэрэг хөдлөөгүй байна.",
  mr: "शेवटची ट्रेन अजून गेली नाही.",
  ms: "Kereta api terakhir belum bertolak.",
  my: "နောက်ဆုံးရထား မထွက်သေးဘူး။",
  nl: "De laatste trein is nog niet weg.",
  pl: "Ostatni pociąg jeszcze nie odjechał.",
  pt: "O último comboio ainda não partiu.",
  ru: "Последний поезд ещё не ушёл.",
  ta: "கடைசி ரயில் இன்னும் புறப்படவில்லை.",
  te: "చివరి రైలు ఇంకా బయలుదేరలేదు.",
  th: "รถไฟขบวนสุดท้ายยังไม่ออก",
  tr: "Son tren henüz kalkmadı.",
  ug: "ئاخىرقى پويىز تېخى ماڭمىدى.",
  uk: "Останній потяг ще не поїхав.",
  ur: "آخری ٹرین ابھی روانہ نہیں ہوئی۔",
  vi: "Chuyến tàu cuối vẫn chưa chạy.",
  yue: "尾班車仲未開。",
  "zh-Hans": "末班车还没开。",
  "zh-Hant": "末班車還沒開。",
};

function line(language: string) {
  const text = lastTrain[resolveLanguage(language)?.tag ?? ""];
  if (!text) return null;
  const { lang, dir, fontFamily, translate } = subtitleTextStyle(language, "Segoe UI", 1);
  return { text, lang, dir, style: styleMap({ fontFamily, translate }) };
}

type Line = NonNullable<ReturnType<typeof line>>;

/** What the chosen pair does to a line, or null until the language list has loaded. */
export function homeLines(sourceLanguage: string, targetLanguage: string) {
  const source = line(sourceLanguage);
  const target = line(targetLanguage);
  return source && target ? { source, target } : null;
}

export function subtitleLine({ text, lang, dir, style }: Line) {
  return html`<p class="home-original" lang=${lang} dir=${dir} style=${style}>${text}</p>`;
}

export function subtitleHeading({ text, lang, dir, style }: Line) {
  return html`<h1
    id="home-title"
    tabindex="-1"
    class=${text.length > 16 ? "home-long" : ""}
    lang=${lang}
    dir=${dir}
    style=${style}
  >
    ${text}
  </h1>`;
}

/** Roughly how wide a label is in the 15px of a button, in pixels. */
const labelWidth = (text: string, latin: number) =>
  [...text].reduce((sum, char) => sum + (/[\u2e80-\uffef]/.test(char) ? 15 : latin), 0);

/**
 * Whether Start and Use last areas go one above the other beside the drawing. It is
 * decided from the resting label, so the buttons stay put when that one changes.
 */
export const stacksButtons = (action: string, lastAreas: string) =>
  labelWidth(action + lastAreas, 7.9) > 230;

/** What the bar measures in the smallest window. */
export const SMALL_BAR = 502;

/**
 * How much of the bar its controls need. "wide" fits every label in the default
 * window, "tight" leaves the last-areas button its icon there, and "stacked"
 * needs a second row in small windows. `actions` holds what the main button says now
 * and at rest, so the bar keeps its rows from one state to the next. `room` is what the
 * bar measures, by default in the 680px window.
 */
export function barFit(languageNames: string[], actions: string[], lastAreas: string, room = 612) {
  const width = (text: string) => labelWidth(text, 7.2);
  const need = width(languageNames.join("")) + Math.max(...actions.map(width)) + 246;
  const last = lastAreas ? 58 : 0;
  if (need + last + 18 + width(lastAreas) <= room) return "wide";
  return need + last <= room ? "tight" : "stacked";
}
