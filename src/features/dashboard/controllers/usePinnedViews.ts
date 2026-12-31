"use client";

import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { readPinnedViews, withAlsoPinned, withShownPins, writePinnedViews } from "../persistence/pinnedViews";

/** The pinned view ids of this browser, including ids of views it cannot show right now. */
export function usePinnedViews( initial: () => string[] ) {
	const [ pins, setPins ] = useState( () => ( { ids: initial(), changed: false } ) );

	// Only a change is written, so a browser where nothing was pinned keeps following the default.
	useEffect( () => {
		if ( pins.changed ) {
			writePinnedViews( pins.ids );
		}
	}, [ pins ] );

	const change  = useCallback( ( update: ( ids: string[] ) => string[] ) => {
		setPins( ( current ) => {
			const ids = update( current.ids );
			return ids === current.ids ? current : { ids, changed: true };
		} );
	}, [] );
	/** Reads the stored pins once the views are in. */
	const restore = useCallback( ( viewIds: string[] ) => {
		setPins( { ids: readPinnedViews() ?? viewIds.slice( 0, 2 ), changed: false } );
	}, [] );
	const alsoPin = useCallback(
		( from: string, to: string ) => change( ( ids ) => withAlsoPinned( ids, from, to ) ),
		[ change ]
	);
	const unpin   = useCallback(
		( id: string ) => change( ( ids ) => ( ids.includes( id ) ? ids.filter( ( item ) => item !== id ) : ids ) ),
		[ change ]
	);

	return { ids: pins.ids, change, restore, alsoPin, unpin };
}

export type PinnedViews = ReturnType<typeof usePinnedViews>;

/** The pins among `available`, with the setter the view picker writes through. */
export function useShownPins(
	{ ids, change }: PinnedViews,
	available: string[]
): [string[], Dispatch<SetStateAction<string[]>>] {
	const key      = JSON.stringify( available );
	const present  = useMemo( () => new Set<string>( JSON.parse( key ) ), [ key ] );
	const shown    = useMemo( () => ids.filter( ( id ) => present.has( id ) ), [ ids, present ] );
	const setShown = useCallback(
		( action: SetStateAction<string[]> ) => {
			change( ( all ) => {
				const visible = all.filter( ( id ) => present.has( id ) );
				const next    = typeof action === "function" ? action( visible ) : action;
				return next === visible ? all : withShownPins( all, visible, next );
			} );
		},
		[ change, present ]
	);
	return [ shown, setShown ];
}
