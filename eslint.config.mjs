import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import recast from "./eslint/plugin.mjs";

const tsFiles = ["**/*.{ts,tsx}"];
const withFiles = (configs, files) => configs.map((config) => ({ ...config, files }));

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "formal/**",
      ".vite-temp/**",
      "bench/*.json",
      "coverage/**",
    ],
  },

  // Type-aware TypeScript rules. This is what lets the lint catch floating
  // promises, non-Error throws, and non-exhaustive discriminated unions instead
  // of only surface syntax.
  ...withFiles([js.configs.recommended, ...tseslint.configs.recommendedTypeChecked], tsFiles),
  {
    files: tsFiles,
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      globals: { ...globals.node, ...globals.browser },
    },
    plugins: {
      "react-hooks": reactHooks,
      recast,
    },
    rules: {
      // ---- correctness -----------------------------------------------------
      "@typescript-eslint/no-floating-promises": ["error", { ignoreVoid: true }],
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/only-throw-error": "error",
      "@typescript-eslint/switch-exhaustiveness-check": ["error", { considerDefaultExhaustiveForUnions: true }],
      "@typescript-eslint/no-implied-eval": "error",
      "@typescript-eslint/no-redundant-type-constituents": "error",
      "@typescript-eslint/no-base-to-string": "error",
      "@typescript-eslint/require-await": "off",
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-useless-assignment": "off",
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-var": "error",
      "prefer-const": ["error", { destructuring: "all" }],

      // ---- hygiene ---------------------------------------------------------
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", caughtErrors: "none", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/consistent-type-imports": ["warn", { prefer: "type-imports", fixStyle: "inline-type-imports" }],
      "no-console": ["warn", { allow: ["warn", "error", "info"] }],

      // ---- React -----------------------------------------------------------
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",

      // ---- Recast guard rails ---------------------------------------------
      "recast/no-effect": "error",
      "recast/no-index-key": "error",
      "recast/no-inline-memo-deps": "error",
      "recast/no-json-deep-clone": "error",
      "recast/no-linear-lookup-in-loop": "warn",
      "recast/no-inline-provider-value": "error",
      "recast/no-blocking-render-io": "error",
      "recast/no-render-time-work": "error",
      "recast/sql-template-guard": "error",
      // Enabled once every component reads a slice instead of the whole store.
      "recast/no-whole-store-subscription": "error",
    },
  },

  // Web code must never reach into the server implementation. The API is the
  // boundary; importing server modules silently drags Node-only code into the
  // bundle and bypasses the token check.
  {
    files: ["src/server/index.ts"],
    rules: {
      "no-console": "off",
    },
  },
  {
    files: ["src/web/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/server/**", "../server/*", "../../server/*", "../../../server/*"],
              message: "The web client talks to the server through src/web/api.ts. Importing server code pulls Node-only modules into the browser bundle and skips the API contract.",
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: "dangerouslySetInnerHTML bypasses React's escaping. Render structured content instead; if raw HTML is unavoidable, sanitise it and document the trust boundary.",
        },
        {
          selector: "CallExpression[callee.property.name='includes'][callee.object.type='ArrayExpression']",
          message: "Searching a literal array on every call is a hidden linear scan. Hoist a Set or use an object/Map lookup.",
        },
      ],
    },
  },

  // Tests, benchmarks and scripts are allowed to be pragmatic: fixtures use
  // JSON values and `any` inside assertions, and benchmarks intentionally mix
  // sync SQLite calls with async IO.
  {
    files: ["tests/**/*.ts", "bench/**/*.ts", "scripts/**/*.ts", "vite.config.ts"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      "@typescript-eslint/no-floating-promises": "off",
      "no-console": "off",
      "recast/no-effect": "off",
      "recast/no-index-key": "off",
      "recast/no-blocking-render-io": "off",
    },
  },

  // The lint rules themselves are plain ESM and run under Node.
  {
    files: ["**/*.mjs"],
    languageOptions: {
      globals: { ...globals.node },
      ecmaVersion: "latest",
      sourceType: "module",
    },
    rules: {
      "no-console": "off",
      "no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
  },
);
