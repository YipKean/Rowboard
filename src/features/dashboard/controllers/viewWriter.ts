// The one way this page writes saved views: one write at a time, each against the newest document it knows,
// and redone against whatever newer one refuses it. No React, so autosave can use it as it is.
import type { DashboardConfig, DashboardViewConfig } from "@/lib/dashboard/contracts";
import {
	decideViewDelete,
	decideViewSave,
	type SaveConflict,
	type ViewRemoval,
	type ViewSave,
} from "../model/viewSave";
import {
	resumeServerStore,
	saveViewConfig,
	ViewConflictError,
	ViewNetworkError,
	ViewResponseError,
	type ViewStore,
} from "../persistence/viewConfigStorage";

// Refusals in a row after which a write gives up, and the user is asked to try again.
const MAX_CONFLICT_RETRIES = 3;

/** The newest complete saved document this page knows, and where it lives. */
export type KnownViews = { document: DashboardConfig | null; store: ViewStore };

/** One view as it stood when its save was asked for. */
export type ViewCapture = {
	// The view in the page, and the generation of its draft being saved.
	id: string;
	draft: DashboardViewConfig;
	// What to write: that draft as it saves.
	view: DashboardViewConfig;
	// The saved view the draft was edited from; null for none.
	base: DashboardViewConfig | null;
	standIns: DashboardViewConfig[];
	// The id to save under when the view's own belongs to a view this device cannot open.
	spareId: string;
	// What this page had written for the view by then (`mark`).
	mark?: DashboardViewConfig | null;
};

export type RemovalCapture = {
	id: string;
	// The saved view the user saw; null for a view that was never saved.
	seen: DashboardViewConfig | null;
	preferred?: string;
	mark?: DashboardViewConfig | null;
};

// `answered`: a write was sent and answered, so the store took the session and `views` is newer than the
// page's. `views` is what the page should show from now on.
type Answer = { answered: boolean; views: KnownViews };

/** `saved` includes a save the store turned out to hold already. `gone`: deleted here before its turn. */
export type SaveResult =
	| ( Answer & { kind: "saved"; view: DashboardViewConfig } )
	| ( Answer & { kind: "conflict"; reason: SaveConflict } )
	| ( Answer & { kind: "busy" } )
	| { kind: "gone" };

export type RemovalResult = Answer & { kind: "deleted" | "changed" | "last" | "busy" };

type CanOpen = ( view: DashboardViewConfig ) => boolean;

async function _replace( document: DashboardConfig, store: ViewStore ): Promise<KnownViews> {
	if ( store.mode === "server" && navigator.onLine === false ) {
		throw new ViewNetworkError();
	}
	return { document, store: await saveViewConfig( document, store ) };
}

// What a refused write came back with. Any other failure is the caller's.
function _latest( error: unknown, store: ViewStore ): KnownViews {
	if ( !( error instanceof ViewConflictError ) ) {
		throw error;
	}
	const { config, revision } = error.latest;
	return { document: config, store: { ...store, revision, cacheWarning: false } };
}

async function _commitSave(
	save: ViewSave,
	start: KnownViews,
	canOpen: CanOpen
): Promise<Exclude<SaveResult, { kind: "gone" }>> {
	let views = start;
	for ( let refusals = 0; ; refusals++ ) {
		const decision = decideViewSave( views.document, save, canOpen );
		if ( decision.kind === "conflict" ) {
			return { kind: "conflict", reason: decision.reason, answered: refusals > 0, views };
		}
		// After a refusal, an equal view is one the server already holds, so nothing is sent again. Before
		// any, it is still written, which makes it the saved active view.
		if ( decision.kind === "acknowledged" && refusals ) {
			return { kind: "saved", view: save.view, answered: true, views };
		}
		if ( refusals > MAX_CONFLICT_RETRIES ) {
			return { kind: "busy", answered: true, views };
		}
		const document =
			decision.kind === "write" ? decision.config : { ...views.document!, activeViewId: save.view.id };
		try {
			const written = await _replace( document, views.store );
			return { kind: "saved", view: save.view, answered: true, views: written };
		} catch ( error ) {
			views = _latest( error, views.store );
		}
	}
}

async function _commitRemoval(
	removal: ViewRemoval,
	start: KnownViews,
	canOpen: CanOpen
): Promise<RemovalResult> {
	let views = start;
	for ( let refusals = 0; ; refusals++ ) {
		const decision = decideViewDelete( views.document, removal, canOpen );
		const answered = refusals > 0;
		if ( decision.kind === "gone" ) {
			return { kind: "deleted", answered, views };
		}
		if ( decision.kind !== "write" ) {
			return { kind: decision.kind, answered, views };
		}
		if ( refusals > MAX_CONFLICT_RETRIES ) {
			return { kind: "busy", answered, views };
		}
		try {
			return { kind: "deleted", answered: true, views: await _replace( decision.config, views.store ) };
		} catch ( error ) {
			views = _latest( error, views.store );
		}
	}
}

