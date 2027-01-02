import { compileWording, matchLine } from "@/lib/messageFormats/match";
import { folded, normalizedLine } from "@/lib/messageFormats/previous";
import { isBuiltInField, wordingFields, wordingParts } from "@/lib/messageFormats/wording";

export type Problem = NonNullable<ReturnType<typeof compileWording>["problem"]>;
export type Piece   = { text: string; field: boolean };
export type Reading =
	| { result: "problem"; problem: Problem }
	| { result: "noFit" }
	| {
			result: "read";
			/** The message cut where the format's fields are, or whole when they can't be placed. */
			pieces: Piece[];
			fields: { name: string; value: string }[];
			/** What the chart needs, when the format names both. */
			payment: { merchant: string; amount: number } | null;
	  };

/** The message cut into the fixed words and the fields, in the order the format has them. */
function _pieces( format: string, message: string ): Piece[] {
	const line            = normalizedLine( message );
	const found           = folded( line );
	const parts           = wordingParts( normalizedLine( format ) );
	const pieces: Piece[] = [];
	let at                = 0;
	for ( const [ index, part ] of parts.entries() ) {
		const next  = parts[ index + 1 ];
		const until = next && "text" in next ? found.indexOf( folded( next.text ), at + 1 ) : line.length;
		const end   = "text" in part ? at + part.text.length : until;
		if ( end <= at || ( "text" in part && found.slice( at, end ) !== folded( part.text ) ) ) {
			return [ { text: line, field: false } ];
		}
		pieces.push( { text: line.slice( at, end ), field: "field" in part } );
		at          = end;
	}
	return at === line.length ? pieces : [ { text: line, field: false } ];
}

/** Reads a message with a visitor's format, by the same rules as the dashboard. */
export function readMessage( format: string, message: string ): Reading {
	const keys                                           = wordingFields( format );
	const custom                                         = Object.fromEntries(
		keys.filter( ( key ) => !isBuiltInField( key ) ).map( ( key ) => [ key, { type: "text" as const } ] )
	);
	const typed                                          = compileWording( format, custom );
	// An amount with no currency beside it: the page is in ringgit.
	const compiled                                       = typed.problem === "amountCurrency" ? compileWording( format, custom, "MYR" ) : typed;
	if ( compiled.problem ) {
		return { result: "problem", problem: compiled.problem };
	}
	const match                                          = matchLine( compiled, message );
	if ( !match ) {
		return { result: "noFit" };
	}
	const values: Record<string, string | number | null> = {
		...match.values,
		amount: match.amount,
		merchant: match.merchant,
	};
	const fields                                         = keys.flatMap( ( key ) =>
		values[ key ] === null || values[ key ] === undefined
			? []
			: [ { name: key.replaceAll( "_", " " ), value: String( values[ key ] ) } ]
	);
	const amount                                         = Number( match.amount );
	return {
		result: "read",
		pieces: _pieces( format, message ),
		fields,
		payment: match.merchant && amount > 0 ? { merchant: match.merchant.slice( 0, 40 ), amount } : null,
	};
}
