"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import type { SessionState } from "@/lib/session/session";
import styles from "./account.module.css";
import AccountsManager from "./AccountsManager";
import { useSession } from "./useSession";

function AccessNote( { session }: { session: SessionState } ) {
	const t = useTranslations( "account" );
	if ( session.status === "loading" ) {
		return null;
	}
	if ( session.status === "off" ) {
		return <p className={ styles.note }>{ t( "accounts.states.off" ) }</p>;
	}
	if ( session.status === "unavailable" ) {
		return <p className={ styles.note }>{ t( "accounts.states.unavailable" ) }</p>;
	}
	if ( session.status === "signedOut" ) {
		return (
			<>
				<p className={ styles.note }>{ t( "accounts.states.signedOut" ) }</p>
				<a className={ styles.backLink } href="/login?next=/accounts">
					{ t( "accounts.signIn" ) }
				</a>
			</>
		);
	}
	if ( session.role !== "owner" ) {
		return (
			<p className={ styles.note }>
				{ t( "accounts.states.notOwner", {
					username: session.username,
					role: t( `roles.${ session.role }` ),
				} ) }
			</p>
		);
	}
	return (
		<>
			<p className={ styles.note }>{ t( "accounts.intro" ) }</p>
			<p className={ styles.help }>
				{ t.rich( "accounts.ownerNote", { code: ( chunks ) => <code>{ chunks }</code> } ) }
			</p>
		</>
	);
}

/** The /accounts page body: the owner's account management, or why it is not available here. */
export default function AccountsPage() {
	const t                           = useTranslations( "account.accounts" );
	const [ session, refreshSession ] = useSession();
	const headingId                   = useId();
	const isOwner                     = session.status === "signedIn" && session.role === "owner";

	return (
		<main className={ `${ styles.page } ${ styles.accountsPage }` }>
			<section className={ styles.card } aria-labelledby={ headingId }>
				<p className={ styles.kicker }>{ t( "kicker" ) }</p>
				<h1 id={ headingId }>{ t( "title" ) }</h1>
				<AccessNote session={ session } />
				{ /* eslint-disable-next-line @next/next/no-html-link-for-pages -- a page load, so Back from the dashboard can warn */ }
				<a className={ styles.backLink } href="/">
					{ t( "back" ) }
				</a>
			</section>
			{ isOwner && <AccountsManager owner={ session.username } onAccessChanged={ refreshSession } /> }
		</main>
	);
}
