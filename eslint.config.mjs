import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  {
    ignores: [
      ".next/**",
      ".worktrees/**",
      "docker/export/**",
      "users/**",
      ".temp/**",
      "node_modules/**",
    ],
  },
  ...compat.extends("next/core-web-vitals"),
  {
    rules: {
      "@next/next/no-img-element": "off",
    },
  },
  // Shared building blocks only: icons via UiIcon, dates and numbers via src/lib/format-*.ts
  {
    files: ["src/**/*.tsx", "src/**/*.ts"],
    ignores: [
      "src/lib/**",
      // API routes render no UI (e.g. Intl.DateTimeFormat validates a time zone there)
      "src/app/api/**",
      "**/__tests__/**",
      "src/components/ui/UiIcon/UiIcon.tsx",
      // Charts and the logo draw their own SVG geometry
      "src/components/ui/BrandMark/BrandMark.tsx",
      "src/components/dashboard/PriceProjection.tsx",
      "src/components/dashboard/Sparkline.tsx",
      "src/components/dashboard/StatusDonut.tsx",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: "JSXOpeningElement[name.name='svg']", message: "Use <UiIcon> (add the icon there) instead of an inline <svg>." },
        { selector: "CallExpression[callee.property.name=/^toLocale(Date|Time)?String$/]", message: "Use a helper from src/lib/format-date.ts or format-number.ts." },
        { selector: "NewExpression[callee.object.name='Intl'][callee.property.name=/^(DateTimeFormat|NumberFormat)$/]", message: "Use a helper from src/lib/format-date.ts or format-number.ts." },
      ],
    },
  },
];

export default eslintConfig;
