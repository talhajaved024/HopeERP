import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/** Modules that must never end up in a client bundle. */
const serverOnlyModules = [
  "@/lib/api-client",
  "@/lib/auth",
  "@/lib/server/*",
  "server-only",
  "next/headers",
];

/**
 * Lists the portal shows come from the database through GET /v1/lookups (useLookups()), never
 * from constants. (Status codes stay in @hope/shared for the API's validation and for types.)
 */
const sharedLookupLists = {
  name: "@hope/shared",
  importNames: ["PAYMENT_STATUSES", "PROJECT_STATUSES", "RECEIPT_STATUSES", "IMAGE_STAGES", "IMPORT_STATUSES"],
  message: "Read this list from the database: useLookups() (components/shell/lookups-context).",
};
const sonner = {
  name: "sonner",
  message: "Import { toast } from '@/components/ui/toaster' (keeps the CSP-safe stylesheet setup).",
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      "react/no-danger": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": ["error", { prefer: "type-imports" }],
      "no-console": ["error", { allow: ["warn", "error"] }],
      "no-restricted-imports": ["error", { paths: [sonner, sharedLookupLists] }],
    },
  },
  {
    // Client-side code: features, UI kit and shell components.
    files: ["src/features/**/*.{ts,tsx}", "src/components/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [sonner, sharedLookupLists],
          patterns: [
            {
              group: serverOnlyModules,
              message: "Server-only module: call the API through '@/lib/bff-client' from client code.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/components/ui/toaster.tsx"],
    rules: { "no-restricted-imports": "off" },
  },
  {
    files: ["**/*.{jsx,tsx}"],
    ignores: ["src/components/ui/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...Object.entries({ select: "Select or SearchableSelect", details: "Collapsible", progress: "Progress" })
          .map(([tag, component]) => ({
            selector: `JSXOpeningElement[name.name='${tag}']`,
            message: `Use ${component} from components/ui.`,
          })),
        ...Object.entries({ date: "DatePicker", checkbox: "Checkbox or Switch", radio: "RadioGroup", range: "Slider", number: "NumberInput", search: "SearchInput" })
          .map(([type, component]) => ({
            selector: `JSXOpeningElement[name.name=/^(input|Input)$/] > JSXAttribute[name.name='type']:matches([value.value='${type}'],[value.expression.value='${type}'])`,
            message: `Use ${component} from components/ui.`,
          })),
      ],
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "coverage/**"]),
]);

export default eslintConfig;
