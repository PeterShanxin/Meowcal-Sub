import js from "@eslint/js";
import globals from "globals";

const browser = { ...globals.browser, chrome: "readonly" };

export default [
  { ignores: ["**/vendor/**", "**/node_modules/**"] },
  js.configs.recommended,
  { languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: browser } },
  { files: ["**/content/*.js"], languageOptions: { sourceType: "script" } },
  {
    files: ["**/engine/local-worker.js"],
    languageOptions: { sourceType: "script", globals: globals.worker },
  },
  {
    files: ["**/*.mjs"],
    languageOptions: { globals: { ...globals.node, ...browser, caption: "readonly" } },
  },
  {
    files: ["**/tests/browser/translator-stub.js"],
    languageOptions: { sourceType: "script" },
  },
];
