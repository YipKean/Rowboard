"use client";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
export function useShortcutLayout( activeId: string, pinnedIds: readonly string[] ) {
	const [ visiblePinnedIds, setVisiblePinnedIds ] = useState<string[]>( [] );
	const shortcutRowRef                            = useRef<HTMLDivElement | null>( null );
	const measureMoreRef                            = useRef<HTMLButtonElement | null>( null );
	const measureRefs                               = useRef<Record<string, HTMLSpanElement | null>>( {} );
	const measureShortcuts                          = useCallback( () => {
		const row                   = shortcutRowRef.current;
		const more                  = measureMoreRef.current;
		if ( !row || !more || row.clientWidth === 0 ) {
			return;
		}
		const available             = row.clientWidth;
		const reserved              = more.getBoundingClientRect().width + 8;
		let used                    = 0;
		const nextVisible: string[] = [];
		for ( const id of pinnedIds ) {
			if ( id === activeId ) {
				continue;
			}
			const chip  = measureRefs.current[ id ];
			if ( !chip ) {
				continue;
			}
			const width = chip.getBoundingClientRect().width;
			const next  = used + ( nextVisible.length ? 8 : 0 ) + width;
			if ( next + reserved > available ) {
				break;
			}
			nextVisible.push( id );
			used        = next;
		}
		setVisiblePinnedIds( ( current ) =>
			current.length === nextVisible.length && current.every( ( id, index ) => id === nextVisible[ index ] )
				? current
				: nextVisible
		);
	}, [ activeId, pinnedIds ] );

	useLayoutEffect( () => {
		const row      = shortcutRowRef.current;
		if ( !row ) {
			return;
		}
		let frame      = 0;
		const observer = new ResizeObserver( () => {
			window.cancelAnimationFrame( frame );
			frame = window.requestAnimationFrame( measureShortcuts );
		} );
		observer.observe( row );
		if ( measureMoreRef.current ) {
			observer.observe( measureMoreRef.current );
		}
		Object.values( measureRefs.current ).forEach( ( element ) => {
			if ( element ) {
				observer.observe( element );
			}
		} );
		measureShortcuts();
		return () => {
			observer.disconnect();
			window.cancelAnimationFrame( frame );
		};
	}, [ measureShortcuts ] );

	return { visiblePinnedIds, setVisiblePinnedIds, shortcutRowRef, measureMoreRef, measureRefs };
}
