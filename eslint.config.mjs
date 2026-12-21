import coreWebVitals from "eslint-config-next/core-web-vitals";
import { KINDS, UI_ALLOW } from "./eslint.ui-allowlist.mjs";
// Optional local-only ignore paths (never committed): tool pages that exist only on this machine.
const localIgnores = await import("./eslint.local-ignores.mjs").then((m) => m.IGNORES).catch(() => []);

const formatGuards = [
  { selector: "JSXOpeningElement[name.name='svg']", message: "Use <UiIcon> (add the icon there) instead of an inline <svg>." },
  { selector: "CallExpression[callee.property.name=/^toLocale(Date|Time)?String$/]", message: "Use a helper from src/lib/format-date.ts or format-number.ts." },
  { selector: "NewExpression[callee.object.name='Intl'][callee.property.name=/^(DateTimeFormat|NumberFormat)$/]", message: "Use a helper from src/lib/format-date.ts or format-number.ts." },
];

// Persisted app data goes through src/lib/store: no `.data` paths, and `localStorage` only in the files below.
const storeGuards = [
  { selector: "Identifier[name='localStorage']", message: "Keep account data with useSetting / useDeviceSetting (src/lib/store, src/lib/device-setting.ts), not in localStorage." },
  { selector: "Literal[value='.data']", message: "The `.data` folder belongs to src/lib/store: read and write datasets through dataset() and getSetting()." },
  { selector: "Literal[value=/\\x2f\\.data(\\x2f|$)|^\\.data\\x2f/]", message: "The `.data` folder belongs to src/lib/store: read and write datasets through dataset() and getSetting()." },
  { selector: "TemplateElement[value.raw=/\\x2f\\.data(\\x2f|$)|^\\.data\\x2f/]", message: "The `.data` folder belongs to src/lib/store: read and write datasets through dataset() and getSetting()." },
];

// Existing, deliberate users of the browser's localStorage: the sign-in token, device-only UI flags, PWA bookkeeping.
const dataGuards = storeGuards.filter((g) => !g.selector.includes("localStorage"));
const localStorageApp = [
  "src/app/page.tsx",
  "src/app/(app)/layout.tsx",
  "src/app/(app)/ads/page.tsx",
  "src/app/(auth)/register/page.tsx",
  "src/app/setup/page.tsx",
  "src/app/offline-draft/page.tsx",
  "src/components/layout/ThemeScript.tsx",
  "src/contexts/AuthContext.tsx",
  "src/contexts/QueryProvider.tsx",
  "src/hooks/useTheme.ts",
];
const localStorageLib = [
  "src/lib/device-setting.ts",
  "src/lib/ads/offline-draft-client.ts",
  "src/lib/api/client.ts",
  "src/lib/pwa/badge.ts",
  "src/lib/pwa/install-hint.ts",
  "src/lib/pwa/push-device.ts",
  "src/lib/pwa/share-inbox.ts",
  "src/lib/pwa/storage.ts",
];

// Windows, floating layers, form controls, buttons and tables come from src/components/ui. The exceptions (with their
// reasons) live in eslint.ui-allowlist.mjs; `allowed` drops the guards of the kinds a file may build itself.
const uiGuardsFor = (allowed = []) => Object.entries(KINDS)
  .filter(([kind]) => !allowed.includes(kind))
  .flatMap(([, { selectors, message }]) => selectors.map((selector) => ({ selector, message })));

// Files that may draw their own SVG or use Intl directly (the shared guards skip them); the UI guards skip them too.
const sharedIgnores = [
  "src/lib/**",
  // The demo seeding helper writes store files directly, mirroring the store's own test seeding
  "src/demo/seed-store.ts",
  ...localIgnores,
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
  "src/components/dashboard/widgets/series-chart/SeriesChart.tsx",
  "src/components/dashboard/widgets/quota/QuotaGauge.tsx",
  "src/components/dashboard/widgets/status/StatusDonut.tsx",
];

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
    ignores: sharedIgnores,
    rules: {
      "no-restricted-syntax": ["error", ...formatGuards, ...storeGuards],
    },
  },
  // Outside src/components/ui: no own windows, portals, form controls, buttons or tables
  {
    files: ["src/**/*.tsx"],
    ignores: [...sharedIgnores, "src/components/ui/**"],
    rules: {
      "no-restricted-syntax": ["error", ...formatGuards, ...storeGuards, ...uiGuardsFor()],
    },
  },
  // Server and shared code: the store folder owns `.data`; its tests are exempt
  {
    files: ["src/lib/**/*.ts", "src/lib/**/*.tsx", "src/app/api/**/*.ts"],
    ignores: ["src/lib/store/**", "**/__tests__/**"],
    rules: {
      "no-restricted-syntax": ["error", ...storeGuards],
    },
  },
  // The localStorage allowlist keeps every other guard of its folder
  {
    files: localStorageApp,
    rules: {
      "no-restricted-syntax": ["error", ...formatGuards, ...dataGuards, ...uiGuardsFor()],
    },
  },
  {
    files: localStorageLib,
    rules: {
      "no-restricted-syntax": ["error", ...dataGuards],
    },
  },
  // The files of eslint.ui-allowlist.mjs: their own kinds are off, every other guard of their folder stays
  ...UI_ALLOW.map(({ file, kinds }) => ({
    files: [file],
    rules: {
      "no-restricted-syntax": ["error", ...formatGuards, ...(localStorageApp.includes(file) ? dataGuards : storeGuards), ...uiGuardsFor(kinds)],
    },
  })),
  // A dashboard widget takes app code only through widgets/sdk.ts and UI only from @/components/ui; meta.ts builds its
  // looks with @/lib/dashboard/widget-define.
  {
    files: ["src/components/dashboard/widgets/*/**/*.ts", "src/components/dashboard/widgets/*/**/*.tsx"],
    ignores: ["**/__tests__/**"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [
          { regex: "^@/(?!components/ui$|lib/dashboard/widget-define$)", message: "A widget imports app code only through ../sdk (UI from @/components/ui, meta.ts from @/lib/dashboard/widget-define)." },
          { regex: "^\\.\\./(?!sdk$|scatter/|series-chart/|sample/)", message: "A widget imports only ../sdk, the shared chart parts (scatter, series-chart), the sample account (sample) and files of its own folder." },
        ],
      }],
    },
  },
];

export default eslintConfig;
