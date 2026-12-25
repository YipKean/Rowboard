import { defineConfig } from "@playwright/test";
import { serverViewsDir } from "./tests/support/serverViews";
export default defineConfig( {
	testDir: "./tests/e2e",
	globalSetup: "./tests/support/globalSetup.ts",
	fullyParallel: false,
	workers: 1,
	use: {
		baseURL: "http://127.0.0.1:3101",
		headless: true,
		channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
	},
	webServer: [
		{
			command: "node tests/receiverFixture.cjs",
			url: "http://127.0.0.1:3100/health",
			reuseExistingServer: false,
		},
		{
			command: "npx next start -p 3101",
			url: "http://127.0.0.1:3101/api/health",
			env: { RECEIVER_URL: "http://127.0.0.1:3100", DATA_DIR: "off" },
			reuseExistingServer: false,
		},
		{
			command: "npx next start -p 3102",
			url: "http://127.0.0.1:3102/api/health",
			env: { RECEIVER_URL: "http://127.0.0.1:3100", DATA_DIR: serverViewsDir },
			reuseExistingServer: false,
		},
		// Only live-sources.spec.ts uses these two: a second receiver, and a dashboard that lists it.
		{
			command: "node tests/receiverFixture.cjs",
			url: "http://127.0.0.1:3103/health",
			env: { FIXTURE_PORT: "3103", FIXTURE_TOKEN: "shop-test" },
			reuseExistingServer: false,
		},
		{
			command: "npx next start -p 3104",
			url: "http://127.0.0.1:3104/api/health",
			env: {
				RECEIVER_URL: "http://127.0.0.1:3100",
				LIVE_SOURCES: JSON.stringify( [
					{ id: "shop", label: "Shop phone", url: "http://127.0.0.1:3103" },
				] ),
				DATA_DIR: "off",
			},
			reuseExistingServer: false,
		},
	],
} );
