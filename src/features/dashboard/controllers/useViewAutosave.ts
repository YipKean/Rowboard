"use client";

// Wires the autosave schedule to the page: which edits go in, what is checked before one is sent, and what
// wakes the ones that wait.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { DashboardViewConfig } from "@/lib/dashboard/contracts";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import { fetchSession, type SessionState } from "@/lib/session/session";
import { pageWorkspaceScope } from "@/lib/session/workspaceScope";
import { losesViewEdits } from "../model/unsavedViews";
import {
	loadViewConfig,
	ViewForbiddenError,
	ViewNetworkError,
	ViewRejectedError,
	ViewResponseError,
	ViewSignedOutError,
	ViewUpdateRequiredError,
	type ViewStore,
} from "../persistence/viewConfigStorage";
import { createViewAutosave, type AutosaveClock, type SendOutcome, type SendProblem } from "./viewAutosave";
import type { KnownViews, ViewWriter } from "./viewWriter";
import type { CopyOutcome } from "./workingCopyKeeper";

export type AutosaveMessage =
	| "autosaveOffline"
	| "autosaveOfflineKept"
	| "autosaveSignedOut"
	| "autosaveSignedOutKept"
	| "autosaveFailed"
	| "viewSaveForbidden"
	| "viewNameRequired"
	| "invalidView";

type Page = {
	on: boolean;
	hydrated: boolean;
	session: SessionState;
	viewer: boolean;
	store: ViewStore;
	offline: boolean;
	signedOut: boolean;
	// Something on the page is not saved, so a newer copy of the views cannot be taken over.
	unsaved: boolean;
	datasets: DatasetDefinition[];
	drafts: Readonly<Record<string, DashboardViewConfig>>;
	saved: DashboardViewConfig[];
	reconcile: ( view: DashboardViewConfig ) => DashboardViewConfig;
	activeViewId: string;
	// The views paused because another device changed them.
	conflicts: readonly unknown[];
	copies: {
		onEdit: ( listener: ( id: string ) => void ) => () => void;
		holds: ( id: string ) => boolean;
		held: () => string[];
		outcomes: ReadonlyMap<string, CopyOutcome>;
	};
	writer: ViewWriter;
	send: ( id: string ) => Promise<SendOutcome>;
	adopt: ( views: KnownViews ) => void;
	catchUp: () => Promise<void>;
	// The views and the session were just read again.
	onRead: () => void;
};

const _clock: AutosaveClock = {
	now: () => Date.now(),
	after: ( ms, run ) => {
		const timer = window.setTimeout( run, ms );
		return () => window.clearTimeout( timer );
	},
};

// After one of these the session and the saved views are read again before anything more is sent.
const LOST: ReadonlySet<SendProblem> = new Set( [ "offline", "signedOut", "forbidden", "failed" ] );

function _problem( error: unknown ): SendProblem {
	if ( error instanceof ViewSignedOutError ) {
		return "signedOut";
	}
	if ( error instanceof ViewForbiddenError ) {
		return "forbidden";
	}
	if ( error instanceof ViewUpdateRequiredError || error instanceof ViewResponseError ) {
		return "stopped";
	}
	if ( error instanceof ViewRejectedError ) {
		return "rejected";
	}
	return navigator.onLine ? "failed" : "offline";
}

// What to say about a view that is not getting through; `kept` when this browser holds its copy.
function _message( problem: SendProblem | null, kept: boolean ): AutosaveMessage | "" {
	switch ( problem ) {
		case "offline":
			return kept ? "autosaveOfflineKept" : "autosaveOffline";
		case "signedOut":
			return kept ? "autosaveSignedOutKept" : "autosaveSignedOut";
		case "failed":
			return "autosaveFailed";
		case "forbidden":
			return "viewSaveForbidden";
		case "nameRequired":
			return "viewNameRequired";
		case "rejected":
			return "invalidView";
		default:
			// A conflict has its own sentence, and the rest is still on its way.
			return "";
	}
}

