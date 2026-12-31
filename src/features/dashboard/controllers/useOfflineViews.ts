"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { fetchSession, type SessionState } from "@/lib/session/session";
import { pageWorkspaceScope, scopeIsCurrent } from "@/lib/session/workspaceScope";
import {
	canDraftOffline,
	isDraftBase,
	readOfflineViewDrafts,
	rememberViewPermission,
	removeOfflineViewDraft,
	saveOfflineViewDraft,
	type OfflineViewDraft,
} from "../persistence/offlineViewDrafts";
import {
	readDraftBase,
	saveViewConfig,
	ViewConflictError,
	ViewForbiddenError,
	ViewNetworkError,
	ViewSignedOutError,
	ViewUpdateRequiredError,
} from "../persistence/viewConfigStorage";
import type { DashboardViewConfig } from "@/lib/dashboard/contracts";
import { withView } from "../model/viewSave";

type Base  = Awaited<ReturnType<typeof readDraftBase>>;
// Each reason the server version could not be checked has its own way back.
type Check = "offline" | "checking" | "failed" | "signedOut" | "forbidden" | "updateRequired" | Base;

/** The last publish from this page. `cacheWarning`: the server has it, this device's offline copy does not. */
export type PublishNotice = { name: string; cacheWarning: boolean } | null;

async function _authorizedBase( isCurrent: () => boolean ) {
	const session = await fetchSession();
	const scope   = pageWorkspaceScope();
	if ( session.status === "unavailable" ) {
		throw new ViewNetworkError();
	}
	if (
		session.status !== "signedIn" ||
		scope.kind !== "account" ||
		session.scope !== scope.scope ||
		!scopeIsCurrent()
	) {
		throw new ViewSignedOutError();
	}
	rememberViewPermission( session );
	if ( session.role === "viewer" ) {
		throw new ViewForbiddenError();
	}
	return readDraftBase( isCurrent );
}

// The server still holds, at the same revision, the saved view this draft was edited from.
function _matches( base: Base, draft: OfflineViewDraft ) {
	const target = base.config?.views.find( ( view ) => view.id === draft.view.id );
	return !!draft.revision && base.revision === draft.revision && isDraftBase( draft, target );
}

/**
 * Offline drafts of saved views. `unsavedEdits` is true while the workspace has edits that a publish
 * would turn into conflicts, so publishing waits for them.
 */
