/** What Home shows by itself, the most pressing first. */
export type Prompt = "usage" | "areas" | "find" | "themes" | "update";

let settled = false;
let shown: Prompt | null = null;

/** In one run of the app, Home shows at most one of them unasked. */
export const promptTurn = {
  /** Nothing else shows before it is known whether the statistics question is due. */
  settle(asksForUsage: boolean): void {
    settled = true;
    if (asksForUsage) shown ??= "usage";
  },
  free(prompt: Prompt): boolean {
    return settled && (shown === null || shown === prompt);
  },
  holds(prompt: Prompt): boolean {
    return shown === prompt;
  },
  take(prompt: Prompt): void {
    shown ??= prompt;
  },
};
