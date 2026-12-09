type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

/** On several screens the selector opens on the one holding the main window, which may not be the video's. */
export async function showScreenHint(invoke: Invoke): Promise<void> {
  const hint = document.querySelector<HTMLElement>("#screen-hint");
  if (!hint) return;
  try {
    const context = await invoke<{ multipleDisplays: boolean } | null>("get_display_context");
    hint.hidden = !context?.multipleDisplays;
  } catch (error) {
    hint.hidden = true;
    console.warn("Display context unavailable", error);
  }
}
