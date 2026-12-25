import { errorMessage } from "./error-copy";
import type { AppSettings, UiSnapshot } from "./contracts";
import { resolveLanguage, sameLanguage, selectionValue } from "./languages";

export const sampleTranslations: Record<string, readonly string[]> = {
  cs: ["Zavři prosím dveře.", "Na mostě čeká kočka.", "Poslední vlak ještě neodjel."],
  fil: ["Pakisara ang pinto.", "May pusa sa tulay.", "Hindi pa umaalis ang huling tren."],
  id: ["Tolong tutup pintunya.", "Ada kucing di jembatan.", "Kereta terakhir belum berangkat."],
  it: [
    "Chiudi la porta, per favore.",
    "Sul ponte ci aspetta un gatto.",
    "L’ultimo treno deve ancora partire.",
  ],
  ms: [
    "Tolong tutup pintu itu.",
    "Ada kucing di atas jambatan.",
    "Kereta api terakhir belum bertolak.",
  ],
  nl: [
    "Doe de deur even dicht.",
    "Op de brug wacht een kat.",
    "De laatste trein is nog niet vertrokken.",
  ],
  pl: ["Zamknij proszę drzwi.", "Na moście czeka kot.", "Ostatni pociąg jeszcze nie odjechał."],
  pt: ["Fecha a porta, por favor.", "Há um gato na ponte.", "O último comboio ainda não partiu."],
  kk: ["Есікті жауып жіберші.", "Көпірде мысық отыр.", "Соңғы пойыз әлі кеткен жоқ."],
  mn: ["Хаалгаа хаагаарай.", "Гүүрэн дээр муур байна.", "Сүүлчийн галт тэрэг хөдлөөгүй байна."],
  ru: ["Закрой дверь, пожалуйста.", "На мосту сидит кошка.", "Последний поезд ещё не ушёл."],
  uk: ["Зачини двері, будь ласка.", "На мосту сидить кіт.", "Останній потяг ще не поїхав."],
  ta: ["கதவை மூடுங்கள்.", "பாலத்தில் ஒரு பூனை இருக்கிறது.", "கடைசி ரயில் இன்னும் கிளம்பவில்லை."],
  th: ["กรุณาปิดประตูด้วย", "มีแมวตัวหนึ่งอยู่บนสะพาน", "รถไฟขบวนสุดท้ายยังไม่ออก"],
  "zh-CN": [
    "先不提时钟塔，先把门关上。",
    "你听见了吗？外面有人在叫我们。",
    "如果现在出发，我们还能赶上末班车。",
  ],
  "zh-TW": [
    "先別提鐘塔，先把門關上。",
    "你聽見了嗎？外面有人在叫我們。",
    "如果現在出發，我們還趕得上末班車。",
  ],
  "ja-JP": [
    "時計塔の話は後だ、まずドアを閉めろ。",
    "聞こえた？ 外で誰かが僕たちを呼んでる。",
    "今出れば、まだ最終電車に間に合う。",
  ],
  "ko-KR": [
    "시계탑 이야기는 나중에 하고, 일단 문부터 닫아.",
    "들었어? 밖에서 누가 우리를 부르고 있어.",
    "지금 출발하면 막차를 아직 탈 수 있어.",
  ],
  "en-US": [
    "Forget the clock tower for now. Close the door first.",
    "Did you hear that? Someone outside is calling for us.",
    "If we leave now, we can still catch the last train.",
  ],
  "es-ES": [
    "Dejemos la torre del reloj para después. Cierra la puerta primero.",
    "¿Lo has oído? Alguien de fuera nos está llamando.",
    "Si salimos ahora, todavía llegaremos al último tren.",
  ],
  "fr-FR": [
    "La tour de l'horloge attendra. Ferme d'abord la porte.",
    "Tu as entendu ? Quelqu'un dehors nous appelle.",
    "Si on part maintenant, on peut encore attraper le dernier train.",
  ],
  "de-DE": [
    "Der Uhrturm kann warten. Schließ zuerst die Tür.",
    "Hast du das gehört? Draußen ruft jemand nach uns.",
    "Wenn wir jetzt losgehen, erwischen wir noch den letzten Zug.",
  ],
};

function clampRandomValue(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function pickSampleTranslation(
  sourceLanguage: string,
  targetLanguage: string,
  randomValue: number = Math.random(),
): { sourceLanguage: string; sourceText: string } {
  const selected = selectionValue(sourceLanguage);
  let sampleLanguage = selected;
  if (
    !resolveLanguage(targetLanguage) ||
    !Object.hasOwn(sampleTranslations, selected) ||
    sameLanguage(selected, targetLanguage)
  ) {
    // Setup can still have a stored tag when the catalog read failed.
    const english =
      resolveLanguage(targetLanguage)?.tag === "en" || /^en(?:-|$)/i.test(targetLanguage.trim());
    sampleLanguage = english ? "zh-CN" : "en-US";
  }
  const samples = sampleTranslations[sampleLanguage];
  const index = Math.min(
    samples.length - 1,
    Math.floor(clampRandomValue(randomValue) * samples.length),
  );
  return { sourceLanguage: sampleLanguage, sourceText: samples[index] };
}

type WizardTestResult = { translatedText?: string; latencyMs?: number };
export async function testSample(settings: AppSettings) {
  const result = await window.TauriBridge.invoke<WizardTestResult>("wizard_test_translation", {
    ...pickSampleTranslation(settings.sourceLanguage, settings.targetLanguage),
    targetLanguage: settings.targetLanguage,
  });
  if (!result.translatedText) throw new Error("The sample translation did not return text.");
  return result.latencyMs;
}

export async function runSampleTest(
  owner: { current(): UiSnapshot; publish(patch: Partial<UiSnapshot>): void },
  ready: () => Promise<unknown>,
) {
  owner.publish({ busy: "saving", notice: "Running a private sample translation…", error: null });
  try {
    await ready();
    const ms = await testSample(owner.current().settings);
    const latency = ms ? ` · ${ms} ms` : "";
    owner.publish({
      busy: "idle",
      notice: "Sample passed{latency}",
      noticeParameters: { latency },
    });
  } catch (error) {
    owner.publish({ busy: "idle", notice: null, error: errorMessage(error) });
  }
}
