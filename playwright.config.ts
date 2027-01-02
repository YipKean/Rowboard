import { defineConfig } from "@playwright/test";
import { manualSaveState } from "./tests/support/manualSave";
import { serverViewsDir } from "./tests/support/serverViews";
import { postgresReviewOrigin, postgresReviewUrl } from "./tests/support/postgresReview";
export default defineConfig( {
	testDir: "./tests/e2e",
	globalSetup: "./tests/support/globalSetup.ts",
	fullyParallel: false,
	workers: 1,
	// GitHub's machine is slow and shared. A test that passes on its second try is listed as flaky, and
	// the "github" reporter names failed tests on the run's public page.
	retries: process.env.CI ? 1 : 0,
	reporter: process.env.CI ? [ [ "dot" ], [ "github" ] ] : "list",
	use: {
		baseURL: "http://127.0.0.1:3101",
		headless: true,
		storageState: manualSaveState,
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
		...( postgresReviewUrl
			? [
					{
						command: "npx next start -p 3105 -H 127.0.0.1",
						url: `${ postgresReviewOrigin }/api/health`,
						env: {
							RECEIVER_URL: "http://127.0.0.1:3100",
							DATA_DIR: "database",
							DATABASE_URL: postgresReviewUrl,
						},
						reuseExistingServer: false,
					},
				]
			: [] ),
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
		// Only welcome.spec.ts and demo-tour.spec.ts use this one: a public demo, which new visitors enter by the
		// welcome page.
		{
			command: "npx next start -p 3106",
			url: "http://127.0.0.1:3106/api/health",
			env: { RECEIVER_URL: "http://127.0.0.1:3100", DATA_DIR: "off", DEMO: "true" },
			reuseExistingServer: false,
		},
	],
} );
