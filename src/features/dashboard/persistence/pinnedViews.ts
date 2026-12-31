import { projectVisibleOrder } from "@/components/view-picker/viewSelection";
import { workspaceStorage } from "@/lib/session/scopedStorage";

const KEY = "general-data-dashboard.pinned-views.v1";

/** This scope's pinned view ids, in order. Null when none were ever chosen here; empty means none. */
export function readPinnedViews(): string[] | null {
	try {
		const value = JSON.parse( workspaceStorage.get( KEY ) ?? "null" );
		if ( !Array.isArray( value ) ) {
			return null;
		}
		return [ ...new Set( value.filter( ( id ): id is string => typeof id === "string" ) ) ];
	} catch {
		return null;
	}
}

export function writePinnedViews( ids: readonly string[] ) {
	try {
		workspaceStorage.set( KEY, JSON.stringify( ids ) );
	} catch {
		// A pin is a convenience: a browser that does not take it keeps it for this page only.
	}
}

/** `all` after the pins on screen changed from `shown` to `next`. Ids not on screen keep their places. */
export function withShownPins( all: string[], shown: string[], next: string[] ) {
	const kept    = all.filter( ( id ) => !shown.includes( id ) || next.includes( id ) );
	const ordered = projectVisibleOrder(
		kept,
		shown.filter( ( id ) => next.includes( id ) ),
		next.filter( ( id ) => shown.includes( id ) )
	);
	return [ ...ordered, ...next.filter( ( id ) => !all.includes( id ) ) ];
}

/** Pins `to` after `from`, for a view that was saved under a new id while its old id stays in use. */
export function withAlsoPinned( ids: string[], from: string, to: string ) {
	const at = ids.indexOf( from );
	if ( at < 0 || ids.includes( to ) ) {
		return ids;
	}
	return [ ...ids.slice( 0, at + 1 ), to, ...ids.slice( at + 1 ) ];
}
