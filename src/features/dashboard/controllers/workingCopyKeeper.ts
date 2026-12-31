// Keeps this page's stored copies of unsaved views in step with its drafts, and is the one record of which
// saved version each edit started from. No React: `useWorkingCopies` feeds it, so a write never happens
// inside a state updater.
import type { DashboardViewConfig } from "@/lib/dashboard/contracts";
import { scopedName } from "@/lib/session/workspaceScope";
import { sameView } from "../model/viewStructure";
import {
	hasViewWorkingCopy,
	removeViewWorkingCopy,
	storeViewWorkingCopy,
	withViewCopyLock,
	type WorkingCopyRef,
} from "../persistence/viewWorkingCopy";

/** `failed`: the draft is in this page only. */
export type CopyOutcome = "pending" | "stored" | "failed";

type Copy = {
	base: DashboardViewConfig | null;
	revision: string;
	// The draft to keep; unset until the next sync gives one.
	draft?: DashboardViewConfig;
	// Where this page's current generation is.
	stored?: WorkingCopyRef;
	// The generation this edit came from, removed once this page has stored its own.
	origin?: WorkingCopyRef;
};

export type SyncInput = {
	drafts: Readonly<Record<string, DashboardViewConfig>>;
	// The saved views the page shows, stand-ins included.
	shown: readonly DashboardViewConfig[];
	// The ids among them that are really saved.
	persisted: ReadonlySet<string>;
	revision: string;
	// False for a viewer, whose edits are never kept.
	mayKeep: boolean;
};

function _remove( ref?: WorkingCopyRef ) {
	if ( !ref ) {
		return;
	}
	try {
		removeViewWorkingCopy( ref );
	} catch {
		// Left for the next reading, which drops a copy that matches its saved view.
	}
}

export class WorkingCopyKeeper {
	private readonly copies                           = new Map<string, Copy>();
	private readonly touched                          = new Set<string>();
	private readonly queued                           = new Set<string>();
	private readonly listeners                        = new Set<() => void>();
	private readonly editListeners                    = new Set<( id: string ) => void>();
	private current: ReadonlyMap<string, CopyOutcome> = new Map();

	outcomes = () => this.current;

	subscribe = ( listener: () => void ) => {
		this.listeners.add( listener );
		return () => {
			this.listeners.delete( listener );
		};
	};

	/** Hears of every view the user changed, a restored one included, whether or not its copy is stored. */
	onEdit = ( listener: ( id: string ) => void ) => {
		this.editListeners.add( listener );
		return () => {
			this.editListeners.delete( listener );
		};
	};

	/**
	 * The user edited this view. The next sync keeps it. `from` is the saved view the edit starts from, null
	 * for none; the first one stays until the view is saved or matches its saved view again.
	 */
	touch = ( id: string, from?: DashboardViewConfig | null, revision = "" ) => {
		this.touched.add( id );
		if ( from !== undefined && !this.copies.has( id ) ) {
			this.copies.set( id, { base: from, revision } );
		}
		this.edited( id );
	};

	/** True while the view holds an edit of the user's. */
	holds = ( id: string ) => this.copies.has( id ) || this.touched.has( id );

	/** The views that hold one. */
	held = () => [ ...new Set( [ ...this.touched, ...this.copies.keys() ] ) ];

	/** What that edit started from; undefined when the view holds none. */
	baseOf = ( id: string ) => this.copies.get( id )?.base;

	/** Keeps the views a user touched, and lets go of those that match their saved view again. */
	sync( { drafts, shown, persisted, revision, mayKeep }: SyncInput ) {
		for ( const id of new Set( [ ...this.touched, ...this.copies.keys() ] ) ) {
			const draft = drafts[ id ];
			if ( !draft ) {
				continue;
			}
			const saved = shown.find( ( view ) => view.id === id );
			if ( saved && sameView( draft, saved ) ) {
				this.drop( id );
				continue;
			}
			if ( !this.touched.delete( id ) || !mayKeep ) {
				continue;
			}
			const copy  = this.copies.get( id ) ?? { base: ( persisted.has( id ) && saved ) || null, revision };
			if ( copy.draft === draft ) {
				continue;
			}
			copy.draft  = draft;
			this.copies.set( id, copy );
			this.store( id );
		}
	}

	/** The view was saved as `view`. An edit made meanwhile stays, now based on the saved version. */
	saved = ( from: string, view: DashboardViewConfig, revision: string ) => {
		if ( view.id !== from ) {
			this.move( from, view.id );
		}
		this.copies.set( view.id, { ...this.copies.get( view.id ), base: view, revision, draft: undefined } );
		this.touched.add( view.id );
	};

	/** The edit now lives under another id. The next sync stores it there and then removes the old entry. */
	move = ( from: string, to: string ) => {
		const copy = this.copies.get( from );
		if ( !copy ) {
			return;
		}
		this.copies.delete( from );
		this.copies.set( to, { base: copy.base, revision: copy.revision, origin: copy.stored ?? copy.origin } );
		this.touched.delete( from );
		this.touched.add( to );
		this.report( from );
		this.edited( to );
	};

	/** A restored edit. This page stores its own entry first; only then does `origin` go. */
	adopt = ( id: string, base: DashboardViewConfig | null, revision: string, origin: WorkingCopyRef ) => {
		this.copies.set( id, { base, revision, origin, stored: this.copies.get( id )?.stored } );
		this.touched.add( id );
		this.edited( id );
	};

	/** The edit is saved, discarded or deleted: removes the generations this page stored or took over. */
	drop = ( id: string ) => {
		this.touched.delete( id );
		const copy = this.copies.get( id );
		if ( !copy ) {
			return;
		}
		this.copies.delete( id );
		_remove( copy.stored );
		_remove( copy.origin );
		this.report( id );
	};

	/** Stores this page's entries again when something else removed them. `stored` is null for all. */
	recover = ( stored: string | null ) => {
		for ( const [ id, copy ] of this.copies ) {
			if ( !copy.stored || ( stored !== null && scopedName( copy.stored.key ) !== stored ) ) {
				continue;
			}
			if ( !hasViewWorkingCopy( copy.stored ) ) {
				this.store( id );
			}
		}
	};

	// Latest wins: the draft is read once the lock is granted, so edits made while waiting are in it.
	private store( id: string ) {
		if ( this.queued.has( id ) ) {
			return;
		}
		this.queued.add( id );
		// A warning stays up until a write succeeds, rather than blinking with every edit.
		if ( this.current.get( id ) !== "failed" ) {
			this.report( id, "pending" );
		}
		void withViewCopyLock( () => this.write( id ) ).catch( () => {
			this.queued.delete( id );
			if ( this.copies.has( id ) ) {
				this.report( id, "failed" );
			}
		} );
	}

	private write( id: string ) {
		this.queued.delete( id );
		const copy  = this.copies.get( id );
		if ( !copy?.draft ) {
			return;
		}
		copy.stored = storeViewWorkingCopy( { view: copy.draft, base: copy.base, revision: copy.revision } );
		_remove( copy.origin );
		copy.origin = undefined;
		this.report( id, "stored" );
	}

	private edited( id: string ) {
		this.editListeners.forEach( ( listener ) => listener( id ) );
	}

	private report( id: string, outcome?: CopyOutcome ) {
		if ( this.current.get( id ) === outcome ) {
			return;
		}
		const next   = new Map( this.current );
		if ( outcome ) {
			next.set( id, outcome );
		} else {
			next.delete( id );
		}
		this.current = next;
		this.listeners.forEach( ( listener ) => listener() );
	}
}
