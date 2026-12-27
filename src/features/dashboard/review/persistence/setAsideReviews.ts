import { workspaceStorage } from "@/lib/session/scopedStorage";
import { pageWorkspaceScope, scopedName, scopeIsCurrent } from "@/lib/session/workspaceScope";
import { hashHex } from "../model/reviewState";

// Review edits the server refused, kept when its newer copy took their place in this browser. They belong to
// the account like the working copy does, so signing out asks about them and removes them.

const KEY_PREFIX = "general-data-dashboard.review-set-aside.v1.";
const ID_PATTERN = /^[0-9a-f]{16}$/;
// The review text follows as it was, so reading the time does not parse megabytes.
const HEADER     = /^\{"savedAt":"([^"]+)","review":/;

export type SetAsideReview = { id: string; savedAt: string; bytes: number };

export function isSetAsideKey( key: string | null ) {
	return !!key?.startsWith( KEY_PREFIX );
}

/** Stores the edits under their own fingerprint, so trying again after an interruption adds no second copy. */
export function setReviewAside( raw: string ) {
	const id = hashHex( raw );
	workspaceStorage.set( KEY_PREFIX + id, `{"savedAt":"${ new Date().toISOString() }","review":${ raw }}` );
	if ( readSetAsideReview( id ) !== raw ) {
		throw new Error( "The set-aside review edits could not be verified." );
	}
	return id;
}

export function removeSetAsideReview( id: string ) {
	workspaceStorage.remove( KEY_PREFIX + id );
}

/** The review text of one copy. Throws when it is gone or damaged. */
export function readSetAsideReview( id: string ) {
	const stored = workspaceStorage.get( KEY_PREFIX + id );
	const header = stored?.match( HEADER );
	if ( !stored || !header ) {
		throw new Error( "The set-aside review edits could not be read." );
	}
	return stored.slice( header[ 0 ].length, -1 );
}

/** Ids of the copies this account has in this browser. */
export function setAsideReviewIds() {
	const suffix = scopedName( "" );
	if ( !scopeIsCurrent() || pageWorkspaceScope().kind === "unknown" ) {
		return [];
	}
	return Array.from( { length: localStorage.length }, ( _, index ) => localStorage.key( index ) ?? "" )
		.filter( ( key ) => isSetAsideKey( key ) && key.endsWith( suffix ) )
		.map( ( key ) => key.slice( KEY_PREFIX.length, key.length - suffix.length ) )
		.filter( ( id ) => ID_PATTERN.test( id ) );
}

/** The copies, newest first. */
export function listSetAsideReviews(): SetAsideReview[] {
	return setAsideReviewIds()
		.flatMap( ( id ) => {
			const stored = workspaceStorage.get( KEY_PREFIX + id ) ?? "";
			const header = stored.match( HEADER );
			return header ? [ { id, savedAt: header[ 1 ], bytes: new TextEncoder().encode( stored ).length } ] : [];
		} )
		.sort( ( left, right ) => right.savedAt.localeCompare( left.savedAt ) );
}