export function useViewAutosave( page: Page ) {
	const [ autosave ]     = useState( () => createViewAutosave( _clock ) );
	const states           = useSyncExternalStore( autosave.subscribe, autosave.state, autosave.state );
	const latest           = useRef( page );
	const lost             = useRef( false );
	const { on, copies }   = page;
	const { onEdit, held } = copies;
	const { status }       = page.session;
	const permission       = page.session.status === "signedIn" ? page.session.role : status;

	// A new session or a fresh read of the saved views, without sending anything.
	async function _read() {
		const session = await fetchSession();
		if ( session.status === "unavailable" ) {
			throw new ViewNetworkError();
		}
		if ( session.status === "signedOut" ) {
			throw new ViewSignedOutError();
		}
		if ( session.status === "signedIn" && session.role === "viewer" ) {
			throw new ViewForbiddenError();
		}
		await page.writer.run( async () => {
			const loaded = await loadViewConfig( page.datasets );
			if ( loaded.signedOut ) {
				throw new ViewSignedOutError();
			}
			if ( loaded.offline ) {
				throw new ViewNetworkError();
			}
			const views  = { document: loaded.document, store: loaded.store };
			page.writer.know( views );
			page.adopt( views );
		} );
		page.onRead();
	}

	async function _attempt( id: string ): Promise<SendOutcome> {
		if ( !page.hydrated || status === "loading" ) {
			return "waiting";
		}
		if ( page.store.unreadable ) {
			return "stopped";
		}
		if ( page.viewer ) {
			return "forbidden";
		}
		// Views kept in this browser alone need no connection and no session.
		const local = page.store.mode === "local" && !page.offline && pageWorkspaceScope().kind === "device";
		if ( !local ) {
			if ( !navigator.onLine ) {
				return "offline";
			}
			if ( status === "signedOut" ) {
				return "signedOut";
			}
			if ( lost.current || page.offline ) {
				await _read();
				lost.current = false;
				return "again";
			}
		}
		return page.send( id );
	}

	async function _send( id: string ) {
		const outcome = await _attempt( id ).catch( _problem );
		if ( outcome !== "sent" && outcome !== "again" && LOST.has( outcome ) ) {
			lost.current = true;
		}
		return outcome;
	}

	useLayoutEffect( () => {
		latest.current = page;
		autosave.sendWith( _send );
	} );

	useEffect( () => {
		if ( !on ) {
			return;
		}
		// A viewer's edit is never sent, and takes the view's waiting one with it, so no later role publishes it.
		const schedule = ( id: string ) => {
			if ( latest.current.viewer ) {
				autosave.keep( ( other ) => other !== id );
			} else {
				autosave.edit( id );
			}
		};
		const stop     = onEdit( schedule );
		// Edits made while it was off are sent too.
		held().forEach( schedule );
		return () => {
			stop();
			autosave.cancelAll();
		};
	}, [ on, autosave, onEdit, held ] );

	// A view saved, deleted or let go of has nothing left to send.
	useEffect( () => {
		autosave.keep( latest.current.copies.holds );
	}, [ autosave, page.drafts, page.conflicts.length ] );

	useEffect( () => {
		autosave.resume();
	}, [ autosave, page.hydrated, permission, page.offline, page.signedOut ] );

	useEffect( () => {
		function onVisibility() {
			// Leaving for another app or tab: what waits goes now. The copy in this browser is the guarantee.
			if ( document.visibilityState === "hidden" ) {
				autosave.flush();
				return;
			}
			autosave.resume();
			const now = latest.current;
			if ( now.hydrated && now.store.mode === "server" && !now.unsaved ) {
				void now.catchUp();
			}
		}
		document.addEventListener( "visibilitychange", onVisibility );
		window.addEventListener( "pagehide", autosave.flush );
		window.addEventListener( "online", autosave.resume );
		return () => {
			document.removeEventListener( "visibilitychange", onVisibility );
			window.removeEventListener( "pagehide", autosave.flush );
			window.removeEventListener( "online", autosave.resume );
		};
	}, [ autosave ] );

	const id      = page.activeViewId;
	const pending = states.has( id );
	let problem   = states.get( id ) ?? null;
	if ( pending && page.signedOut ) {
		problem = "signedOut";
	}
	// Said at once, without waiting for the first try.
	if ( pending && page.offline ) {
		problem = "offline";
	}

	return {
		pending,
		message: _message( problem, copies.outcomes.get( id ) === "stored" ),
		// The server refused this role, so the account shown may be out of date.
		refused: [ ...states.values() ].includes( "forbidden" ),
		// An edit that closing the page could lose, or that would be left unsaved without being noticed.
		atRisk:
			page.conflicts.length > 0 ||
			Object.values( page.drafts ).some(
				( draft ) =>
					losesViewEdits( [ draft ], page.saved, page.reconcile ) &&
					( !draft.name.trim() || copies.outcomes.get( draft.id ) !== "stored" )
			),
	};
}
