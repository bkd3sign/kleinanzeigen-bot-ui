import coreWebVitals from "eslint-config-next/core-web-vitals";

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
  ...coreWebVitals,
  {
    rules: {
      "@next/next/no-img-element": "off",
      // eslint-config-next 16 turns on the React compiler rules; the 100+ findings
      // they produce are a separate cleanup, not part of the dependency bump.
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/refs": "off",
      "react-hooks/globals": "off",
      "react-hooks/preserve-manual-memoization": "off",
      "react-hooks/immutability": "off",
      "react-hooks/incompatible-library": "off",
      "react-hooks/purity": "off",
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
      "src/components/ui/Sparkline/Sparkline.tsx",
      "src/components/dashboard/widgets/price-projection/PriceChart.tsx",
      "src/components/dashboard/widgets/price-views/PriceViewsChart.tsx",
      "src/components/dashboard/widgets/age-interest/AgeInterestChart.tsx",
      "src/components/dashboard/widgets/daily-totals/DailyTotalsChart.tsx",
      "src/components/dashboard/widgets/quota/QuotaGauge.tsx",
      "src/components/dashboard/widgets/status/StatusDonut.tsx",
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
  // A dashboard widget takes app code only through widgets/sdk.ts and UI only from @/components/ui; meta.ts builds its
  // looks with @/lib/dashboard/widget-define.
  {
    files: ["src/components/dashboard/widgets/*/**/*.ts", "src/components/dashboard/widgets/*/**/*.tsx"],
    ignores: ["**/__tests__/**"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [
          { regex: "^@/(?!components/ui$|lib/dashboard/widget-define$)", message: "A widget imports app code only through ../sdk (UI from @/components/ui, meta.ts from @/lib/dashboard/widget-define)." },
          { regex: "^\\.\\./(?!sdk$|scatter/)", message: "A widget imports only ../sdk, the shared scatter styles, and files of its own folder." },
        ],
      }],
    },
  },
];

export default eslintConfig;
