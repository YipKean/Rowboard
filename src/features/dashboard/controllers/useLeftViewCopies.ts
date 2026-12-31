"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DashboardViewConfig } from "@/lib/dashboard/contracts";
import { sameView } from "../model/viewStructure";
import {
	isViewWorkingCopyKey,
	listViewWorkingCopies,
	openViewWriters,
	removeViewWorkingCopy,
	viewWriterId,
	type UnreadableWorkingCopy,
	type ViewWorkingCopy,
	type WorkingCopyRef,
} from "../persistence/viewWorkingCopy";

type Left = { copies: ViewWorkingCopy[]; unreadable: UnreadableWorkingCopy[] };

const NONE: Left = { copies: [], unreadable: [] };

// Leaves out a copy that holds nothing a saved view does not, and removes it. Without Web Locks its page may
// still be open and store it again, so each key is removed once: removing every time would never end.
function _differs( copy: ViewWorkingCopy, saved: readonly DashboardViewConfig[], removed: Set<string> ) {
	if ( !saved.some( ( view ) => sameView( copy.view, view ) ) ) {
		return true;
	}
	if ( !removed.has( copy.key ) ) {
		removed.add( copy.key );
		try {
			removeViewWorkingCopy( copy );
		} catch {
			// The next page load tries again.
		}
	}
	return false;
}

/** The copies that pages now closed left in this browser. Empty until `ready`. */
export function useLeftViewCopies( ready: boolean, saved: readonly DashboardViewConfig[] ) {
	const [ left, setLeft ] = useState( NONE );
	const request           = useRef( 0 );
	// Restored or discarded here, so not offered again while the storage catches up.
	const taken             = useRef( new Set<string>() );
	const removed           = useRef( new Set<string>() );

	const refresh = useCallback( async () => {
		const current = ++request.current;
		try {
			// Read first, then ask who is open: a writer holds its lock before it writes.
			const listed = await Promise.resolve().then( listViewWorkingCopies );
			const open   = await openViewWriters();
			if ( current !== request.current ) {
				return;
			}
			const closed = ( { writerId }: { writerId: string } ) =>
				writerId !== viewWriterId() && !open.has( writerId );
			setLeft( {
				copies: listed.copies.filter(
					( copy ) =>
						closed( copy ) &&
						!taken.current.has( copy.editId ) &&
						_differs( copy, saved, removed.current )
				),
				unreadable: listed.unreadable.filter( closed ),
			} );
		} catch {
			if ( current === request.current ) {
				setLeft( NONE );
			}
		}
	}, [ saved ] );

	useEffect( () => {
		if ( !ready ) {
			return;
		}
		const again = () => void refresh();
		function onStorage( event: StorageEvent ) {
			if ( event.key === null || isViewWorkingCopyKey( event.key ) ) {
				again();
			}
		}
		// A page closed in the meantime sends no event of its own.
		function onShown() {
			if ( document.visibilityState === "visible" ) {
				again();
			}
		}
		again();
		window.addEventListener( "storage", onStorage );
		window.addEventListener( "focus", again );
		document.addEventListener( "visibilitychange", onShown );
		return () => {
			window.removeEventListener( "storage", onStorage );
			window.removeEventListener( "focus", again );
			document.removeEventListener( "visibilitychange", onShown );
		};
	}, [ ready, refresh ] );

	const take = useCallback( ( { key, editId }: WorkingCopyRef ) => {
		taken.current.add( editId );
		const others = ( ref: WorkingCopyRef ) => ref.key !== key || ref.editId !== editId;
		setLeft( ( current ) => ( {
			copies: current.copies.filter( others ),
			unreadable: current.unreadable.filter( others ),
		} ) );
	}, [] );

	return { ...( ready ? left : NONE ), refresh, take };
}
