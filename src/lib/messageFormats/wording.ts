import { discoveredFieldId, discoveredPath, MAX_FIELD_ID_LENGTH } from "@/lib/datasets/fieldDiscovery";

// How a person writes a message format: plain text with fields in curly brackets, such as
// "You've received RM{amount} from {merchant}". Nothing here is ever used as a regular expression.

export type FieldKind    = "text" | "number";
export type CustomFields = Readonly<Record<string, { type: FieldKind }>>;
export type WordingPart  = { text: string } | { field: string };

export const BUILT_IN_FIELDS = [ "amount", "merchant", "text" ] as const;
export const MAX_WORDING     = 400;
export const MAX_FIELDS      = 8;
/** Where a record keeps the values of custom fields. Discovery turns each one into a column. */
export const FIELDS_KEY      = "messageFields";

const MIN_FIXED_CHARACTERS = 3;
const FIELD                = /\{([^{}]*)\}/g;

/** The name a field is stored under: "Parcel no" and "parcel_no" are the same field. */
export function fieldKey( name: string ) {
	return name
		.normalize( "NFKC" )
		.toLowerCase()
		.replace( /[^\p{L}\p{N}]+/gu, "_" )
		.replace( /^_+|_+$/g, "" );
}

export function isBuiltInField( key: string ) {
	return ( BUILT_IN_FIELDS as readonly string[] ).includes( key );
}

/** The dataset field a custom field's values appear under. */
export function customFieldId( key: string ) {
	return discoveredFieldId( [ FIELDS_KEY, key ] );
}

/** The key of the custom field a dataset field holds, or null when it holds something else. */
export function customFieldKey( id: string ) {
	const path = discoveredPath( id );
	return path?.length === 2 && path[ 0 ] === FIELDS_KEY ? path[ 1 ] : null;
}

/** Whether a field can have this key. Discovery limits its length, and other scripts take more room. */
export function isUsableFieldKey( key: string ) {
	return /\p{L}/u.test( key ) && key === fieldKey( key ) && customFieldId( key ).length <= MAX_FIELD_ID_LENGTH;
}

export function wordingParts( wording: string ): WordingPart[] {
	const parts: WordingPart[] = [];
	let from                   = 0;
	for ( const match of wording.matchAll( FIELD ) ) {
		if ( match.index > from ) {
			parts.push( { text: wording.slice( from, match.index ) } );
		}
		parts.push( { field: fieldKey( match[ 1 ] ) } );
		from = match.index + match[ 0 ].length;
	}
	if ( from < wording.length ) {
		parts.push( { text: wording.slice( from ) } );
	}
	return parts;
}

/** Each field a wording names, once, in the order it names them. */
export function wordingFields( wording: string ) {
	return [ ...new Set( wordingParts( wording ).flatMap( ( part ) => ( "field" in part ? [ part.field ] : [] ) ) ) ];
}

export type WordingProblem =
	| "empty"
	| "tooLong"
	| "severalLines"
	| "bracket"
	| "unnamedField"
	| "fieldName"
	| "noField"
	| "tooManyFields"
	| "repeatedField"
	| "touchingFields"
	| "fewWords";

function _fieldProblem( fields: string[] ): WordingProblem | null {
	if ( fields.includes( "" ) ) {
		return "unnamedField";
	}
	if ( !fields.every( isUsableFieldKey ) ) {
		return "fieldName";
	}
	if ( fields.length === 0 ) {
		return "noField";
	}
	if ( fields.length > MAX_FIELDS ) {
		return "tooManyFields";
	}
	const named = fields.filter( ( field ) => field !== "text" );
	return new Set( named ).size === named.length ? null : "repeatedField";
}

/** What keeps a wording from being used, or null. */
export function wordingProblem( wording: string ): WordingProblem | null {
	const trimmed = wording.trim();
	if ( !trimmed ) {
		return "empty";
	}
	if ( trimmed.length > MAX_WORDING ) {
		return "tooLong";
	}
	if ( /[\r\n]/.test( trimmed ) ) {
		return "severalLines";
	}
	if ( /[{}]/.test( trimmed.replace( FIELD, "" ) ) ) {
		return "bracket";
	}
	const parts   = wordingParts( trimmed );
	const problem = _fieldProblem( parts.flatMap( ( part ) => ( "field" in part ? [ part.field ] : [] ) ) );
	if ( problem ) {
		return problem;
	}
	if ( parts.some( ( part, index ) => index > 0 && "field" in part && "field" in parts[ index - 1 ] ) ) {
		return "touchingFields";
	}
	// With hardly any fixed words, a format would claim messages it was not written for.
	const fixed   = parts.map( ( part ) => ( "text" in part ? part.text : "" ) ).join( "" );
	return ( fixed.match( /[\p{L}\p{N}]/gu ) ?? [] ).length < MIN_FIXED_CHARACTERS ? "fewWords" : null;
}

export const CURRENCIES = [
	"MYR",
	"SGD",
	"USD",
	"EUR",
	"GBP",
	"IDR",
	"THB",
	"CNY",
	"HKD",
	"TWD",
	"JPY",
	"AUD",
];

// The longest first, so "US$" is not read as "$".
const SYMBOLS: readonly ( readonly [string, string] )[] = [
	...CURRENCIES.map( ( code ) => [ code, code ] as const ),
	[ "US$", "USD" ],
	[ "HK$", "HKD" ],
	[ "NT$", "TWD" ],
	[ "S$", "SGD" ],
	[ "A$", "AUD" ],
	[ "RM", "MYR" ],
	[ "RP", "IDR" ],
	[ "$", "USD" ],
	[ "€", "EUR" ],
	[ "£", "GBP" ],
	[ "฿", "THB" ],
];

function _startsWord( text: string, at: number ) {
	return at === 0 || !/\p{L}/u.test( text[ at - 1 ] ) || !/\p{L}/u.test( text[ at ] );
}

/** A known currency ending attached to a letter is ambiguous, even if "$" alone would match. */
export function hasGluedCurrencyEnding( text: string ) {
	const upper   = text.trimEnd().toUpperCase();
	const longest = SYMBOLS.find( ( [ symbol ] ) => upper.endsWith( symbol ) );
	return !!longest && !_startsWord( upper, upper.length - longest[ 0 ].length );
}

/** The symbol or code at the end of `text`, and the currency it stands for. */
export function symbolAtEnd( text: string ) {
	const upper = text.trimEnd().toUpperCase();
	const found = SYMBOLS.find(
		( [ symbol ] ) => upper.endsWith( symbol ) && _startsWord( upper, upper.length - symbol.length )
	);
	return found ? { symbol: found[ 0 ], currency: found[ 1 ] } : null;
}

/** The symbol or code `text` starts with, or "". */
export function symbolAtStart( text: string ) {
	const upper = text.slice( 0, 3 ).toUpperCase();
	return SYMBOLS.find( ( [ symbol ] ) => upper.startsWith( symbol ) )?.[ 0 ] ?? "";
}

/** The symbol or code typed right before {amount}, such as RM for "RM{amount}", and its currency. */
export function typedSymbol( wording: string ) {
	const parts  = wordingParts( wording );
	const index  = parts.findIndex( ( part ) => "field" in part && part.field === "amount" );
	const before = index > 0 ? parts[ index - 1 ] : null;
	return before && "text" in before && !hasGluedCurrencyEnding( before.text )
		? symbolAtEnd( before.text )
		: null;
}

export function typedCurrency( wording: string ) {
	return typedSymbol( wording )?.currency ?? null;
}
