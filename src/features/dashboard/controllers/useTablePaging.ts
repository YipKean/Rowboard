"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { usePaging } from "@/components/ui/pager/usePaging";

type Props = {
	itemCount: number;
	pageSize: number;
	resetKey: string;
	loading: boolean;
	hasOlder: boolean;
	setViewingLaterPage: ( viewing: boolean ) => void;
	loadOlder: () => void;
	resetManualRefresh: () => void;
};

export function useTablePaging( {
	itemCount,
	pageSize,
	resetKey,
	loading,
	hasOlder,
	setViewingLaterPage,
	loadOlder,
	resetManualRefresh,
}: Props ) {
	const paging                               = usePaging( { itemCount, pageSize, resetKey } );
	const { pagerRef, currentPage, pageCount } = paging;
	const viewportRef                          = useRef<HTMLDivElement>( null );
	const cardsRef                             = useRef<HTMLUListElement>( null );
	const loadOlderRef                         = useRef<HTMLButtonElement>( null );
	const refreshSlotRef                       = useRef<HTMLDivElement>( null );
	// Choosing a page cancels the jump, but leaves the fetched records in place.
	const olderJumpRef                         = useRef<{ from: number; key: string } | null>( null );
	const focusAfterPageRef                    = useRef( false );
	const canLoadOlder                         = hasOlder && currentPage === pageCount;

	useLayoutEffect( () => {
		setViewingLaterPage( currentPage > 1 );
	}, [ currentPage, setViewingLaterPage ] );

	const goToPage = ( page: number ) => {
		if ( !paging.goToPage( page ) ) {
			return false;
		}
		resetManualRefresh();
		for ( const list of [ viewportRef.current, cardsRef.current ] ) {
			if ( list ) {
				list.scrollTop = 0;
			}
		}
		return true;
	};

	const choosePage = ( page: number ) => {
		olderJumpRef.current = null;
		goToPage( page );
	};

	const restoreLostFocus = () => {
		const active = document.activeElement;
		if ( active && active !== document.body ) {
			return;
		}
		(
			loadOlderRef.current ??
			pagerRef.current?.querySelector<HTMLElement>( '[aria-current="page"]' ) ??
			refreshSlotRef.current?.querySelector<HTMLElement>( "button" )
		)?.focus();
	};

	useEffect( () => {
		if ( !focusAfterPageRef.current ) {
			return;
		}
		focusAfterPageRef.current = false;
		restoreLostFocus();
	} );

	// Show the page containing the first newly loaded record, unless the user
	// chose another page or changed the active filter while the read was pending.
	useEffect( () => {
		const jump           = olderJumpRef.current;
		if ( jump === null || loading ) {
			return;
		}
		olderJumpRef.current = null;
		if ( jump.key === resetKey && goToPage( Math.floor( jump.from / pageSize ) + 1 ) ) {
			focusAfterPageRef.current = true;
		} else {
			restoreLostFocus();
		}
	} );

	const loadOlderRecords = () => {
		olderJumpRef.current = { from: itemCount, key: resetKey };
		resetManualRefresh();
		loadOlder();
	};

	return {
		...paging,
		viewportRef,
		cardsRef,
		loadOlderRef,
		refreshSlotRef,
		canLoadOlder,
		choosePage,
		loadOlder: loadOlderRecords,
	};
}
