export const CHART_TEXT_SIZE = 12;

// SVG cannot measure text before it is drawn; the native sans averages about
// 0.55em per character, which is close enough to decide whether a label fits.
export function textWidth( text: string, size = CHART_TEXT_SIZE ) {
	return Math.ceil( text.length * size * 0.55 );
}

export type NiceScale = { min: number; max: number; ticks: number[] };

// Steps come from 1, 2, 2.5, 5 and 10 times a power of ten.
const STEP_FACTORS = [ 1, 2, 2.5, 5, 10 ];

// One extra decimal keeps steps such as 2.5 and 0.25 exact.
function cleanFloat( value: number, step: number ) {
	const decimals = Math.max( 0, 1 - Math.floor( Math.log10( step ) ) );
	return Number( value.toFixed( decimals ) );
}

function candidateSteps( rough: number ) {
	const power = 10 ** Math.floor( Math.log10( rough ) );
	return [ power / 10, power, power * 10 ].flatMap( ( base ) => STEP_FACTORS.map( ( factor ) => factor * base ) );
}

// Round ticks around the data. Bars must keep a zero baseline; continuous
// point axes may start wherever the data does. Of the steps that give at most
// count + 1 ticks, the one that leaves the least empty room beyond the data
// wins, so a short bar never ends up on a domain twice its length.
export function niceScale( low: number, high: number, includeZero: boolean, count = 5 ): NiceScale {
	let min                                                                      = includeZero ? Math.min( low, 0 ) : low;
	let max                                                                      = includeZero ? Math.max( high, 0 ) : high;
	if ( min === max ) {
		min = includeZero ? min : min - 1;
		max = max + 1;
	}
	const range                                                                  = max - min;
	let best: { step: number; start: number; end: number; ticks: number } | null = null;
	let bestOvershoot                                                            = Infinity;
	for ( const step of candidateSteps( range / ( count - 1 ) ) ) {
		const start     = Math.floor( min / step ) * step;
		const end       = Math.ceil( max / step ) * step;
		const ticks     = Math.round( ( end - start ) / step ) + 1;
		if ( ticks < 2 || ticks > count + 1 ) {
			continue;
		}
		const overshoot = min - start + ( end - max );
		const tie       = Math.abs( overshoot - bestOvershoot ) <= range * 1e-9;
		const closer    = best !== null && Math.abs( ticks - count ) < Math.abs( best.ticks - count );
		if ( overshoot < bestOvershoot - range * 1e-9 || ( tie && closer ) ) {
			best          = { step, start, end, ticks };
			bestOvershoot = overshoot;
		}
	}
	// Some step always qualifies; the fallback only guards a degenerate range.
	const chosen                                                                 = best ?? { step: range, start: min, end: max, ticks: 2 };
	const ticks                                                                  = Array.from( { length: chosen.ticks }, ( _, index ) =>
		cleanFloat( chosen.start + index * chosen.step, chosen.step )
	);
	return { min: ticks[ 0 ], max: ticks[ ticks.length - 1 ], ticks };
}

// Labels wrap between words. A word wider than the line is either split, so
// every character stays readable, or cut short with an ellipsis when the full
// text is available elsewhere (an SVG title, an accessible name).
export function wrapLabel(
	text: string,
	maxChars: number,
	overflow: "split" | "truncate" = "split"
): string[] {
	const limit           = Math.max( 4, Math.floor( maxChars ) );
	const lines: string[] = [];
	let current           = "";
	for ( const word of text.split( /\s+/ ).filter( Boolean ) ) {
		let rest = word;
		if ( overflow === "truncate" && rest.length > limit ) {
			rest = `${ rest.slice( 0, limit - 1 ) }…`;
		}
		while ( rest.length > limit ) {
			if ( current ) {
				lines.push( current );
				current = "";
			}
			lines.push( rest.slice( 0, limit ) );
			rest = rest.slice( limit );
		}
		if ( !current ) {
			current = rest;
		} else if ( `${ current } ${ rest }`.length <= limit ) {
			current = `${ current } ${ rest }`;
		} else {
			lines.push( current );
			current = rest;
		}
	}
	if ( current ) {
		lines.push( current );
	}
	return lines.length > 0 ? lines : [ "" ];
}

// A bar with square baseline and a 4px rounded data end. `end` is the side
// of the rectangle that carries the value.
export function barPath(
	x: number,
	y: number,
	width: number,
	height: number,
	end: "top" | "bottom" | "left" | "right",
	radius = 4
) {
	const r      = Math.min( radius, width / 2, height / 2 );
	const right  = x + width;
	const bottom = y + height;
	switch ( end ) {
		case "top":
			return `M${ x } ${ bottom }V${ y + r }Q${ x } ${ y } ${ x + r } ${ y }H${ right - r }Q${ right } ${ y } ${ right } ${ y + r }V${ bottom }Z`;
		case "bottom":
			return `M${ x } ${ y }V${ bottom - r }Q${ x } ${ bottom } ${ x + r } ${ bottom }H${ right - r }Q${ right } ${ bottom } ${ right } ${ bottom - r }V${ y }Z`;
		case "right":
			return `M${ x } ${ y }H${ right - r }Q${ right } ${ y } ${ right } ${ y + r }V${ bottom - r }Q${ right } ${ bottom } ${ right - r } ${ bottom }H${ x }Z`;
		case "left":
			return `M${ right } ${ y }H${ x + r }Q${ x } ${ y } ${ x } ${ y + r }V${ bottom - r }Q${ x } ${ bottom } ${ x + r } ${ bottom }H${ right }Z`;
	}
}
