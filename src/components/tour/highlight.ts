export type Spot = { x: number; y: number; w: number; h: number; r: number };

const PAD    = 4;
const RADIUS = 14;
const EDGE   = 8;

function _box( { x, y, w, h, r }: Spot, grow: number ) {
	const [ left, top, width, height ] = [ x - grow, y - grow, w + 2 * grow, h + 2 * grow ];
	const radius                       = Math.max( 0, Math.min( r + grow, width / 2, height / 2 ) );
	const arc                          = ( dx: number, dy: number ) => `a${ radius } ${ radius } 0 0 1 ${ dx } ${ dy }`;
	return [
		`M${ left + radius } ${ top }H${ left + width - radius }${ arc( radius, radius ) }`,
		`V${ top + height - radius }${ arc( -radius, radius ) }H${ left + radius }${ arc( -radius, -radius ) }`,
		`V${ top + radius }${ arc( radius, -radius ) }Z`,
	].join( "" );
}

/** The ring around a spot, as a clip path: what lies between its outer and its inner edge. */
export function ringPath( spot: Spot, inner = 0, outer = 3 ) {
	return `path(evenodd,"${ _box( spot, outer ) }${ _box( spot, inner ) }")`;
}

/** Everything but the spot. */
export function shadePath( spot: Spot ) {
	return `path(evenodd,"M-9 -9H99999V99999H-9Z${ _box( spot, 0 ) }")`;
}

/** The place of an element in the window, kept inside it so that the ring never leaves the screen. */
export function spotOf( element: Element, width: number ): Spot {
	const rect  = element.getBoundingClientRect();
	const left  = Math.max( EDGE / 2, rect.left - PAD );
	const right = Math.min( width - EDGE / 2, rect.right + PAD );
	return { x: left, y: rect.top - PAD, w: Math.max( 0, right - left ), h: rect.height + 2 * PAD, r: RADIUS };
}

/** Where the ring is on its way from one spot to another. Slow at both ends. */
export function between( from: Spot, to: Spot, progress: number ): Spot {
	const t    = Math.min( 1, Math.max( 0, progress ) );
	const ease = t < 0.5 ? 8 * t ** 4 : 1 - ( -2 * t + 2 ) ** 4 / 2;
	const mix  = ( key: keyof Spot ) => from[ key ] + ( to[ key ] - from[ key ] ) * ease;
	return { x: mix( "x" ), y: mix( "y" ), w: mix( "w" ), h: mix( "h" ), r: mix( "r" ) };
}

/** Longer ways take longer, within what still feels direct. */
export function travelMs( from: Spot, to: Spot ) {
	const far = Math.abs( to.x - from.x ) + Math.abs( to.y - from.y ) + Math.abs( to.h - from.h );
	return Math.min( 680, 360 + far * 0.4 );
}
