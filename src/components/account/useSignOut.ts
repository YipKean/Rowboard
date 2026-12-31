"use client";

import { useCallback, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { isEditorEntry } from "@/components/ui/unsaved/unsavedEditors";
import { resumeSignOut, signOut } from "@/lib/session/session";
import {
	beginCleanup,
	prepareSignOut,
	leavingAccount,
	scopeIsCurrent,
	forgetSignOut,
	holdSignedOut,
	pageWorkspaceScope,
	storeScope,
	withAccountEditLock,
} from "@/lib/session/workspaceScope";

// `clearing` and `cleanupFailed` come after the server ended the session; the workspace stays hidden.
export type SignOutStep =
	"idle" | "confirming" | "pending" | "failed" | "clearing" | "cleanupFailed" | "unconfirmed";

/** Imported files that stay in this browser after signing out: the account's own, and ones anyone here can open. */
export type KeptImports = { account: number; device: number };

type Options = {
	// What signing out would lose now, one entry per edit, such as each stored draft's id. Empty: nothing.
	unsyncedEdits: () => string[];
	keptImports: () => KeptImports;
	// Removes one account's cached workspace data from this browser, except edits outside the stored confirmation.
	clearWorkspace: ( scope: string ) => Promise<void>;
};

/**
 * Explicit sign-out: asks before discarding unsynced edits or leaving imported files behind, ends the
 * server session, then removes this account's copy of the workspace and reloads. A failed logout request
 * removes nothing. The last check and the move away from the account hold the account's edit lock, so a
 * draft saved meanwhile is either shown in a new confirmation or refused.
 */
export function useSignOut( { unsyncedEdits, keptImports, clearWorkspace }: Options ) {
	const [ step, setStep ]       = useState<SignOutStep>( "idle" );
	// Asked again because edits appeared after the user last confirmed.
	const [ changed, setChanged ] = useState( false );
	// What the confirmation is about.
	const [ asked, setAsked ]     = useState( { discards: false, imports: { account: 0, device: 0 } } );
	const approved                = useRef<string[]>( [] );
	const scopeRef                = useRef<string | null>( null );
	// True once other pages were moved away from the account.
	const transitioned            = useRef( false );
	// Edits nobody confirmed appeared after the logout: the account's data is kept, not cleared.
	const keepData                = useRef( false );

	const _unapproved = useCallback(
		() => unsyncedEdits().filter( ( edit ) => !approved.current.includes( edit ) ),
		[ unsyncedEdits ]
	);

	const _confirm = useCallback( () => {
		approved.current = unsyncedEdits();
		setAsked( { discards: approved.current.length > 0, imports: keptImports() } );
	}, [ unsyncedEdits, keptImports ] );

	const _leaveAccount = useCallback( () => {
		// An editor's draft is stored nowhere, so keeping the account's data would not save it.
		const keep           = !!scopeRef.current && _unapproved().some( ( edit ) => !isEditorEntry( edit ) );
		_hideFromOtherPages( scopeRef.current, keep, approved.current );
		if ( scopeRef.current ) {
			forgetSignOut( scopeRef.current );
		}
		keepData.current     = keep;
		transitioned.current = true;
	}, [ _unapproved ] );

	const clear = useCallback( async () => {
		// Takes the workspace down before the reload below, and with it the warning about leaving: this
		// sign-out was confirmed.
		flushSync( () => setStep( "clearing" ) );
		try {
			// Retry a refused marker write, but never repeat a completed transition over a new login.
			if ( !transitioned.current ) {
				await withAccountEditLock( scopeRef.current, () => {
					if ( leavingAccount()?.scope === scopeRef.current ) {
						_leaveAccount();
					}
				} );
			}
			if ( scopeRef.current && !keepData.current ) {
				await clearWorkspace( scopeRef.current );
			}
			window.location.reload();
		} catch {
			setStep( "cleanupFailed" );
		}
	}, [ clearWorkspace, _leaveAccount ] );

	const leave = useCallback( async () => {
		setStep( "pending" );
		setChanged( false );
		const scope   = pageWorkspaceScope();
		const account = scope.kind === "account" ? scope.scope : null;
		const outcome = await withAccountEditLock( account, async () => {
			if ( _unapproved().length ) {
				_confirm();
				return "changed" as const;
			}
			if ( !account ) {
				return "failed" as const;
			}
			prepareSignOut( account, approved.current );
			const ended      = await signOut( account );
			if ( ended === false ) {
				forgetSignOut( account );
				return "failed" as const;
			}
			scopeRef.current = account;
			if ( ended === null ) {
				return "unconfirmed" as const;
			}
			// Refuses drafts from other tabs, which may still read the old scope, until this page unloads.
			try {
				await holdSignedOut( account );
				_leaveAccount();
			} catch {
				// The session has ended. Hide this page until the user retries scoped cleanup.
				return "cleanupFailed" as const;
			}
			return "ended" as const;
		} ).catch( () => "failed" as const );
		if ( outcome === "changed" ) {
			setChanged( true );
			setStep( "confirming" );
			return;
		}
		if ( outcome === "failed" || outcome === "cleanupFailed" || outcome === "unconfirmed" ) {
			setStep( outcome );
			return;
		}
		await clear();
	}, [ clear, _confirm, _unapproved, _leaveAccount ] );

	const request = useCallback( () => {
		const kept = keptImports();
		_confirm();
		setChanged( false );
		if ( approved.current.length || kept.account || kept.device ) {
			setStep( "confirming" );
			return;
		}
		void leave();
	}, [ keptImports, _confirm, leave ] );

	const cancel = useCallback( () => {
		approved.current = [];
		setChanged( false );
		setStep( "idle" );
	}, [] );

	async function retry() {
		if ( step !== "unconfirmed" ) {
			await clear();
			return;
		}
		setStep( "clearing" );
		try {
			await resumeSignOut( true );
			window.location.reload();
		} catch {
			setStep( "unconfirmed" );
		}
	}

	return {
		step,
		changed,
		asked,
		request,
		cancel,
		confirm: leave,
		retry,
		hidesWorkspace: step === "clearing" || step === "cleanupFailed" || step === "unconfirmed",
	};
}

// Other tabs reload into the signed-out scope, and late writes from this account's pages are refused.
// Kept data is not recorded for cleanup, so it stays under the account's names for its next sign-in.
function _hideFromOtherPages( scope: string | null, keep: boolean, approved: string[] ) {
	if ( scope && !keep ) {
		beginCleanup( scope, approved );
	} else if ( scopeIsCurrent() && !storeScope( { kind: "signedOut" } ) ) {
		throw new Error( "This browser's account scope could not be changed." );
	}
}
