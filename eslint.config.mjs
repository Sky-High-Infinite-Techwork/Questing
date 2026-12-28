// The lint rules for the app and the server. Warnings count as failures.
import expo from "eslint-config-expo/flat.js";
import prettier from "eslint-config-prettier";
import { defineConfig, globalIgnores } from "eslint/config";
import { configs } from "typescript-eslint";

export default defineConfig([
  globalIgnores([
    "**/node_modules/",
    "**/.next/",
    "**/.expo/",
    "**/dist/",
    "**/*.d.ts",
    "tools/",
    "server/prisma/generated/",
  ]),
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
      // Node's test runner waits for each test() itself.
      "@typescript-eslint/no-floating-promises": [
        "error",
        { allowForKnownSafeCalls: [{ from: "package", package: "node:test", name: "test" }] },
      ],
    },
  },
  {
    files: ["app/**/*.tsx"],
    ignores: ["app/ui/typed-input.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            ":matches(ImportSpecifier[imported.name='TextInput']:not([local.name='TextInput']), JSXOpeningElement[name.name='TextInput'], JSXMemberExpression[property.name='TextInput'])",
          message: "Use TypedInput from app/ui/typed-input.tsx, so no typed letter gets lost.",
        },
      ],
    },
  },
  { rules: { "no-empty": ["error", { allowEmptyCatch: false }] } },
  prettier,
]);
