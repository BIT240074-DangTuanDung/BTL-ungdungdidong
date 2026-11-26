import { config, configs } from "typescript-eslint";
export default config(
  {
    ignores: [
      "node_modules/**",
      "node_modules_backup/**",
      "dist/**",
      "prisma/**",
    ],
  },
  ...configs.recommended,
  {
    files: ["**/*.ts"],
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_" },
      ],
    },
  },
);
