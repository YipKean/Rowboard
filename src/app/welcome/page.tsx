import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import WelcomePage from "@/features/welcome/WelcomePage";
import { WELCOME_PATH } from "@/lib/welcome/welcomeVisit";

// The proxy answers "not found" here unless the server is a public demo.

export async function generateMetadata(): Promise<Metadata> {
	const t = await getTranslations( "welcome.meta" );
	// The dashboard asks search engines to stay away. This page is meant to be found.
	return {
		title: t( "title" ),
		description: t( "description" ),
		robots: { index: true, follow: true },
		alternates: { canonical: WELCOME_PATH },
	};
}

export default function Page() {
	return <WelcomePage />;
}
