import { html } from "lit";
import { t } from "../i18n";

const maxInputBytes = 12 * 1024 * 1024;
const maxEdge = 1440;
const maxDataUrlLength = 22 + 4 * 1024 * 1024;

export async function prepareFeedbackImage(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > maxInputBytes) {
    throw new Error("invalid feedback image");
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("cannot prepare feedback image");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("cannot encode feedback image"));
      }, "image/png");
    });
    if (png.size > 3 * 1024 * 1024) throw new Error("feedback image too large");
    const image = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("cannot read feedback image"));
      reader.readAsDataURL(png);
    });
    if (image.length > maxDataUrlLength) throw new Error("feedback image too large");
    return image;
  } finally {
    bitmap.close();
  }
}

export function renderFeedbackImage(
  image: string,
  busy: boolean,
  choose: (file: File) => void,
  remove: () => void,
) {
  return html`<div class="feedback-image-picker">
    <label class="field">
      <span>${t("Attach an image")}</span>
      <input
        type="file"
        accept="image/png,image/jpeg,image/webp"
        ?disabled=${busy}
        @change=${(event: Event) => {
          const input = event.currentTarget as HTMLInputElement;
          const file = input.files?.[0];
          input.value = "";
          if (file) choose(file);
        }}
      />
    </label>
    <p class="feedback-muted">${t("You can also paste a screenshot. Images are private.")}</p>
    ${
      image
        ? html`<img src=${image} alt=${t("Attached image")} />
            <button type="button" class="secondary-button compact" @click=${remove}>
              ${t("Remove image")}
            </button>`
        : null
    }
  </div>`;
}

export function feedbackImageFromPaste(event: ClipboardEvent): File | undefined {
  const image = Array.from(event.clipboardData?.files ?? []).find((file) =>
    file.type.startsWith("image/"),
  );
  if (image) event.preventDefault();
  return image;
}
