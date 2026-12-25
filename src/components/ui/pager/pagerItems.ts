export type PagerItem = number | "gap";

// Fewer slots than this cannot show first, last, the current page with its
// neighbours and both gaps.
export const MIN_PAGER_SLOTS = 7;

// Every page when they fit in the slots. Otherwise exactly `slots` items: the
// first and last pages, a run around the current page, and a gap ("…") on
// each side that hides pages. A fixed count keeps the list's width, so the
// controls beside it never move.
export function pagerItems( current: number, count: number, slots: number ): PagerItem[] {
	const pages = ( from: number, to: number ) =>
		Array.from( { length: to - from + 1 }, ( _, index ) => from + index );
	const size  = Math.max( MIN_PAGER_SLOTS, Math.floor( slots ) );
	if ( count <= size ) {
		return pages( 1, count );
	}
	if ( current <= size - 3 ) {
		return [ ...pages( 1, size - 2 ), "gap", count ];
	}
	if ( current >= count - ( size - 4 ) ) {
		return [ 1, "gap", ...pages( count - ( size - 3 ), count ) ];
	}
	const start = current - Math.floor( ( size - 5 ) / 2 );
	return [ 1, "gap", ...pages( start, start + size - 5 ), "gap", count ];
}
