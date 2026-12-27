// V6 compatibility for non-money formats and read-only migration comparisons.
import { symbolAtEnd, symbolAtStart, wordingParts, type CustomFields, type WordingPart } from "./wording";

// Reads the values out of one line of a message. The search walks the line itself and remembers where
// it already failed. A regular expression made from typed text could take minutes on a long line.

/** The same limit the rules in code have. */
export const MAX_LINE = 500;

export type Matched = {
	/** With two decimals and no thousands separators, such as "1234.50". */
	amount: string | null;
	currency: string | null;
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
export function normalizedLine( line: string ) {
	return line
		.normalize( "NFC" )
		.replace( /[‘’`´]/g, "'" )
		.replace( /[\s\u00a0\u200b]+/g, " " )
		.trim();
}
export function plainLine( line: string ) {
	return normalizedLine( line ).replace( /\s*\.$/, "" );
}

// Lower case one character at a time, so a position in the result is the same position in the line.
export function folded( text: string ) {
	return Array.from( { length: text.length }, ( _, index ) => {
		const lower = text[ index ].toLowerCase();
		return lower.length === 1 ? lower : text[ index ];
	} ).join( "" );
}

function _step( part: WordingPart, next: WordingPart | undefined, fields: CustomFields ): Step {
	if ( "text" in part ) {
		const beforeAmount = !!next && "field" in next && next.field === "amount";
		// "RM {amount}" also reads "RM5", so the space before an amount is left to the amount.
		const shown        = beforeAmount && symbolAtEnd( part.text ) ? part.text.trimEnd() : part.text;
		return { kind: "words", words: folded( shown ), shown };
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

/** A number as the message writes it, also one that no field can read. */
type Written = {
	start: number;
	end: number;
	/** Where its currency starts, or the number itself without one. */
	from: number;
	money: { start: number; valid: boolean } | null;
};

type Line = { text: string; folded: string; numbers: Written[] };

const PLAIN        = /\d+(?:[.,]\d+)*/y;
// "1 234.56" is one number to whoever wrote it. "012 345 6789" is not: a longer group follows.
const SPACED       = /[1-9]\d{0,2}(?: \d{3})+(?!\d| \d{3})(?:[.,]\d+)*/y;
// With a currency, padded or mixed groups are money-shaped too. Do not read just their prefix.
const MONEY_SPACED = /\d+(?:[.,]\d+)*(?: \d{3})+(?!\d| \d{3})(?:[.,]\d+)*/y;
const WORD_DIGITS  = /\d+(?:\.\d+)*/y;

/** Where the currency before a number starts. Signs and spaces may stand between the two. */
function _currencyStart( text: string, start: number, boundary = 0 ) {
	let end      = start;
	while ( end > 0 && /[^\p{L}\p{N}\p{Sc}]/u.test( text[ end - 1 ] ) ) {
		end--;
	}
	const symbol = symbolAtEnd( text.slice( Math.max( boundary, end - 4 ), end ) )?.symbol;
	return symbol ? end - symbol.length : start;
}

/** Scan independently of the wording, before any field can consume part of a price. */
function _numbers( text: string ) {
	const numbers: Written[] = [];
	for ( let at = 0; at < text.length; at++ ) {
		if ( !/\d/.test( text[ at ] ) ) {
			continue;
		}
		const from   = _currencyStart( text, at );
		// The 1 of "Block A1 234.56", "10:31 234.56" or "Outlet #1 234.56" belongs to the word before it.
		const inWord = from === at && /(?:[\p{L}\p{N}][-/:.]?|#)$/u.test( text.slice( Math.max( 0, at - 2 ), at ) );
		const match  = inWord
			? _matchAt( WORD_DIGITS, text, at )
			: _matchAt( from < at ? MONEY_SPACED : SPACED, text, at ) || _matchAt( PLAIN, text, at );
		const end    = at + ( match?.[ 0 ].length ?? 1 );
		const money  = from < at ? _moneySpan( text, from, at, end ) : null;
		numbers.push( { start: at, end, from, money } );
		at           = end - 1;
	}
	return numbers;
}

function _matchAt( pattern: RegExp, text: string, at: number ) {
	pattern.lastIndex = at;
	return pattern.exec( text );
}

// Signs and an accounting parenthesis can precede the currency in an invalid amount.
const MONEY_PREFIX = /^(?:\( ?)?(?:[+\u2212-] ?)?/u;
const MONEY_SUFFIX = /^ ?[+\u2212-](?![\p{L}\p{N}])/u;

/** The currency an amount field reads at `at`, and where its digits should follow. */
function _amountStart( line: Line, at: number, typed: ReturnType<typeof symbolAtEnd> ) {
	const start    = line.text[ at ] === " " ? at + 1 : at;
	const prefix   = typed ? "" : ( MONEY_PREFIX.exec( line.text.slice( start ) )?.[ 0 ] ?? "" );
	const symbol   = typed ? "" : symbolAtStart( line.text.slice( start + prefix.length ) );
	const currency = typed?.currency ?? symbolAtEnd( symbol )?.currency ?? null;
	if ( currency === null ) {
		return { from: at, currency, marked: false };
	}
	const from     = start + prefix.length + symbol.length;
	return { from: line.text[ from ] === " " ? from + 1 : from, currency, marked: prefix !== "" };
}

/** Where the text field right before a number field ends, or 0 when another part comes before it. */
function _textEnd( steps: Step[], index: number, at: number ) {
	const before = steps[ index - 1 ];
	if ( before?.kind === "words" && steps[ index - 2 ]?.kind === "text" ) {
		return at - before.words.length;
	}
	return before?.kind === "text" ? at : 0;
}

/** Whether the wording itself says what the rest of a spaced number is: fixed words, or another number. */
function _restIsWorded( steps: Step[], line: Line, index: number, at: number, end: number ) {
	const next = steps[ index + 1 ];
	if ( at >= end ) {
		return true;
	}
	if ( next?.kind !== "words" || !line.folded.startsWith( next.words, at ) ) {
		return false;
	}
	const kind = steps[ index + 2 ]?.kind;
	return at + next.words.length >= end || kind === "amount" || kind === "number";
}

/** Classify the entire written price once, even if no candidate ever starts there. */
function _moneySpan( text: string, from: number, start: number, end: number ) {
	const mark   = /[+(\u2212-] ?$/u.exec( text.slice( Math.max( 0, from - 2 ), from ) );
	const symbol = symbolAtStart( text.slice( from ) );
	const gap    = text.slice( from + symbol.length, start );
	const match  = _matchAt( AMOUNT, text, start );
	const valid  =
		!mark &&
		!gap.trim() &&
		!MONEY_SUFFIX.test( text.slice( end ) ) &&
		!!match &&
		start + match[ 0 ].length === end &&
		_amountValue( match ) !== null;
	return { start: from - ( mark?.[ 0 ].length ?? 0 ), valid };
}

function _unassignedSuffix( next: Step | undefined, line: Line, end: number ) {
	const suffix = MONEY_SUFFIX.exec( line.text.slice( end ) )?.[ 0 ];
	return (
		!!suffix &&
		!( next?.kind === "words" && next.words.startsWith( suffix ) && line.folded.startsWith( next.words, end ) )
	);
}

/** The number a number field would start with at `at`, or null when the line has none there. */
function _numberField( steps: Step[], line: Line, index: number, at: number ) {
	const isAmount                   = steps[ index ].kind === "amount";
	const before                     = steps[ index - 1 ];
	const typed                      = before?.kind === "words" ? symbolAtEnd( before.words ) : null;
	const { from, currency, marked } = isAmount
		? _amountStart( line, at, typed )
		: { from: at, currency: null, marked: false };
	const number                     = line.numbers.find( ( { end } ) => end > from );
	const lead                       = currency === null ? /^[+-]?$/ : /^[^\p{L}\p{N}]*$/u;
	const prefix                     = number ? line.text.slice( from, number.start ) : "";
	if ( !number || !lead.test( prefix ) ) {
		return null;
	}
	const pattern                    = isAmount ? AMOUNT : NUMBER;
	const match                      = _matchAt( pattern, line.text, from );
	const end                        = from + ( match?.[ 0 ].length ?? 0 );
	const hasCurrency                = isAmount && ( currency !== null || number.from < number.start );
	// The field before took its first digits, or its currency.
	const isSplit                    =
		_textEnd( steps, index, at ) > ( isAmount ? number.from : number.start ) ||
		( hasCurrency && from > number.start );
	const markedMoney                =
		hasCurrency &&
		( marked || prefix.trim() !== "" || _unassignedSuffix( steps[ index + 1 ], line, number.end ) );
	const isRead                     =
		match !== null && !isSplit && !markedMoney && _restIsWorded( steps, line, index, end, number.end );
	const isUnclear                  =
		!isRead && ( hasCurrency || _isMalformed( pattern, line.text.slice( number.start, number.end ) ) );
	return { match: isRead ? match : null, end, currency, isSplit, hasCurrency, isUnclear };
}

/** Two full stops make a date or a version, such as 24.12.2026, which a name may well hold. */
function _isMalformed( pattern: RegExp, number: string ) {
	return _matchAt( pattern, number, 0 )?.[ 0 ].length !== number.length && !/\.\d+\./.test( number );
}

type Candidate = { end: number; value: string | null; currency?: string | null };
type Found     = Map<number, { value: string; currency?: string | null }>;
type Search    = {
	steps: Step[];
	line: Line;
	found: Found;
	failed: Set<number>;
	/**
	 * Where a field met a number with a currency, or one it can't read. It takes no later number, because
	 * that would be a wrong one, such as a balance.
	 */
	claimed: Map<number, number>;
};

/** Fills `found` with the text of each field when the steps from `index` fit the line from `at`. */
function _fits( search: Search, index: number, at: number ): boolean {
	const { steps, line, found, failed, claimed } = search;
	if ( index === steps.length ) {
		return at === line.text.length;
	}
	const state                                   = index * ( MAX_LINE + 1 ) + at;
	if ( failed.has( state ) || at > ( claimed.get( index ) ?? MAX_LINE ) ) {
		return false;
	}
	_claimTextStart( search, index, at );
	for ( const { end, value, currency } of _candidates( steps, line, index, at ) ) {
		if ( _fits( search, index + 1, end ) ) {
			if ( value !== null ) {
				found.set( index, { value, currency } );
			}
			return true;
		}
	}
	if ( _isNumeric( steps[ index ] ) ) {
		_claim( search, index, at );
	}
	failed.add( state );
	return false;
}

function _isNumeric( { kind }: Step ) {
	return kind === "amount" || kind === "number";
}

/** A generic run of text slots ends before the first explicit price. This bound
 * applies before backtracking, even when the first slot starts on the price. */
function _textLimit( steps: Step[], line: Line, index: number, at: number ) {
	let field   = index;
	while ( steps[ field ]?.kind === "text" ) {
		const separator = steps[ field + 1 ];
		if ( separator?.kind !== "words" || separator.words !== " " ) {
			return { end: line.text.length, foreign: false };
		}
		field          += 2;
	}
	if ( steps[ field ]?.kind !== "amount" ) {
		return { end: line.text.length, foreign: false };
	}
	// A literal can end inside a word. At the slot edge, viaUSD1 owns USD1, while FARM7 inside a name stays text.
	const first = line.numbers.find( ( n ) => n.start > at );
	if ( first && !first.money && _currencyStart( line.text, first.start, at ) === at ) {
		return { end: at, foreign: false };
	}
	const price = line.numbers.find( ( n ) => n.money && n.from >= at );
	if ( !price?.money ) {
		return { end: line.text.length, foreign: false };
	}
	// A separate text slot may name a complete foreign price directly before another explicit price.
	if (
		price.money.valid &&
		price.from === at &&
		field === index + 2 &&
		steps[ index - 2 ]?.kind === "text" &&
		line.numbers.some( ( n ) => n.money && n.from === price.end + 1 )
	) {
		return { end: price.end, foreign: true };
	}
	return { end: price.money.start, foreign: false };
}

/** Keep the existing ambiguity rule for bare numbers at the start of text. */
function _claimTextStart( search: Search, index: number, at: number ) {
	const { steps, line } = search;
	const next            = steps[ index + 1 ];
	const field           = steps[ index + 2 ];
	if (
		steps[ index ].kind === "text" &&
		next?.kind === "words" &&
		field &&
		_isNumeric( field ) &&
		( " " + line.folded.slice( 0, at ) ).endsWith( next.words )
	) {
		_claim( search, index + 2, at, true );
	}
}

function _claim( { steps, line, claimed }: Search, index: number, at: number, textStart = false ) {
	const field = _numberField( steps, line, index, at );
	if (
		field &&
		!( textStart && field.hasCurrency ) &&
		( field.isUnclear || ( !textStart && field.hasCurrency && !field.isSplit ) )
	) {
		claimed.set( index, Math.min( at, claimed.get( index ) ?? at ) );
	}
}

function* _candidates( steps: Step[], line: Line, index: number, at: number ): Generator<Candidate> {
	const step  = steps[ index ];
	if ( step.kind === "words" ) {
		if ( line.folded.startsWith( step.words, at ) ) {
			yield { end: at + step.words.length, value: null };
		}
		return;
	}
	if ( step.kind === "text" ) {
		const limit = _textLimit( steps, line, index, at );
		yield* _texts( line, at, index === steps.length - 1 || limit.foreign, limit.end );
		return;
	}
	const read  = _numberField( steps, line, index, at );
	const value = read?.match && ( step.kind === "amount" ? _amountValue( read.match ) : read.match[ 0 ] );
	if ( step.kind === "number" && value && !Number.isFinite( Number( value.replaceAll( ",", "" ) ) ) ) {
		return;
	}
	if ( read && value ) {
		yield { end: read.end, value, currency: read.currency };
	}
}

/** With two decimals, or null for zero and for more digits than a number can hold. */
function _amountValue( match: RegExpExecArray ) {
	const whole = Number( match[ 1 ].replaceAll( ",", "" ) );
	const value = `${ whole }.${ ( match[ 2 ] ?? "" ).padEnd( 2, "0" ) }`;
	return Number.isSafeInteger( whole ) && Number( value ) !== 0 ? value : null;
}

// The shortest text first, so "{merchant} on" stops at the first " on" that lets the rest fit.
function* _texts( line: Line, at: number, exact: boolean, limit: number ) {
	for ( let end = exact ? limit : at + 1; end <= limit; end++ ) {
		const value = line.text.slice( at, end );
		if ( value.trim() ) {
			yield { end, value };
		}
	}
}

function _read( steps: Step[], found: Found ): Matched {
	const matched: Matched = { amount: null, currency: null, merchant: null, values: {} };
	for ( const [ index, { value, currency } ] of found ) {
		const step  = steps[ index ];
		if ( step.kind === "words" || step.field === "text" ) {
			continue;
		}
		const clean = value.trim().replace( /\.$/, "" ).trim();
		if ( step.kind === "amount" ) {
			matched.amount   = value;
			matched.currency = currency ?? null;
		} else if ( step.field === "merchant" ) {
			matched.merchant = clean;
		} else {
			matched.values[ step.field ] = step.kind === "number" ? Number( value.replaceAll( ",", "" ) ) : clean;
		}
	}
	return matched;
}

function _line( text: string ): Line {
	return { text, folded: folded( text ), numbers: _numbers( text ) };
}

/** The values in `line`, or null when it does not fit from its first to its last word. */
export function matchLine( { steps }: CompiledWording, line: string ): Matched | null {
	const text         = plainLine( line );
	if ( !text || text.length > MAX_LINE || steps.length === 0 ) {
		return null;
	}
	const found: Found = new Map();
	const search       = { steps, line: _line( text ), found, failed: new Set<number>(), claimed: new Map() };
	return _fits( search, 0, 0 ) ? _read( steps, found ) : null;
}

/** The furthest place each part can start, following the shortest reading of the parts before it. */
export function explainMismatch( { steps }: CompiledWording, message: string ): Mismatch | null {
	const line  = _line( plainLine( message ) );
	let at      = 0;
	for ( const [ index, step ] of steps.entries() ) {
		if ( step.kind === "text" ) {
			const limit = _textLimit( steps, line, index, at );
			if ( limit.end === at && line.numbers.some( ( n ) => n.money?.start === at && !n.money.valid ) ) {
				return { reason: "number", field: "amount", found: line.text.slice( at ) };
			}
			continue;
		}
		const open = index > 0 && steps[ index - 1 ].kind === "text" ? steps[ index - 1 ] : null;
		const end  = open ? _laterEnd( steps, line, index, at + 1 ) : _firstEnd( steps, line, index, at );
		if ( end !== null ) {
			at = end;
			continue;
		}
		if ( step.kind !== "words" ) {
			// The number is there, but the field before it took its currency or its first digits.
			if ( _numberField( steps, line, index, at )?.isSplit ) {
				return null;
			}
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
