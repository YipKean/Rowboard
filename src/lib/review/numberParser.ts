// Reads the numbers written in a piece of text, in the order they appear, so
// a number field can take its value from a text field such as "MYR 18.90".

export type ParsedNumber = { value: number; text: string; before: string; after: string };

export const MAX_PARSED_NUMBERS = 10;

const CONTEXT_LENGTH = 24;
const MAX_DIGITS     = 15;
// Grouped thousands come first, so 1,203.55 reads as one number, not 1 and 203.55.
const NUMBER_PATTERN = /-?(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?/g;

function _context( text: string ) {
	return text.replace( /\s+/g, " " );
}

function _before( source: string, start: number ) {
	const from = Math.max( 0, start - CONTEXT_LENGTH );
	return ( from > 0 ? "…" : "" ) + _context( source.slice( from, start ) ).trimStart();
}

function _after( source: string, end: number ) {
	const to = Math.min( source.length, end + CONTEXT_LENGTH );
	return _context( source.slice( end, to ) ).trimEnd() + ( to < source.length ? "…" : "" );
}

export function parseNumbers( source: string ): ParsedNumber[] {
	const numbers: ParsedNumber[] = [];
	for ( const match of source.matchAll( NUMBER_PATTERN ) ) {
		let start    = match.index;
		let text     = match[ 0 ];
		// A hyphen joined to a word or number is a separator, as in 2026-11-30.
		if ( text.startsWith( "-" ) && start > 0 && /[\p{L}\p{N}]/u.test( source[ start - 1 ] ) ) {
			start += 1;
			text   = text.slice( 1 );
		}
		const digits = text.replace( /\D/g, "" );
		// Longer runs are references or card numbers, and a double cannot hold them exactly.
		if ( digits.length > MAX_DIGITS ) {
			continue;
		}
		const end    = start + text.length;
		numbers.push( {
			value: Number( text.replace( /,/g, "" ) ),
			text,
			before: _before( source, start ),
			after: _after( source, end ),
		} );
		if ( numbers.length === MAX_PARSED_NUMBERS ) {
			break;
		}
	}
	return numbers;
}
