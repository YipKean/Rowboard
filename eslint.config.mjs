import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";
import { alignEquals } from "./scripts/alignEquals.mjs";
export default defineConfig( [
	...nextVitals,
	...nextTypescript,
	{ files: [ "tests/*.cjs" ], rules: { "@typescript-eslint/no-require-imports": "off" } },
	{
		rules: {
			curly: [ "error", "all" ],
			eqeqeq: [ "error", "always" ],
			camelcase: [ "error", { properties: "never" } ],
			"no-var": "error",
			"prefer-const": "error",
			"no-debugger": "error",
			"no-eval": "error",
			"no-implied-eval": "error",
			"no-new-func": "error",
			// Warnings only: existing code is over these limits.
			"no-console": [ "warn", { allow: [ "warn", "error" ] } ],
			"no-nested-ternary": "warn",
			complexity: [ "warn", 10 ],
			"max-depth": [ "warn", 3 ],
			"max-lines-per-function": [ "warn", { max: 50, skipBlankLines: true, skipComments: true } ],
		},
	},
	{
		// Command-line scripts report through the console.
		files: [ "scripts/**", "tests/unit/scripts/**" ],
		rules: { "no-console": "off" },
	},
	{
		// A describe block groups tests; its length says nothing.
		files: [ "tests/**" ],
		rules: { "max-lines-per-function": "off" },
	},
	{
		rules: {
			"space-in-parens": [ "error", "always" ],
			"array-bracket-spacing": [ "error", "always" ],
			"computed-property-spacing": [ "error", "always" ],
			"template-curly-spacing": [ "error", "always" ],
		},
	},
	{
		files: [ "**/*.{jsx,tsx}" ],
		rules: { "react/jsx-curly-spacing": [ "error", { when: "always", children: true } ] },
	},
	{
		plugins: { local: { rules: { "align-equals": alignEquals } } },
		rules: { "local/align-equals": "error" },
	},
	{
		files: [ "src/**/model/**/*.{js,jsx,ts,tsx}" ],
		rules: {
			"no-restricted-globals": [
				"error",
				{
					checkGlobalObject: true,
					globals: [
						"window",
						"document",
						"navigator",
						"location",
						"history",
						"localStorage",
						"sessionStorage",
						"indexedDB",
						"caches",
						"fetch",
					],
				},
			],
		},
	},
	globalIgnores( [
		".next/**",
		"public/service-worker.js",
		"playwright-report/**",
		"test-results/**",
		"next-env.d.ts",
	] ),
] );
