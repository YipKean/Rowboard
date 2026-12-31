// What this browser keeps of a view edit that is not saved, so closing the page does not lose it. Each page
// writes under its own writer id, so two tabs never write the same key, with or without Web Locks.
import type { DashboardViewConfig } from "@/lib/dashboard/contracts";
import { newUuid } from "@/lib/newId";
import { workspaceStorage } from "@/lib/session/scopedStorage";
import {
	isSigningOut,
	pageWorkspaceScope,
	scopedName,
	scopeIsCurrent,
	withAccountEditLock,
} from "@/lib/session/workspaceScope";
import { readStoredView, storableView, validatedView } from "../model/viewStructure";

const KEY_PREFIX  = "general-data-dashboard.view-working-copy.v1.";
const WRITER_LOCK = "general-data-dashboard.view-writer.";
const UUID        = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNREADABLE  = "unreadable";

/** One stored generation: its key and which edit. `editId` is "unreadable" for an entry without one. */
export type WorkingCopyRef = { key: string; editId: string };

export type ViewWorkingCopy = WorkingCopyRef & {
	writerId: string;
	view: DashboardViewConfig;
	// The saved view the edit started from; null for a view that had none.
	base: DashboardViewConfig | null;
	revision: string;
	savedAt: string;
};

export type UnreadableWorkingCopy = WorkingCopyRef & { writerId: string };

let writerId                         = "";
let writerHeld: Promise<void> | null = null;

/** One per page load. */
export function viewWriterId() {
	writerId ||= newUuid();
	return writerId;
}

function _locks() {
	return typeof navigator === "undefined" ? undefined : navigator.locks;
}

/** Marks this page as open for as long as it is, so other tabs do not offer its copies as left behind. */
export function holdViewWriter(): Promise<void> {
	writerHeld ??= new Promise( ( granted ) => {
		const locks = _locks();
		if ( !locks ) {
			granted();
			return;
		}
		void locks
			.request( WRITER_LOCK + viewWriterId(), () => {
				granted();
				return new Promise<never>( () => undefined );
			} )
			.catch( () => granted() );
	} );
	return writerHeld;
}

/** Writers whose page is open. Empty without Web Locks, where every other writer's copy is offered. */
export async function openViewWriters(): Promise<ReadonlySet<string>> {
	const { held = [] } = ( await _locks()?.query() ) ?? {};
	return new Set(
		held.flatMap( ( { name = "" } ) =>
			name.startsWith( WRITER_LOCK ) ? [ name.slice( WRITER_LOCK.length ) ] : []
		)
	);
}

/** Runs `write` unless this account is signing out of this browser. Rejects when it did not run. */
export function withViewCopyLock( write: () => void ): Promise<void> {
	const scope   = pageWorkspaceScope();
	if ( scope.kind === "unknown" ) {
		return Promise.reject( new Error( "Nothing is kept before this browser's workspace is known." ) );
	}
	const account = scope.kind === "account" ? scope.scope : null;
	return withAccountEditLock( account, async () => {
		if ( account && ( await isSigningOut( account ) ) ) {
			throw new Error( "This account is signing out of this browser." );
		}
		await holdViewWriter();
		write();
	} );
}

/** Replaces this page's copy of the view. Throws when the browser does not take it. */
export function storeViewWorkingCopy( copy: {
	view: DashboardViewConfig;
	base: DashboardViewConfig | null;
	revision: string;
} ): WorkingCopyRef {
	const stored = storableView( copy.view );
	const base   = copy.base && validatedView( copy.base );
	if ( !stored || ( copy.base && base?.id !== stored.view.id ) ) {
		throw new Error( "The view configuration is invalid." );
	}
	const ref    = { key: `${ KEY_PREFIX }${ stored.view.id }.${ viewWriterId() }`, editId: newUuid() };
	workspaceStorage.set(
		ref.key,
		JSON.stringify( {
			...stored,
			base,
			revision: copy.revision,
			savedAt: new Date().toISOString(),
			editId: ref.editId,
		} )
	);
	return ref;
}

