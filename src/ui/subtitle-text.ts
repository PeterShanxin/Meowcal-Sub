import { resolveLanguage } from "./languages";

const indic = '"Nirmala UI"';
const scriptFonts: Record<string, string> = {
  Hans: '"Microsoft YaHei UI"',
  Hant: '"Microsoft JhengHei UI"',
  Jpan: '"Yu Gothic UI"',
  Kore: '"Malgun Gothic"',
  Thai: '"Leelawadee UI"',
  Khmr: '"Khmer UI", "Leelawadee UI"',
  Mymr: '"Myanmar Text"',
  Tibt: '"Microsoft Himalaya"',
  Deva: indic,
  Beng: indic,
  Gujr: indic,
  Taml: indic,
  Telu: indic,
};

export function subtitleTextStyle(target: string, preferred: string, size: number) {
  const language = resolveLanguage(target);
  const script = language?.script ?? "";
  const fonts = [
    target && preferred !== "Segoe UI" ? preferred : "",
    '"Segoe UI"',
    scriptFonts[script],
    "sans-serif",
  ];
  return {
    lang: language?.tag ?? target,
    dir: language ? (script === "Arab" || script === "Hebr" ? "rtl" : "ltr") : "auto",
    fontFamily: fonts.filter(Boolean).join(", "),
    // Himalaya's letter bodies are small and sit low in a Windows line box.
    fontSize: `${script === "Tibt" ? size * 1.3 : size}px`,
    translate: script === "Tibt" ? "0 -0.2em" : "",
  };
}

export function styleSubtitleText(
  element: HTMLElement,
  target: string,
  font: string,
  size: number,
) {
  const { lang, dir, fontFamily, fontSize, translate } = subtitleTextStyle(target, font, size);
  if (lang) element.lang = lang;
  else element.removeAttribute("lang");
  element.dir = dir;
  Object.assign(element.style, { fontFamily, fontSize, translate });
}
