import { selectionValue } from "./languages";
import { sampleTranslations } from "./sample-translations";

// The eight source languages already have authored sample dialogue for Setup.
const targetSamples: Record<string, string> = {
  ar: "عاد القارب إلى الميناء.",
  bn: "কাগজের নৌকা ভাসছে।",
  bo: "ཤོག་གྲུ་ཆུ་ལ་གཡེང་།",
  cs: "Papírová loďka pluje pod mostem.",
  fa: "قایق کاغذی به پل رسید.",
  fil: "Dumaan ang bangkang papel sa ilalim ng tulay.",
  gu: "કાગળની હોડી પુલ નીચેથી પસાર થઈ.",
  he: "סירת הנייר הגיעה לגשר.",
  hi: "कागज़ की नाव पुल तक पहुँची।",
  id: "Perahu kertas itu melewati jembatan.",
  it: "La barca di carta passa sotto il ponte.",
  km: "ទូកក្រដាសអណ្តែតលើទឹក។",
  mr: "कागदी होडी पुलाजवळ आली.",
  ms: "Perahu kertas itu sampai di jambatan.",
  my: "စက္ကူလှေလေးရေပေါ်မှာမျောနေတယ်။",
  nl: "Het papieren bootje drijft onder de brug.",
  pl: "Papierowa łódka płynie pod mostem.",
  pt: "O barco de papel passa sob a ponte.",
  ru: "Бумажная лодка плывёт под мостом.",
  ta: "காகிதப் படகு பாலத்தை அடைந்தது.",
  te: "కాగితపు పడవ వంతెన దగ్గరకు వచ్చింది.",
  th: "เรือกระดาษลอยผ่านสะพานเก่า",
  tr: "Kâğıt kayık köprünün altından geçti.",
  ug: "قەغەز كېمە كۆۋرۈكتىن ئۆتتى.",
  uk: "Паперовий човник пливе під мостом.",
  ur: "کاغذ کی کشتی پل تک پہنچ گئی۔",
  vi: "Chiếc thuyền giấy trôi qua cầu.",
  yue: "紙船漂過舊橋，岸邊盞燈著咗。",
};

export function subtitlePreview(target: string) {
  const value = selectionValue(target);
  return sampleTranslations[value]?.[0] ?? targetSamples[value];
}
