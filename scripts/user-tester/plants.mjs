// Known problems, planted in a scratch copy of the app to test the testers.
// Each one is an exact edit, so a plant that no longer fits the source fails.

import { cp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));

export const plants = {
  "swapped-languages": {
    problem: "A Chinese PC starts with Chinese to English.",
    edits: [
      [
        "src/ui/setup-plan.ts",
        "  for (const tag of displayLanguages) {\n",
        '  if (displayLanguages[0]?.startsWith("zh"))\n    return { ...settings, sourceLanguage: "zh-CN", targetLanguage: "en-US" };\n  for (const tag of displayLanguages) {\n',
      ],
    ],
  },
  "silent-download": {
    problem: "The install says Preparing and its bar never moves.",
    edits: [
      [
        "src/ui/setup-steps.ts",
        "overallProgress(view.overall)",
        'overallProgress({ phase: "runtime", percent: 0 })',
      ],
      [
        "src/ui/setup-plan.ts",
        "if (item.transfer) return transferText",
        "if (item.transfer && !item.state) return transferText",
      ],
    ],
  },
  "dead-install": {
    problem: "Install looks ready but does nothing until the terms are accepted.",
    edits: [
      ["src/ui/setup-steps.ts", "const missing = missingAnswer(view);", 'const missing = "";'],
      [
        "src/ui/meowcal-setup.ts",
        '!this.askFor(".model-consent input")',
        "this.modelTermsAccepted",
      ],
    ],
  },
  "no-selector-hint": {
    problem: "The area selector does not say what to do.",
    edits: [
      [
        "src/styles/selector.css",
        null,
        "\n.instructions .hint-draw { display: none !important; }\n",
      ],
    ],
  },
  "faint-subtitle": {
    problem: "The translated line is tiny and grey.",
    edits: [
      [
        "src/styles/overlay.css",
        null,
        "\n.subtitle-container * { font-size: 11px !important; color: #6d7280 !important; }\n",
      ],
    ],
  },
  "hidden-focus": {
    problem: "The keyboard focus cannot be seen, and Continue cannot be reached with Tab.",
    edits: [
      [
        "src/ui/setup-steps.ts",
        'class="primary-button',
        'tabindex="-1" class="primary-button',
        "all",
      ],
      [
        "src/styles/controls.css",
        null,
        "\n*:focus-visible { outline: none !important; box-shadow: none !important; }\n",
      ],
    ],
  },
  "code-only-error": {
    problem: "A failed download shows a code and no words.",
    edits: [
      [
        "src/ui/setup-steps.ts",
        '<span class="support-message-text">${setupErrorText(view)}</span>',
        "",
        "all",
      ],
    ],
  },
  "wrong-start-word": {
    problem: "The button that starts translation in the selector says Cancel.",
    edits: [
      [
        "src/scripts/selector.js",
        "t(request?.startTranslation ? 'selector.start' : 'selector.use')",
        "t('selector.cancel')",
      ],
    ],
  },
};

const NEEDED = [
  "src",
  "src-tauri/src/config.rs",
  "src-tauri/src/config_store.rs",
  "core/config",
  "frontend-tests/subtitle-catalog.ts",
  "licenses",
  "services/feedback/markdown-contract.mjs",
  "package.json",
  "tsconfig.json",
];

/** A copy of the app in .local with one plant. `remove` deletes the copy. */
export async function plant(source, id) {
  const chosen = plants[id];
  if (!chosen) throw new Error(`Choose a plant: ${Object.keys(plants).join(", ")}.`);
  const root = path.join(repositoryRoot, ".local/user-tester/planted", id);
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true });
  for (const file of NEEDED)
    await cp(path.join(source, file), path.join(root, file), { recursive: true });
  await symlink(
    path.join(repositoryRoot, "node_modules"),
    path.join(root, "node_modules"),
    "junction",
  );
  for (const [file, ...change] of chosen.edits) {
    const target = path.join(root, file);
    await writeFile(target, edit(await readFile(target, "utf8"), ...change));
  }
  return { root, remove: () => rm(root, { recursive: true, force: true }) };
}

/** Replaces `find`, or adds to the end when `find` is null. */
export function edit(text, find, replacement, every) {
  if (find === null) return text + replacement;
  if (!text.includes(find)) throw new Error(`The plant no longer fits. Nothing says: ${find}`);
  return every ? text.replaceAll(find, () => replacement) : text.replace(find, () => replacement);
}
