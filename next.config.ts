import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

import { version } from "./package.json";

const config: NextConfig = {
	env: { NEXT_PUBLIC_APP_VERSION: version },
	// For the Docker image. Vercel packages the app its own way and sets VERCEL while building.
	output: process.env.VERCEL ? undefined : "standalone",
	poweredByHeader: false,
	// Together these stop `next dev` from adding an AGENTS.md to the project.
	agentRules: false,
	experimental: { agentUpgrade: false },
	allowedDevOrigins: [ "127.0.0.1", process.env.DEV_ALLOWED_ORIGINS, process.env.DEV_LAN_ORIGINS ]
		.join( "," )
		.split( "," )
		.map( ( hostname ) => hostname.trim() )
		.filter( Boolean ),
};

const withNextIntl = createNextIntlPlugin( "./src/lib/i18n/request.ts" );

export default withNextIntl( config );
