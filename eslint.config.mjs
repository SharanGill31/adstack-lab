import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Architecture rule: core, features and config are framework-agnostic and
  // vendor-free. Vendors are reached only through the interfaces in core/types.ts.
  {
    files: ["src/ads/core/**/*.ts", "src/ads/features/**/*.ts", "src/ads/config/**/*.ts"],
    ignores: ["**/*.test.ts", "**/*.test.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["react", "react-dom", "react/*", "next", "next/*"], message: "core/features/config must not depend on React or Next." },
            { group: ["prebid.js", "prebid.js/*", "@iabtechlabtcf/*", "web-vitals"], message: "Vendor packages belong in src/ads/providers or src/ads/consent." },
            { group: ["**/providers/**", "**/consent/**", "**/react/**", "**/runtime", "**/testing/**"], message: "core/features/config may only import core, features and config." },
          ],
        },
      ],
      "no-restricted-globals": [
        "error",
        { name: "window", message: "Use the injected AdEnv." },
        { name: "document", message: "Use the injected AdEnv." },
        { name: "googletag", message: "GPT is reached through the AdServer interface." },
        { name: "pbjs", message: "Prebid is reached through the HeaderBidder interface." },
        { name: "__tcfapi", message: "The CMP is reached through the ConsentProvider interface." },
        { name: "localStorage", message: "Storage belongs in a provider." },
      ],
      "no-restricted-properties": [
        "error",
        { object: "Date", property: "now", message: "Use AdEnv.now() so tests control time." },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Playwright output:
    "playwright-report/**",
    "test-results/**",
  ]),
]);

export default eslintConfig;
