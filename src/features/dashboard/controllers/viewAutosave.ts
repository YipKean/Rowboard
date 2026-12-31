// When each edited view is sent while autosave is on: after a pause in its edits, at the latest a while after
// the first of them, again after a passing failure, and never twice at once. No React and no clock of its own,
// so `useViewAutosave` only wires it.

const IDLE_MS     = 1500;
const MAX_WAIT_MS = 10_000;
const RETRY_MS    = [ 2000, 4000, 8000, 16_000, 30_000 ];
// Long enough for the page to show what was just read before it is sent from.
const AGAIN_MS    = 100;

/** Why a view's edit is still here. Only `failed` is tried again by itself. */
export type SendProblem =
	// The page is still opening.
	| "waiting"
	| "offline"
	| "signedOut"
	| "forbidden"
	| "failed"
	| "conflict"
	| "nameRequired"
	| "rejected"
	| "stopped";

/** `again`: the page read something first and has yet to send. */
export type SendOutcome = "sent" | "again" | SendProblem;

export type AutosaveClock = {
	now: () => number;
	/** Runs `run` after `ms`; returns what cancels that. */
	after: ( ms: number, run: () => void ) => () => void;
};

/** The views with something unsent, and what the last try came to; null before any trouble. */
export type AutosaveState = ReadonlyMap<string, SendProblem | null>;

type Edits = { first: number; last: number };

type Entry = {
	// The edits no send has taken yet; null while the send in flight has them all.
	edits: Edits | null;
	problem: SendProblem | null;
	failures: number;
	// Nothing goes before this.
	notBefore: number;
	held: boolean;
	sending: boolean;
	cancel?: () => void;
};

// An edit can put these right, so they stop being said as soon as one is made.
const EDITABLE: ReadonlySet<SendProblem | null> = new Set( [ "nameRequired", "rejected" ] );

function _both( older: Edits | null, newer: Edits | null ): Edits | null {
	if ( !older || !newer ) {
		return older ?? newer;
	}
	return { first: older.first, last: newer.last };
}

export function createViewAutosave( clock: AutosaveClock ) {
	const entries                                    = new Map<string, Entry>();
	const listeners                                  = new Set<() => void>();
	let state: AutosaveState                         = new Map();
	let send: ( id: string ) => Promise<SendOutcome> = async () => "waiting";

	function _publish() {
		state = new Map( [ ...entries ].map( ( [ id, entry ] ) => [ id, entry.problem ] ) );
		listeners.forEach( ( listener ) => listener() );
	}

	function _schedule( id: string, entry: Entry ) {
		entry.cancel?.();
		entry.cancel    = undefined;
		if ( entry.sending || entry.held ) {
			return;
		}
		const { edits } = entry;
		const due       = edits ? Math.min( edits.last + IDLE_MS, edits.first + MAX_WAIT_MS ) : clock.now();
		const wait      = Math.max( due, entry.notBefore ) - clock.now();
		entry.cancel    = clock.after( Math.max( 0, wait ), () => void _send( id ) );
	}

	async function _send( id: string ) {
		const entry    = entries.get( id );
		if ( !entry || entry.sending ) {
			return;
		}
		entry.cancel?.();
		const taken    = entry.edits;
		entry.edits    = null;
		entry.sending  = true;
		_publish();
		const outcome  = await send( id ).catch( () => "failed" as const );
		// Cancelled while it was out: whatever it came to, nothing follows.
		if ( entries.get( id ) !== entry ) {
			return;
		}
		entry.sending  = false;
		const editedOn = entry.edits !== null;
		if ( outcome === "sent" ) {
			entry.problem  = null;
			entry.failures = 0;
			if ( !editedOn ) {
				entries.delete( id );
				_publish();
				return;
			}
		} else {
			entry.edits = _both( taken, entry.edits );
			_note( entry, outcome, editedOn );
		}
		_schedule( id, entry );
		_publish();
	}

	function _note( entry: Entry, outcome: Exclude<SendOutcome, "sent">, editedOn: boolean ) {
		if ( outcome === "again" ) {
			entry.notBefore = clock.now() + AGAIN_MS;
			return;
		}
		entry.problem = outcome;
		if ( outcome === "failed" ) {
			entry.notBefore = clock.now() + RETRY_MS[ Math.min( entry.failures, RETRY_MS.length - 1 ) ];
			entry.failures++;
			return;
		}
		// An edit made while it was out may be what was missing.
		entry.held    = !editedOn;
	}

	function _remove( id: string ) {
		entries.get( id )?.cancel?.();
		return entries.delete( id );
	}

	return {
		/** The one way a view is sent. */
		sendWith: ( next: typeof send ) => {
			send = next;
		},
		/** The user changed this view. */
		edit: ( id: string ) => {
			const now   = clock.now();
			const entry = entries.get( id ) ?? {
				edits: null,
				problem: null,
				failures: 0,
				notBefore: 0,
				held: false,
				sending: false,
			};
			entry.edits = { first: entry.edits?.first ?? now, last: now };
			entry.held  = false;
			if ( EDITABLE.has( entry.problem ) ) {
				entry.problem = null;
			}
			entries.set( id, entry );
			_schedule( id, entry );
			_publish();
		},
		/** What kept views waiting may be over: the connection, the session or the page itself. */
		resume: () => {
			for ( const [ id, entry ] of entries ) {
				entry.held      = false;
				entry.failures  = 0;
				entry.notBefore = 0;
				_schedule( id, entry );
			}
		},
		/** The page is being left: what can go, goes now. */
		flush: () => {
			for ( const [ id, entry ] of entries ) {
				if ( !entry.held ) {
					void _send( id );
				}
			}
		},
		/** Forgets the views `wanted` says no to. */
		keep: ( wanted: ( id: string ) => boolean ) => {
			const removed = [ ...entries.keys() ].filter( ( id ) => !wanted( id ) && _remove( id ) );
			if ( removed.length ) {
				_publish();
			}
		},
		cancelAll: () => {
			if ( !entries.size ) {
				return;
			}
			[ ...entries.keys() ].forEach( _remove );
			_publish();
		},
		state: () => state,
		subscribe: ( listener: () => void ) => {
			listeners.add( listener );
			return () => {
				listeners.delete( listener );
			};
		},
	};
}

export type ViewAutosave = ReturnType<typeof createViewAutosave>;
