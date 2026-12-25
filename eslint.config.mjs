// The lint rules for the app and the server. Warnings count as failures.
import expo from "eslint-config-expo/flat.js";
import prettier from "eslint-config-prettier";
import { defineConfig, globalIgnores } from "eslint/config";
import { configs } from "typescript-eslint";

export default defineConfig([
  globalIgnores(["**/node_modules/", "**/.next/", "**/.expo/", "**/dist/", "**/*.d.ts", "tools/"]),
  expo,
  {
    files: ["**/*.{ts,tsx}"],
    extends: [configs.strictTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/ban-ts-comment": [
        "error",
        { "ts-ignore": true, "ts-expect-error": true, "ts-nocheck": true },
      ],
    },
  },
  { rules: { "no-empty": ["error", { allowEmptyCatch: false }] } },
  prettier,
]);
