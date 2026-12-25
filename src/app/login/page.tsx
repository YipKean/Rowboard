import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import LoginForm from "@/components/account/LoginForm";
import { safeNextPath } from "@/lib/session/session";

export async function generateMetadata(): Promise<Metadata> {
	const t = await getTranslations( "account.login" );
	return { title: t( "title" ) };
}

export default async function LoginPage( {
	searchParams,
}: {
	searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
} ) {
	return <LoginForm next={ safeNextPath( ( await searchParams ).next ) } />;
}
