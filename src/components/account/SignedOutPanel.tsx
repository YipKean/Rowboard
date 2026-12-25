"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button/Button";
import styles from "./account.module.css";

/** Keep cached data hidden until the logout outcome and cleanup are confirmed. */
export default function SignedOutPanel( {
	failed,
	unconfirmed,
	onRetry,
}: {
	failed: boolean;
	unconfirmed?: boolean;
	onRetry: () => void;
} ) {
	const t       = useTranslations( "account.signOut" );
	const message = failed ? "failed" : "clearing";
	return (
		<main className={ styles.page }>
			<section className={ styles.card } aria-live="polite">
				<h1>{ t( failed && !unconfirmed ? "failedTitle" : "clearingTitle" ) }</h1>
				<p className={ styles.note }>{ t( unconfirmed ? "unconfirmed" : message ) }</p>
				{ failed && (
					<Button variant="primary" type="button" onClick={ onRetry }>
						{ t( "retry" ) }
					</Button>
				) }
			</section>
		</main>
	);
}
