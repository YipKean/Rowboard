import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import linkPreview from "@/features/welcome/link-preview.png";
import { isDemoServer } from "@/lib/demo/demoMode";
import "./globals.css";
export const dynamic = "force-dynamic";

/** What a shared link to a public demo shows. Link previews open the dashboard's address without the headers
 * of a visitor, so they never reach the welcome page that visitors see first. */
async function _demoPreview(): Promise<Metadata["openGraph"]> {
	const t = await getTranslations( "welcome.meta" );
	return {
		type: "website",
		title: t( "title" ),
		description: t( "description" ),
		siteName: "Rowboard",
		images: [
			{
				url: linkPreview.src,
				width: linkPreview.width,
				height: linkPreview.height,
				alt: t( "pictureAlt" ),
			},
		],
	};
}

export async function generateMetadata(): Promise<Metadata> {
	const t        = await getTranslations( "common.application" );
	const metadata = {
		title: t( "title" ),
		description: t( "description" ),
		robots: { index: false, follow: false },
	};
	return isDemoServer() ? { ...metadata, openGraph: await _demoPreview() } : metadata;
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
