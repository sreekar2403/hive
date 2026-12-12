// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/.stage-app/**",
      "**/.next/**",
      "**/out/**",
      "**/node_modules/**",
      "**/*.tsbuildinfo",
      ".hive-cache/**",
      "storage/**",
      // The staged app: a copy of the workspace, built for the installer.
      "packages/client/.stage-app/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
  {
    files: ["packages/client/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
    },
  },
  {
    files: ["packages/server/**/*.ts"],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    // Plain CommonJS node scripts: start-server.js and the hive launcher.
    files: ["*.js", "bin/*.js", "bin/**/*.js"],
    languageOptions: {
      globals: globals.node,
      sourceType: "commonjs",
    },
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  {
    // The launcher's tests are ES modules: vitest cannot be require()d.
    files: ["bin/**/*.test.js"],
    languageOptions: {
      globals: globals.node,
      sourceType: "module",
    },
  },
  {
    // The packaging script: an ES module that runs under plain node.
    files: ["packages/client/scripts/**/*.mjs"],
    languageOptions: {
      globals: globals.node,
      sourceType: "module",
    },
  },
);
