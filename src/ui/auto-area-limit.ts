import { t } from "../i18n";

export const AUTO_AREA_LIMIT_DEFAULT = 2;
const MAX_LIMITED = 6;

/** `0` means no limit. Anything unusable falls back to the default. */
export function normalizeAutoAreaLimit(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : AUTO_AREA_LIMIT_DEFAULT;
}

export function autoAreaLimitChoices(): { value: string; name: string }[] {
  return [
    ...Array.from({ length: MAX_LIMITED }, (_, index) => ({
      value: String(index + 1),
      name: String(index + 1),
    })),
    { value: "0", name: t("No limit") },
  ];
}
