import js from "@eslint/js";
import globals from "globals";
export default [
  { ignores: ["coverage/**", ".husky/**"] },
  js.configs.recommended,
  { languageOptions: { globals: globals.node } },
];
