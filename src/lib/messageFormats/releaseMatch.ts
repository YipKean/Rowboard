// Frozen 218d76a matcher for the migration preview only. Never use for active money matching.
import {
	symbolAtEnd,
	symbolAtStart,
	wordingParts,
	type CustomFields,
	type WordingPart,
} from "./releaseWording";

// Reads the values out of one line of a message. The search walks the line itself and remembers where
// it already failed. A regular expression made from typed text could take minutes on a long line.

/** The same limit the rules in code have. */
export const MAX_LINE = 500;

export type Matched = {
	/** With two decimals and no thousands separators, such as "1234.50". */
	amount: string | null;
	merchant: string | null;
	values: Record<string, string | number>;
};

type Step =
	{ kind: "words"; words: string; shown: string } | { kind: "amount" | "number" | "text"; field: string };

export type CompiledWording = { steps: Step[] };

/** How far a message fits a wording, for telling a person where the two part ways. */
export type Mismatch =
	| { reason: "words"; expected: string; found: string }
	| { reason: "wordsAfter"; expected: string; field: string }
	| { reason: "number"; field: string; found: string }
	| { reason: "rest"; found: string };

const AMOUNT = /(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?!\d|[.,]\d)/y;
const NUMBER = /[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?!\d|[.,]\d)/y;

