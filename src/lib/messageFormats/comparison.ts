import { activateFormats, readMessage, messageLines, type FormatResult } from "./apply";
import { allFormats, type FormatDocument } from "./document";
import type { RecentMessage } from "./recentMessages";
import * as release from "./releaseMatch";
import { typedCurrency, wordingProblem } from "./releaseWording";

type Winner =
	| { kind: "format"; id: string; wording: string; result: FormatResult }
	| { kind: "built-in"; id: string }
	| null;

function signature( winner: Winner ) {
	if ( winner?.kind !== "format" ) {
		return JSON.stringify( winner );
	}
	return JSON.stringify( {
		...winner,
		result: {
			...winner.result,
			values: Object.entries( winner.result.values ).sort( ( [ a ], [ b ] ) => a.localeCompare( b ) ),
		},
	} );
}

export function compareRecentFormats( document: FormatDocument, messages: readonly RecentMessage[] ) {
	const active  = activateFormats( document );
	const old     = allFormats( document )
		.filter( ( format ) => wordingProblem( format.wording ) === null )
		.map( ( format ) => ( { format, compiled: release.compileWording( format.wording, document.fields ) } ) );
	const skipped = allFormats( document ).filter(
		( format ) => !active.formats.some( ( entry ) => entry.format.id === format.id )
	);
	const rows    = messages.map( ( message ) => {
		const lines            = messageLines( message );
		const fallback: Winner =
			message.rule && !active.setsOff.has( message.rule.split( "." )[ 0 ] )
				? { kind: "built-in", id: message.rule }
				: null;
		function prior(): Winner {
			for ( const { format, compiled } of old ) {
				if ( format.from.packageName !== null && format.from.packageName !== message.packageName ) {
					continue;
				}
				for ( const line of lines ) {
					const match = release.matchLine( compiled, line );
					if ( match ) {
						return {
							kind: "format",
							id: format.id,
							wording: format.wording,
							result: {
								amount: match.amount,
								currency:
									match.amount === null
										? null
										: ( typedCurrency( format.wording ) ?? format.currency ),
								direction: match.amount === null ? null : ( format.direction ?? "debit" ),
								merchant: match.merchant ?? format.merchant,
								values: match.values,
							},
						};
					}
				}
			}
			return fallback;
		}
		const before           = prior();
		const hit              = readMessage( active, message, message.packageName );
		const after: Winner    = hit
			? { kind: "format", id: hit.format.id, wording: hit.format.wording, result: hit.result }
			: fallback;
		return { message, before, after, changed: signature( before ) !== signature( after ) };
	} );
	return { skipped, rows };
}