// This scope's stored copies, by key without the scope.
function _entries() {
	const suffix = scopedName( "" );
	return Array.from( { length: localStorage.length }, ( _, index ) => localStorage.key( index ) ).flatMap(
		( stored ) => {
			if ( !stored?.startsWith( KEY_PREFIX ) || !stored.endsWith( suffix ) ) {
				return [];
			}
			const key      = stored.slice( 0, stored.length - suffix.length );
			const writerId = key.slice( -36 );
			const viewId   = key.slice( KEY_PREFIX.length, -37 );
			return viewId && UUID.test( writerId ) && key.at( -37 ) === "." ? [ { key, viewId, writerId } ] : [];
		}
	);
}

function _generation( raw: string ) {
	try {
		const { editId } = JSON.parse( raw );
		return UUID.test( editId ) ? ( editId as string ) : UNREADABLE;
	} catch {
		return UNREADABLE;
	}
}

function _isTime( value: unknown ): value is string {
	return (
		typeof value === "string" &&
		!Number.isNaN( Date.parse( value ) ) &&
		new Date( value ).toISOString() === value
	);
}

function _readCopy( raw: string, viewId: string ) {
	try {
		const value = JSON.parse( raw );
		const view  = readStoredView( value.view, value.blanks );
		const base  = value.base === null ? null : validatedView( value.base );
		if ( view?.id !== viewId || ( value.base !== null && base?.id !== viewId ) ) {
			return null;
		}
		if ( typeof value.revision !== "string" || !UUID.test( value.editId ) || !_isTime( value.savedAt ) ) {
			return null;
		}
		return {
			view,
			base,
			revision: value.revision as string,
			savedAt: value.savedAt,
			editId: value.editId as string,
		};
	} catch {
		return null;
	}
}

/** Every copy of this scope, newest first, and the entries that cannot be read. Each stands on its own. */
export function listViewWorkingCopies() {
	if ( !scopeIsCurrent() ) {
		throw new Error( "This page's account changed." );
	}
	const copies: ViewWorkingCopy[]           = [];
	const unreadable: UnreadableWorkingCopy[] = [];
	for ( const { key, viewId, writerId } of _entries() ) {
		const raw  = workspaceStorage.get( key );
		if ( raw === null ) {
			continue;
		}
		const copy = _readCopy( raw, viewId );
		if ( copy ) {
			copies.push( { ...copy, key, writerId } );
		} else {
			unreadable.push( { key, writerId, editId: _generation( raw ) } );
		}
	}
	copies.sort( ( left, right ) => right.savedAt.localeCompare( left.savedAt ) );
	return { copies, unreadable };
}

export function hasViewWorkingCopy( { key, editId }: WorkingCopyRef ) {
	const raw = workspaceStorage.get( key );
	return raw !== null && _generation( raw ) === editId;
}

/** Removes exactly that generation; a newer one under the same key stays. */
export function removeViewWorkingCopy( ref: WorkingCopyRef ) {
	if ( hasViewWorkingCopy( ref ) ) {
		workspaceStorage.remove( ref.key );
	}
}

/** True for a `storage` event key that holds a working copy. */
export function isViewWorkingCopyKey( stored: string ) {
	return stored.startsWith( KEY_PREFIX );
}

/**
 * What sign-out would discard, one entry per stored generation, so a later edit is a new entry.
 * `unreadable` stands for copies that cannot be listed, so they are never discarded unannounced.
 */
export function viewWorkingCopyEntries(): string[] {
	if ( pageWorkspaceScope().kind !== "account" ) {
		return [];
	}
	try {
		if ( !scopeIsCurrent() ) {
			return [ UNREADABLE ];
		}
		return _entries().flatMap( ( { key } ) => {
			const raw = workspaceStorage.get( key );
			return raw === null ? [] : [ `${ key }:${ _generation( raw ) }` ];
		} );
	} catch {
		return [ UNREADABLE ];
	}
}

/** True when this scope holds a copy, or may: a listing that fails counts as one. */
export function hasViewWorkingCopies() {
	try {
		return !scopeIsCurrent() || _entries().length > 0;
	} catch {
		return true;
	}
}

/** True for a stored copy, by its full key, that the confirmed sign-out entries do not list. */
export function isUnapprovedWorkingCopy( stored: string, approved: string[] ) {
	if ( !stored.startsWith( KEY_PREFIX ) ) {
		return false;
	}
	const key = stored.slice( 0, stored.lastIndexOf( "@" ) );
	return !approved.includes( `${ key }:${ _generation( localStorage.getItem( stored ) ?? "" ) }` );
}
