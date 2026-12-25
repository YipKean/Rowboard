import { accountScopedName, assertScopeCurrent, scopedName, scopeIsCurrent } from "./workspaceScope";

const KEY_PREFIX = "general-data-dashboard.";

/**
 * This page's copy of a workspace key in localStorage. Once another tab moves the browser to another
 * scope, reads find nothing and writes throw, so this page can neither show nor restore what was cleared.
 */
export const workspaceStorage = {
	get( base: string ) {
		return scopeIsCurrent() ? localStorage.getItem( scopedName( base ) ) : null;
	},
	set( base: string, value: string ) {
		assertScopeCurrent();
		localStorage.setItem( scopedName( base ), value );
	},
	remove( base: string ) {
		assertScopeCurrent();
		localStorage.removeItem( scopedName( base ) );
	},
};

/**
 * Call right after opening this page's copy of a workspace database, before any transaction. A delete
 * waits for open connections, so a write that passes this check finishes before a cleanup removes it.
 */
export function checkedDatabase( database: IDBDatabase ) {
	if ( !scopeIsCurrent() ) {
		database.close();
		assertScopeCurrent();
	}
	return database;
}

/** Removes every workspace key `scope` holds in localStorage, except the ones `keep` accepts. */
export function forgetScopedKeys( scope: string, keep: ( key: string ) => boolean = () => false ) {
	const suffix = accountScopedName( "", scope );
	const keys   = Array.from( { length: localStorage.length }, ( _, index ) => localStorage.key( index ) );
	for ( const key of keys ) {
		if ( key?.startsWith( KEY_PREFIX ) && key.endsWith( suffix ) && !keep( key ) ) {
			localStorage.removeItem( key );
		}
	}
}

/** Deletes an IndexedDB database, or rejects when an open connection holds it longer than `timeoutMs`. */
export function deleteDatabase( name: string, timeoutMs = 10_000 ) {
	return new Promise<void>( ( resolve, reject ) => {
		const timer       = setTimeout( () => reject( new Error( `${ name } is still open in another tab.` ) ), timeoutMs );
		const request     = indexedDB.deleteDatabase( name );
		request.onsuccess = () => {
			clearTimeout( timer );
			resolve();
		};
		request.onerror   = () => {
			clearTimeout( timer );
			reject( request.error );
		};
	} );
}
