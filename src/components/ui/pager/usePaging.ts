"use client";
// Page state for a list shown one page at a time beside the shared Pager. The
// caller chooses what resets paging, writes the announcement and places the
// pager; this hook keeps the page, its clamp and the pager's screen position.
import { useLayoutEffect, useRef, useState } from "react";

export function usePaging( {
	itemCount,
	pageSize,
	resetKey,
}: {
	itemCount: number;
	pageSize: number;
	// Anything that changes which items are paged, such as a pre-filter or the
	// page size. Item edits should leave it unchanged so the page stays.
	resetKey: string;
} ) {
	// The announcement belongs to page changes made with the pager. Item edits
	// never touch it, so they are not read out again.
	const [ paging, setPaging ] = useState( { key: resetKey, page: 1, announcement: "" } );
	const pagerRef              = useRef<HTMLElement>( null );
	// Where the pager sat in the viewport when a page was chosen.
	const pagerTopRef           = useRef<number | null>( null );
	// Items that stop matching can leave the stored page past the end.
	const pageCount             = Math.max( 1, Math.ceil( itemCount / pageSize ) );
	const currentPage           = Math.min( pageCount, Math.max( 1, paging.key === resetKey ? paging.page : 1 ) );
	// A new reset key starts again at page 1. Resetting the stored page here,
	// not just ignoring it, stops an old page returning when an earlier key is
	// chosen again. Likewise the stored page follows the clamp, so items that
	// match again do not pull the list back to the page it left. Both settle in
	// one extra render.
	if ( paging.key !== resetKey ) {
		setPaging( { key: resetKey, page: 1, announcement: "" } );
	} else if ( paging.page !== currentPage ) {
		setPaging( { ...paging, page: currentPage } );
	}
	// A page of a different height moves the pager. Scroll by the same amount
	// before paint, so the control the user just used stays under the pointer.
	useLayoutEffect( () => {
		const before        = pagerTopRef.current;
		pagerTopRef.current = null;
		if ( before === null || !pagerRef.current ) {
			return;
		}
		const shift         = pagerRef.current.getBoundingClientRect().top - before;
		if ( shift !== 0 ) {
			window.scrollBy( { top: shift, behavior: "instant" } );
		}
	}, [ currentPage ] );

	// Returns whether the page changed.
	const goToPage = ( page: number, announcement = "" ) => {
		if ( page < 1 || page > pageCount || page === currentPage ) {
			return false;
		}
		pagerTopRef.current = pagerRef.current?.getBoundingClientRect().top ?? null;
		setPaging( { key: resetKey, page, announcement } );
		return true;
	};

	return {
		pagerRef,
		currentPage,
		pageCount,
		firstIndex: ( currentPage - 1 ) * pageSize,
		announcement: paging.key === resetKey ? paging.announcement : "",
		goToPage,
	};
}
