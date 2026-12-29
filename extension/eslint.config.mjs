import js from "@eslint/js";
import globals from "globals";

const browser = { ...globals.browser, chrome: "readonly" };

export default [
  { ignores: ["**/target/**"] },
  js.configs.recommended,
  { languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: browser } },
  { files: ["**/content/*.js"], languageOptions: { sourceType: "script" } },
  {
    files: ["**/*.mjs"],
    languageOptions: { globals: { ...globals.node, ...browser, caption: "readonly" } },
  },
];