/** One spelling for the characters phones vary: quotes and spaces. Letters keep their case. */
export function plainLine( line: string ) {
	return line
		.normalize( "NFC" )
		.replace( /[‘’`´]/g, "'" )
		.replace( /[\s\u00a0\u200b]+/g, " " )
		.trim()
		.replace( /\s*\.$/, "" );
}

// Lower case one character at a time, so a position in the result is the same position in the line.
function _folded( text: string ) {
	return Array.from( { length: text.length }, ( _, index ) => {
		const lower = text[ index ].toLowerCase();
		return lower.length === 1 ? lower : text[ index ];
	} ).join( "" );
}

function _step( part: WordingPart, next: WordingPart | undefined, fields: CustomFields ): Step {
	if ( "text" in part ) {
		const beforeAmount = !!next && "field" in next && next.field === "amount";
		// "RM {amount}" also reads "RM5", so the space before an amount is left to the amount.
		const shown        = beforeAmount ? part.text.trimEnd() : part.text;
		return { kind: "words", words: _folded( shown ), shown };
	}
	if ( part.field === "amount" ) {
		return { kind: "amount", field: part.field };
	}
	const type = Object.hasOwn( fields, part.field ) ? fields[ part.field ].type : "text";
	return { kind: type, field: part.field };
}

export function compileWording( wording: string, fields: CustomFields ): CompiledWording {
	const parts = wordingParts( plainLine( wording ) );
	return {
		steps: parts
			.map( ( part, index ) => _step( part, parts[ index + 1 ], fields ) )
			.filter( ( step ) => step.kind !== "words" || step.words !== "" ),
	};
}

type Line = { text: string; folded: string };

function _numberAt( pattern: RegExp, line: Line, at: number ) {
	pattern.lastIndex = at;
	return pattern.exec( line.text );
}

/** Where an amount that starts at `at` ends, and its digits. The symbol may be missing or typed before it. */
function _amountAt( line: Line, at: number, symbolTyped: boolean ) {
	let from    = line.text[ at ] === " " ? at + 1 : at;
	if ( !symbolTyped ) {
		from += symbolAtStart( line.text.slice( from ) ).length;
		from  = line.text[ from ] === " " ? from + 1 : from;
	}
	const match = _numberAt( AMOUNT, line, from );
	if ( !match ) {
		return null;
	}
	const whole = Number( match[ 1 ].replaceAll( ",", "" ) );
	const value = `${ whole }.${ ( match[ 2 ] ?? "" ).padEnd( 2, "0" ) }`;
	return Number.isSafeInteger( whole ) && Number( value ) !== 0 ? { end: from + match[ 0 ].length, value } : null;
}

type Found = Map<number, string>;

/** Fills `found` with the text of each field when the steps from `index` fit the line from `at`. */
function _fits(
	steps: Step[],
	line: Line,
	index: number,
	at: number,
	found: Found,
	failed: Set<number>
): boolean {
	if ( index === steps.length ) {
		return at === line.text.length;
	}
	const state = index * ( MAX_LINE + 1 ) + at;
	if ( failed.has( state ) ) {
		return false;
	}
	for ( const { end, value } of _candidates( steps, line, index, at ) ) {
		if ( _fits( steps, line, index + 1, end, found, failed ) ) {
			if ( value !== null ) {
				found.set( index, value );
			}
			return true;
		}
	}
	failed.add( state );
	return false;
}

function* _candidates( steps: Step[], line: Line, index: number, at: number ) {
	const step = steps[ index ];
	if ( step.kind === "words" ) {
		if ( line.folded.startsWith( step.words, at ) ) {
			yield { end: at + step.words.length, value: null };
		}
		return;
	}
	if ( step.kind === "amount" ) {
		const before = steps[ index - 1 ];
		const amount = _amountAt( line, at, before?.kind === "words" && symbolAtEnd( before.words ) !== null );
		if ( amount ) {
			yield amount;
		}
		return;
	}
	if ( step.kind === "number" ) {
		const match = _numberAt( NUMBER, line, at );
		if ( match ) {
			yield { end: at + match[ 0 ].length, value: match[ 0 ] };
		}
		return;
	}
	yield* _texts( line, at, index === steps.length - 1 );
}

// The shortest text first, so "{merchant} on" stops at the first " on" that lets the rest fit.
function* _texts( line: Line, at: number, last: boolean ) {
	const { length } = line.text;
	for ( let end = last ? length : at + 1; end <= length; end++ ) {
		const value = line.text.slice( at, end );
		if ( value.trim() ) {
			yield { end, value };
		}
	}
}

function _read( steps: Step[], found: Found ): Matched {
	const matched: Matched = { amount: null, merchant: null, values: {} };
	for ( const [ index, value ] of found ) {
		const step  = steps[ index ];
		if ( step.kind === "words" || step.field === "text" ) {
			continue;
		}
		const clean = value.trim().replace( /\.$/, "" ).trim();
		if ( step.kind === "amount" ) {
			matched.amount = value;
		} else if ( step.field === "merchant" ) {
			matched.merchant = clean;
		} else {
			matched.values[ step.field ] = step.kind === "number" ? Number( value.replaceAll( ",", "" ) ) : clean;
		}
	}
	return matched;
}

function _line( text: string ): Line {
	return { text, folded: _folded( text ) };
}

/** The values in `line`, or null when it does not fit from its first to its last word. */
export function matchLine( { steps }: CompiledWording, line: string ): Matched | null {
	const text         = plainLine( line );
	if ( !text || text.length > MAX_LINE || steps.length === 0 ) {
		return null;
	}
	const found: Found = new Map();
	return _fits( steps, _line( text ), 0, 0, found, new Set() ) ? _read( steps, found ) : null;
}

/** The furthest place each part can start, following the shortest reading of the parts before it. */
export function explainMismatch( { steps }: CompiledWording, message: string ): Mismatch | null {
	const line  = _line( plainLine( message ) );
	let at      = 0;
	for ( const [ index, step ] of steps.entries() ) {
		if ( step.kind === "text" ) {
			continue;
		}
		const open = index > 0 && steps[ index - 1 ].kind === "text" ? steps[ index - 1 ] : null;
		const end  = open ? _laterEnd( steps, line, index, at + 1 ) : _firstEnd( steps, line, index, at );
		if ( end !== null ) {
			at = end;
			continue;
		}
		if ( step.kind !== "words" ) {
			return { reason: "number", field: step.field, found: line.text.slice( at ).trim() };
		}
		return open && "field" in open
			? { reason: "wordsAfter", expected: step.shown.trim(), field: open.field }
			: { reason: "words", expected: step.shown.trim(), found: line.text.slice( at ).trim() };
	}
	const ended = steps.at( -1 )?.kind === "text" || at === line.text.length;
	return ended ? null : { reason: "rest", found: line.text.slice( at ).trim() };
}

function _firstEnd( steps: Step[], line: Line, index: number, at: number ) {
	const [ first ] = _candidates( steps, line, index, at );
	return first?.end ?? null;
}

function _laterEnd( steps: Step[], line: Line, index: number, from: number ) {
	for ( let at = from; at <= line.text.length; at++ ) {
		const end = _firstEnd( steps, line, index, at );
		if ( end !== null ) {
			return end;
		}
	}
	return null;
}
