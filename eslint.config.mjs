// The lint rules for the app and the server. Warnings count as failures.
import expo from "eslint-config-expo/flat.js";
import prettier from "eslint-config-prettier";
import { defineConfig, globalIgnores } from "eslint/config";
import { configs } from "typescript-eslint";

const typedInputOnly = {
  selector:
    ":matches(ImportSpecifier[imported.name='TextInput']:not([local.name='TextInput']), JSXOpeningElement[name.name='TextInput'], JSXMemberExpression[property.name='TextInput'])",
  message: "Use TypedInput from app/ui/typed-input.tsx, so no typed letter gets lost.",
};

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
      // The app carries pictures, and the map's letters, as files.
      "@typescript-eslint/no-require-imports": ["error", { allow: ["\\.(png|pbf)$"] }],
      // Node's test runner waits for each test() itself.
      "@typescript-eslint/no-floating-promises": [
        "error",
        { allowForKnownSafeCalls: [{ from: "package", package: "node:test", name: "test" }] },
      ],
    },
  },
  {
    files: ["server/src/**/*.{ts,tsx,js,jsx,mts,cts,mjs,cjs}"],
    ignores: ["server/src/actions/repeat/request.ts", "**/*.test.{ts,tsx,js,jsx,mts,cts,mjs,cjs}"],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          property: "$transaction",
          message: "Use inTransaction from actions/repeat/request.ts for the shared time limits.",
        },
      ],
    },
  },
  {
    files: ["app/**/*.tsx"],
    ignores: ["app/ui/typed-input.tsx"],
    rules: {
      "no-restricted-syntax": ["error", typedInputOnly],
    },
  },
  {
    // Colors come from the theme, so every screen works in all four. app/ui/README.md says how.
    files: ["app/screens/**/*.{ts,tsx}"],
    // Home was built before this rule. #187 moves it over and takes this line out.
    ignores: ["app/screens/home/home.tsx", "**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        // A later block replaces the one above for the same file, so this repeats its rule.
        typedInputOnly,
        ...["Literal[value=", "TemplateElement[value.raw="].map((text) => ({
          selector: `${text}/^#[0-9a-f]{3,4}$|#([0-9a-f]{6}|[0-9a-f]{8})\\b|\\b(rgb|hsl)a?\\(/i]`,
          message: "Use a color from useTheme() instead of a raw one. See app/ui/README.md.",
        })),
      ],
    },
  },
  { rules: { "no-empty": ["error", { allowEmptyCatch: false }] } },
  prettier,
]);
