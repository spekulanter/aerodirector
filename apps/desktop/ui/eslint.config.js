import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**", "src/bindings.ts"] },
  ...tseslint.configs.recommended,
  {
    rules: {
      // Interface-shape adapters and stubs must accept intentionally ignored parameters.
      "@typescript-eslint/no-unused-vars": ["error", { args: "none", caughtErrors: "none" }],
    },
  },
);
