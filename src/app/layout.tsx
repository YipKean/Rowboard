import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import "./globals.css";
export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
	const t = await getTranslations( "common.application" );
	return { title: t( "title" ), description: t( "description" ), robots: { index: false, follow: false } };
}
export default async function RootLayout( { children }: { children: React.ReactNode } ) {
	const locale = await getLocale();

	return (
		<html lang={ locale }>
			<body>
				<NextIntlClientProvider locale={ locale }>{ children }</NextIntlClientProvider>
			</body>
		</html>
	);
}
