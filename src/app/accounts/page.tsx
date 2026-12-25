import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import AccountsPage from "@/components/account/AccountsPage";

export async function generateMetadata(): Promise<Metadata> {
	const t = await getTranslations( "account.accounts" );
	return { title: t( "title" ) };
}

export default function Accounts() {
	return <AccountsPage />;
}
