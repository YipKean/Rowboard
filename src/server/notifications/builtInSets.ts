import "server-only";
import type { BuiltInSet } from "@/lib/messageFormats/builtInSets";
import { activePacks } from "./classify";
import type { Rule, RulePack } from "./rules/contract";

const ANY_AMOUNT = String.raw`\s?\d[\d,]*(?:\.\d+)?`;

function _escaped( text: string ) {
	return text.replace( /[\\^$.*+?()[\]{}|]/g, "\\$&" );
}

/** A rule shown the way a person would type it: its first example, with fields where the values are. */
function _wording( { examples: [ example ], direction }: Rule, symbol: string ) {
	const { message, amount, merchant, fields = {} } = example;
	let wording                                      = message;
	if ( direction !== "none" && amount ) {
		wording = wording.replace( new RegExp( _escaped( symbol ) + ANY_AMOUNT, "i" ), symbol + "{amount}" );
	}
	const values                                     = [ ...( merchant ? [ [ "merchant", merchant ] as const ] : [] ), ...Object.entries( fields ) ];
	for ( const [ name, value ] of values ) {
		wording = wording.replace( String( value ), `{${ name }}` );
	}
	return wording;
}

/** The sets NOTIFICATION_RULES turns on, for the screen that lists them. */
export function builtInSets( packs: Record<string, RulePack> = activePacks() ): BuiltInSet[] {
	return Object.entries( packs ).map( ( [ id, pack ] ) => ( {
		id,
		name: pack.name,
		formats: pack.rules.map( ( rule ) => ( {
			id: rule.id,
			wording: _wording( rule, pack.symbol ),
			direction: rule.direction,
		} ) ),
	} ) );
}
