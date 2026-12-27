import {
	CURRENCIES,
	hasGluedCurrencyEnding,
	symbolAtStart,
	typedSymbol,
	wordingParts,
	wordingProblem,
	type CustomFields,
	type WordingProblem,
} from "./wording";
import * as previous from "./previous";
import type { Matched } from "./previous";
export { MAX_LINE, plainLine, type Matched } from "./previous";
export type Mismatch        = previous.Mismatch | { reason: "boundary" };
type Problem                = WordingProblem | "amountLeft" | "amountRight" | "amountCurrency";
type Part                   = { words: string } | { field: string; numeric: boolean };
type Plan                   = {
	shown: string;
	prefix: string;
	left: string;
	selector: string;
	guard: boolean;
	printed: boolean;
	currency: string;
	before: Part[];
	after: Part[];
	right: string;
	terminal: boolean;
};
export type CompiledWording =
	{ problem: Problem } | { problem: null; plain: previous.CompiledWording } | { problem: null; plan: Plan };

const LABEL     = /^ [\p{L}]+(?: [\p{L}]+)* $/u;
const SEPARATOR = /^(?: ?[|:] ?| - )$/;
const MONEY     = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;
const NUMBER    = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;

function _literal( part?: Part ) {
	return part && "words" in part ? part.words : "";
}
function _label( value: string ) {
	return (
		LABEL.test( value ) &&
		value
			.trim()
			.split( " " )
			.every( ( word ) => symbolAtStart( word ).length !== word.length )
	);
}
function _rightAllowed( right: string, terminal: boolean ) {
	if ( terminal && ( !right || right === "." ) ) {
		return true;
	}
	if ( SEPARATOR.test( right ) || _label( right.replace( /^[.,!?]/, "" ) ) ) {
		return true;
	}
	// A numeric-leading suffix is only unambiguous when it is a complete percentage label.
	if ( /^\s*[.,!?]?\s*\d/u.test( right ) ) {
		return terminal && /^ \d+(?:\.\d+)?% [\p{L}]+(?: [\p{L}]+)*$/u.test( right );
	}
	return terminal && /^[.,!?]? [^()+\-\u2212]*\p{L}/u.test( right );
}
function _leftAllowed( base: string, printed: boolean, anchored: boolean ) {
	if ( !anchored ) {
		return ( printed && base === " " ) || /^, ?$/.test( base ) || SEPARATOR.test( base ) || _label( base );
	}
	if ( !base || SEPARATOR.test( base ) || base.endsWith( " - " ) ) {
		return true;
	}
	if ( /[+\-\u2212(\d.,] *$/.test( base ) ) {
		return false;
	}
	return printed || /[ |:]$/.test( base );
}

export function compileWording(
	wording: string,
	fields: CustomFields,
	currency: string | null = null
): CompiledWording {
	const problem    = wordingProblem( wording );
	if ( problem ) {
		return { problem };
	}
	const normalized = previous.normalizedLine( wording );
	const parts      = wordingParts( normalized ).map( ( part ): Part =>
		"text" in part
			? { words: previous.folded( part.text ) }
			: {
					field: part.field,
					numeric: Object.hasOwn( fields, part.field ) && fields[ part.field ].type === "number",
				}
	);
	const index      = parts.findIndex( ( part ) => "field" in part && part.field === "amount" );
	if ( index < 0 ) {
		return { problem: null, plain: previous.compileWording( wording, fields ) };
	}
	const raw        = _literal( parts[ index - 1 ] );
	if ( hasGluedCurrencyEnding( raw ) ) {
		return { problem: "amountLeft" };
	}
	const marker     = typedSymbol( normalized );
	const code       = marker?.currency ?? currency;
	if ( !code || !CURRENCIES.includes( code ) || ( marker && currency !== null ) ) {
		return { problem: "amountCurrency" };
	}
	const left       = marker ? raw.trimEnd() : raw;
	const base       = marker ? left.slice( 0, -marker.symbol.length ) : left;
	const anchored   = index < 2;
	const prefix     = anchored ? "" : _literal( parts[ 0 ] );
	const before     = parts.slice( prefix ? 1 : 0, Math.max( 0, index - 1 ) );
	const comma      = /^, ?$/.test( base );
	const guard      = !anchored && ( base === " " || ( comma && !marker ) );
	if (
		!_leftAllowed( base, !!marker, anchored ) ||
		( !marker &&
			CURRENCIES.concat( "RM", "RP" ).some( ( code ) => base.trimEnd().toUpperCase().endsWith( code ) ) ) ||
		( guard && before.some( ( part ) => /\p{L}$/u.test( _literal( part ) ) ) )
	) {
		return { problem: "amountLeft" };
	}
	const after      = parts.slice( index + 2 );
	const last       = after.at( -1 );
	if ( last && "words" in last ) {
		last.words = last.words.replace( /\s*\.$/, "" );
		if ( !last.words ) {
			after.pop();
		}
	}
	const terminal   = after.length === 0;
	const suffix     = _literal( parts[ index + 1 ] );
	const right      = terminal && suffix.length > 1 ? suffix.replace( /\s*\.$/, "" ) : suffix;
	if ( !_rightAllowed( right, terminal ) ) {
		return { problem: "amountRight" };
	}
	const selector   = comma ? ( marker ? left : "," ) : guard ? left : base;
	return {
		problem: null,
		plan: {
			shown: normalized.slice( 0, normalized.indexOf( "{" ) ).trim(),
			prefix,
			left,
			selector,
			guard,
			printed: !!marker,
			currency: code,
			before,
			after,
			right,
			terminal,
		},
	};
}

// Only structural occurrences count. An empty field or bad number cannot disqualify a competing edge.
function _unique( line: string, words: string, from: number ) {
	const at = line.indexOf( words, from );
	return at < 0 || line.indexOf( words, at + 1 ) >= 0 ? -1 : at;
}
function _reserved( text: string ) {
	for ( let at = 0; at < text.length; at++ ) {
		if ( at && /\p{L}/u.test( text[ at - 1 ] ) ) {
			continue;
		}
		const token = symbolAtStart( text.slice( at, at + 3 ) );
		if ( token && !/\p{L}/u.test( text[ at + token.length ] ?? "" ) ) {
			return true;
		}
	}
	return false;
}
function _amount( text: string ) {
	const match = MONEY.exec( text );
	if ( !match ) {
		return null;
	}
	const whole = match[ 1 ].replaceAll( ",", "" ).replace( /^0+(?=\d)/, "" );
	const cents = ( match[ 2 ] ?? "" ).padEnd( 2, "0" );
	if ( !Number.isSafeInteger( Number( whole ) ) || ( whole === "0" && cents === "00" ) ) {
		return null;
	}
	return whole + "." + cents;
}

type Values = Record<string, string | number>;
// At most two distinct assignments per state. Ignored text contributes no keys.
function _assign( parts: Part[], text: string, line: string ) {
	const cache = new Map<number, Values[]>();
	function visit( index: number, at: number ): Values[] {
		if ( index === parts.length ) {
			return at === text.length ? [ {} ] : [];
		}
		const key               = index * ( text.length + 1 ) + at;
		const prior             = cache.get( key );
		if ( prior ) {
			return prior;
		}
		const part              = parts[ index ];
		const results: Values[] = [];

		if ( "words" in part ) {
			return line.startsWith( part.words, at ) ? visit( index + 1, at + part.words.length ) : [];
		}
		cache.set( key, results );
		const next = _literal( parts[ index + 1 ] );
		for (
			let end = next ? line.indexOf( next, at + 1 ) : text.length;
			end > at;
			end = next ? line.indexOf( next, end + 1 ) : -1
		) {
			const rest  = visit( index + 1, end );
			if ( !rest.length ) {
				continue;
			}
			const raw   = text.slice( at, end );
			const value = part.numeric
				? Number( raw.replaceAll( ",", "" ) )
				: raw.trim().replace( /\.$/, "" ).trim();
			if (
				!raw.trim() ||
				( part.numeric && ( !NUMBER.test( raw ) || !Number.isFinite( value ) ) ) ||
				( !part.numeric && part.field !== "text" && value === "" )
			) {
				continue;
			}
			for ( const tail of rest ) {
				const result = part.field === "text" ? tail : { [ part.field ]: value, ...tail };
				if ( !results.length || JSON.stringify( result ) !== JSON.stringify( results[ 0 ] ) ) {
					results.push( result );
				}
				if ( results.length === 2 ) {
					return results;
				}
			}
		}
		return results;
	}
	const results = visit( 0, 0 );
	return results.length === 1 ? results[ 0 ] : null;
}

function _read( plan: Plan, message: string ): Matched | Mismatch {
	const { prefix, left, selector, guard, printed, currency, before, after, right, terminal } = plan;
	const boundary                                                                             = { reason: "boundary" } as const;
	const raw                                                                                  = previous.normalizedLine( message );
	if ( !raw || raw.length > previous.MAX_LINE ) {
		return boundary;
	}
	const text                                                                                 = terminal && ( !right || right === "." ) ? raw : previous.plainLine( raw );
	const line                                                                                 = previous.folded( text );
	if ( !line.startsWith( prefix ) ) {
		return boundary;
	}
	const edge                                                                                 = before.length
		? _unique(
				line,
				selector,
				Math.max( 0, prefix.length - ( prefix.endsWith( " " ) && selector.startsWith( " " ) ? 1 : 0 ) )
			)
		: 0;
	if ( edge < prefix.length ) {
		return boundary;
	}
	if ( !line.startsWith( left, edge ) ) {
		return {
			reason: "words",
			expected: before.length ? left.trim() : plan.shown,
			found: text.slice( edge ),
		};
	}
	const head                                                                                 = text.slice( prefix.length, edge );
	if ( guard && ( _reserved( head ) || /[+\-\u2212(] *$/.test( head ) ) ) {
		return boundary;
	}
	let start                                                                                  = edge + left.length;
	if ( printed && line[ start ] === " " ) {
		start++;
	}
	const end                                                                                  = terminal ? line.length - right.length : _unique( line, right, start );
	if ( end < start || !line.startsWith( right, end ) ) {
		return boundary;
	}
	const found                                                                                = text.slice( start, end );
	const amount                                                                               = _amount( found );
	if ( !amount ) {
		return { reason: "number", field: "amount", found };
	}
	const offset                                                                               = end + right.length;
	const first                                                                                = _assign( before, head, line.slice( prefix.length, edge ) );
	const last                                                                                 = _assign( after, text.slice( offset ), line.slice( offset ) );
	if ( !first || !last ) {
		return boundary;
	}
	const { merchant, ...values }                                                              = { ...first, ...last };
	return { amount, currency, merchant: typeof merchant === "string" ? merchant : null, values };
}
export function matchLine( compiled: CompiledWording, message: string ): Matched | null {
	if ( compiled.problem ) {
		return null;
	}
	if ( "plain" in compiled ) {
		return previous.matchLine( compiled.plain, message );
	}
	const read = _read( compiled.plan, message );
	return "reason" in read ? null : read;
}
export function explainMismatch( compiled: CompiledWording, message: string ): Mismatch | null {
	if ( compiled.problem ) {
		return { reason: "boundary" };
	}
	if ( "plain" in compiled ) {
		return previous.explainMismatch( compiled.plain, message );
	}
	const read = _read( compiled.plan, message );
	return "reason" in read ? read : null;
}