export function useOfflineViews(
	session: SessionState,
	hydrated: boolean,
	revision: string,
	unsavedEdits: RefObject<boolean>,
	// A publish takes its turn with the page's other writes.
	queue: <T>( write: () => Promise<T> ) => Promise<T>,
	// Tells later whether a write ran since, which makes a read begun now stale.
	watch: () => () => boolean
) {
	const [ drafts, setDrafts ]     = useState<OfflineViewDraft[]>( [] );
	const [ check, setCheck ]       = useState<Check>( "checking" );
	const [ busy, setBusy ]         = useState( false );
	const [ notice, setNotice ]     = useState<PublishNotice>( null );
	const [ snapshot, setSnapshot ] = useState<( Base & { published: boolean } ) | null>( null );
	const sequence                  = useRef( 0 );
	const publishing                = useRef( false );

	const invalidate = useCallback( () => {
		sequence.current++;
	}, [] );

	const refresh = useCallback(
		async ( recoverCache = false ) => {
			if ( publishing.current ) {
				return;
			}
			const request = ++sequence.current;
			const wrote   = watch();
			try {
				const copies = readOfflineViewDrafts();
				setDrafts( copies );
				if ( ( !recoverCache && !copies.length ) || !navigator.onLine ) {
					setCheck( "offline" );
					return;
				}
				setCheck( "checking" );
				const base   = await _authorizedBase( () => request === sequence.current );
				if ( request === sequence.current && scopeIsCurrent() ) {
					setCheck( base );
					if ( !base.cacheWarning ) {
						setNotice( ( current ) =>
							current?.cacheWarning ? { ...current, cacheWarning: false } : current
						);
					}
					if ( !wrote() && ( recoverCache || copies.some( ( draft ) => !_matches( base, draft ) ) ) ) {
						setSnapshot( { ...base, published: false } );
					}
				}
			} catch ( error ) {
				if ( request === sequence.current ) {
					setCheck( _failure( error ) );
				}
			}
		},
		[ watch ]
	);

	/**
	 * Reads the newest saved views for a tab shown again. Viewers read them too, so this is not the draft
	 * check above, which only an editor passes. Applied only when nothing on the page is unsaved.
	 */
	const catchUp = useCallback( async () => {
		if ( publishing.current ) {
			return;
		}
		const request = sequence.current;
		const wrote   = watch();
		const current = () => request === sequence.current && !wrote();
		try {
			const base = await readDraftBase( current );
			if ( current() && scopeIsCurrent() ) {
				setSnapshot( { ...base, published: false } );
			}
		} catch {
			// The page keeps what it shows until it is shown again.
		}
	}, [ watch ] );

	useEffect( () => {
		if ( !hydrated || pageWorkspaceScope().kind !== "account" ) {
			return;
		}
		rememberViewPermission( session );
		// Let the current account transition finish before opening browser storage.
		const recheck = () => void refresh();
		const restore = window.setTimeout( recheck, 0 );
		function onStorage( event: StorageEvent ) {
			if ( event.key === null || event.key.startsWith( "general-data-dashboard.offline-view-draft.v1." ) ) {
				void refresh();
			}
		}
		window.addEventListener( "online", recheck );
		window.addEventListener( "offline", recheck );
		window.addEventListener( "storage", onStorage );
		return () => {
			window.clearTimeout( restore );
			invalidate();
			window.removeEventListener( "online", recheck );
			window.removeEventListener( "offline", recheck );
			window.removeEventListener( "storage", onStorage );
		};
	}, [ hydrated, refresh, session, revision, invalidate ] );

	/** Keeps `view`, an edit of the saved view `base`, as a draft. False when it could not be stored. */
	async function retain( view: DashboardViewConfig, base: DashboardViewConfig, revision: string ) {
		if ( !revision || !canDraftOffline() ) {
			return false;
		}
		try {
			await saveOfflineViewDraft( view, base, revision );
		} catch {
			// Quota, an account change or a sign-out in progress leave the in-memory edit untouched.
			return false;
		}
		setNotice( null );
		void refresh();
		return true;
	}

	async function publish( draft: OfflineViewDraft ) {
		if (
			publishing.current ||
			unsavedEdits.current ||
			typeof check === "string" ||
			!_matches( check, draft )
		) {
			return;
		}
		publishing.current = true;
		sequence.current++;
		setBusy( true );
		setNotice( null );
		try {
			await queue( () => _send( draft ) );
		} catch ( error ) {
			if ( error instanceof ViewConflictError ) {
				publishing.current = false;
				void refresh();
			} else {
				setCheck( _failure( error ) );
			}
		} finally {
			publishing.current = false;
			setBusy( false );
		}
	}

	async function _send( draft: OfflineViewDraft ) {
		const base   = await _authorizedBase( () => publishing.current );
		// Checked again after the read: an edit made meanwhile would conflict once the revision moves.
		if ( !_matches( base, draft ) || !base.config || unsavedEdits.current ) {
			setCheck( base );
			setSnapshot( { ...base, published: false } );
			return;
		}
		// Use only the reviewed view. Other views, including hidden ones, come from the verified base.
		const config = { ...base.config, views: withView( base.config.views, draft.view ) };
		const saved  = await saveViewConfig( config, {
			mode: "server",
			revision: draft.revision,
			hiddenViews: [],
		} );
		if ( scopeIsCurrent() ) {
			_published( draft, { config, revision: saved.revision, cacheWarning: !!saved.cacheWarning } );
		}
	}

	// The server has the draft from here on, so nothing below may send it again.
	function _published( draft: OfflineViewDraft, result: Base ) {
		setNotice( { name: draft.view.name, cacheWarning: result.cacheWarning } );
		setCheck( result );
		setSnapshot( { ...result, published: true } );
		try {
			removeOfflineViewDraft( draft.id );
			setDrafts( readOfflineViewDrafts() );
		} catch {
			// The next check lists whatever is left.
		}
	}

	function status( draft: OfflineViewDraft ) {
		if ( typeof check === "string" ) {
			return check;
		}
		return _matches( check, draft ) ? ( "ready" as const ) : ( "conflict" as const );
	}

	return {
		retain,
		catchUp,
		snapshot,
		panel: {
			drafts,
			status,
			busy,
			notice,
			onCheck: () => refresh(),
			onPublish: publish,
			cacheWarning: typeof check !== "string" && check.cacheWarning,
			onRecover: () => refresh( true ),
		},
	};
}

function _failure( error: unknown ) {
	if ( error instanceof ViewSignedOutError ) {
		return "signedOut" as const;
	}
	if ( error instanceof ViewForbiddenError ) {
		return "forbidden" as const;
	}
	if ( error instanceof ViewUpdateRequiredError ) {
		return "updateRequired" as const;
	}
	return navigator.onLine ? ( "failed" as const ) : ( "offline" as const );
}