export function createViewWriter() {
	let known: KnownViews      = { document: null, store: { mode: "local", revision: "", hiddenViews: [] } };
	// What this page last wrote per view, null once deleted here. A write captured before that starts from it.
	const written              = new Map<string, DashboardViewConfig | null>();
	// Submissions whose answer never arrived.
	const unanswered           = new Map<string, DashboardViewConfig>();
	const listeners            = new Set<() => void>();
	let tail: Promise<unknown> = Promise.resolve();
	let pending                = 0;
	let queued                 = 0;

	function _count( change: number ) {
		pending += change;
		listeners.forEach( ( listener ) => listener() );
	}

	/** Runs `write` after every write asked for before it. */
	function run<T>( write: () => Promise<T> ): Promise<T> {
		queued++;
		_count( 1 );
		const result = tail.then( write );
		tail         = result.catch( () => undefined ).then( () => _count( -1 ) );
		return result;
	}

	function _keep<T extends Answer>( result: T ): T {
		if ( result.answered ) {
			known = result.views;
		}
		return { ...result, views: known };
	}

	// Signed out, a write still goes to the server: a sign-in made in another tab lets it through.
	function _start( signedOut: boolean ): KnownViews {
		return signedOut ? { ...known, store: resumeServerStore( known.store ) } : known;
	}

	async function _save( capture: ViewCapture, canOpen: CanOpen, signedOut: boolean ): Promise<SaveResult> {
		const since  = written.get( capture.id );
		if ( since === null && capture.mark !== null ) {
			return { kind: "gone" };
		}
		const base   = since !== capture.mark && since ? since : capture.base;
		const start  = _start( signedOut );
		// A stand-in can share the id of a view this device cannot open. That view keeps it.
		const hidden =
			!base && start.document?.views.some( ( view ) => view.id === capture.view.id && !canOpen( view ) );
		const view   = hidden ? { ...capture.view, id: capture.spareId } : capture.view;
		const save   = { view, base, sent: unanswered.get( view.id ), standIns: capture.standIns };
		try {
			const result = await _commitSave( save, start, canOpen );
			if ( result.kind === "saved" ) {
				written.set( view.id, view );
				unanswered.delete( view.id );
			}
			return _keep( result );
		} catch ( error ) {
			if ( error instanceof ViewNetworkError || error instanceof ViewResponseError ) {
				unanswered.set( view.id, view );
			}
			throw error;
		}
	}

	async function _remove(
		capture: RemovalCapture,
		canOpen: CanOpen,
		signedOut: boolean
	): Promise<RemovalResult> {
		const { id, preferred }     = capture;
		const since                 = written.get( id );
		const seen                  = ( since !== capture.mark && since ) || capture.seen || unanswered.get( id );
		const result: RemovalResult = seen
			? await _commitRemoval( { id, seen, preferred }, _start( signedOut ), canOpen )
			: { kind: "deleted", answered: false, views: known };
		if ( result.kind === "deleted" ) {
			written.set( id, null );
		}
		return _keep( result );
	}

	return {
		known: () => known,
		/** What the page just read: the first load, a newer copy, or a session found again. */
		know: ( views: KnownViews ) => {
			known = views;
		},
		/** A signed-out page has a session again. */
		resume: () => {
			known = { ...known, store: resumeServerStore( known.store ) };
		},
		/** Nothing more is written from this page. */
		stop: () => {
			known = { ...known, store: { ...known.store, unreadable: true } };
		},
		mark: ( id: string ) => written.get( id ),
		save: ( capture: ViewCapture, canOpen: CanOpen, signedOut: boolean ) =>
			run( () => _save( capture, canOpen, signedOut ) ),
		remove: ( capture: RemovalCapture, canOpen: CanOpen, signedOut: boolean ) =>
			run( () => _remove( capture, canOpen, signedOut ) ),
		run,
		/** Asked before a read: tells afterwards whether a write was waiting or has been asked for since. */
		watch: () => {
			const busy  = pending > 0;
			const since = queued;
			return () => busy || queued !== since;
		},
		busy: () => pending > 0,
		subscribe: ( listener: () => void ) => {
			listeners.add( listener );
			return () => {
				listeners.delete( listener );
			};
		},
	};
}

export type ViewWriter = ReturnType<typeof createViewWriter>;
