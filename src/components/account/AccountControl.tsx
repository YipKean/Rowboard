"use client";

import { useTranslations } from "next-intl";
import { useState, type MouseEvent } from "react";
import { Button } from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/dialog/Modal";
import { ModalPresence } from "@/components/ui/dialog/ModalPresence";
import type { SessionState } from "@/lib/session/session";
import type { useSignOut } from "./useSignOut";
import styles from "./account.module.css";

type SignOutFlow = ReturnType<typeof useSignOut>;

/** Sign in or Sign out for the utility bar. Renders nothing while accounts are off or unknown. */
export default function AccountControl( {
	session,
	signOut,
}: {
	session: SessionState;
	signOut: SignOutFlow;
} ) {
	const t                     = useTranslations( "account" );
	const [ opener, setOpener ] = useState<HTMLButtonElement | null>( null );
	const busy                  = signOut.step === "pending" || signOut.hidesWorkspace;

	function requestSignOut( event: MouseEvent<HTMLButtonElement> ) {
		setOpener( event.currentTarget );
		signOut.request();
	}

	if ( session.status === "signedOut" && !signOut.hidesWorkspace ) {
		return (
			// A document link: leaving the dashboard then gets the unsaved-changes warning.
			<a className={ styles.signInLink } href="/login?next=/">
				{ t( "control.signIn" ) }
			</a>
		);
	}
	if ( session.status !== "signedIn" ) {
		return null;
	}
	return (
		<div className={ styles.account }>
			<span className={ styles.who }>
				{ t( "control.signedInAs", { username: session.username, role: t( `roles.${ session.role }` ) } ) }
			</span>
			<Button variant="quiet" type="button" onClick={ requestSignOut } disabled={ busy } aria-busy={ busy }>
				{ t( "control.signOut" ) }
			</Button>
			{ signOut.step === "failed" && (
				<span className={ styles.failed } role="alert">
					{ t( "control.signOutFailed" ) }
				</span>
			) }
			<ModalPresence>
				{ signOut.step === "confirming" && (
					<Modal
						title  ={ t( "signOut.title" ) }
						opener ={ opener }
						onClose={ signOut.cancel }
						footer ={
							<>
								<Button type="button" onClick={ signOut.cancel } data-modal-focus>
									{ t( "signOut.cancel" ) }
								</Button>
								<Button
									variant={ signOut.asked.discards ? "dangerConfirm" : "primary" }
									type   ="button"
									onClick={ signOut.confirm }
								>
									{ t( signOut.asked.discards ? "signOut.discard" : "control.signOut" ) }
								</Button>
							</>
						}
					>
						{ signOut.changed && <p>{ t( "signOut.changed" ) }</p> }
						{ signOut.asked.discards && <p>{ t( "signOut.unsynced" ) }</p> }
						{ signOut.asked.imports.account > 0 && (
							<p>{ t( "signOut.accountImports", { count: signOut.asked.imports.account } ) }</p>
						) }
						{ signOut.asked.imports.device > 0 && (
							<p>{ t( "signOut.deviceImports", { count: signOut.asked.imports.device } ) }</p>
						) }
					</Modal>
				) }
			</ModalPresence>
		</div>
	);
}
