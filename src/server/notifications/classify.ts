import "server-only";
import { RULE_PACKS } from "./rules";
import type { Rule, RulePack } from "./rules/contract";

// Reads the amount, direction and merchant out of a message with the wording in rules/. It runs
// when notifications are read, not when they arrive, so a new rule or a changed setting also
// applies to the ones already stored. The matching follows NotificationForwarder's
// webhook/parser.js, and the packs its notification-rules.js. Compare them when either changes.

export type Wording = { title: string; text: string; bigText: string | null };

/** The fields the live table already knows from an external receiver. */
export type Processed = {
	state: "completed";
	/** "needs_review" has an amount that no rule recognised. */
	kind: "transaction" | "non_transaction" | "needs_review";
	amount: string | null;
	currency: string | null;
	direction: "debit" | "credit" | null;
	merchant: string | null;
};
type Classifier       = ( wording: Wording ) => Processed;
/** What a message holds, and which rule read it: "<pack>.<rule>", or null when none did. */
export type Reading   = {
	processed: Processed;
	rule: string | null;
	/** The rule's custom fields. */
	fields: Record<string, string | number>;
};
type Reader           = ( wording: Wording ) => Reading;
type CompiledRule     = Rule & {
	name: string;
	currency: string;
	expression: RegExp;
	/** Custom fields by the group that captures them, because a field name can hold any letters. */
	captures: Record<string, string>;
};

// Bank messages are short. The limit keeps a slow pattern from being fed a very long line.
const MAX_LINE = 500;

// A currency before a number, or a bare number with two decimals.
const MONEY = /(?:\b(?:RM|[A-Z]{3})|\p{Sc})\s?\d|\d\.\d{2}\b/u;

function _withoutMoney( kind: "non_transaction" | "needs_review", merchant: string | null = null ): Processed {
	return { state: "completed", kind, amount: null, currency: null, direction: null, merchant };
}

function _placeholders( symbol: string ): Record<string, string> {
	const literal = symbol.replace( /[\\^$.*+?()[\]{}|]/g, "\\$&" );
	return {
		amount: String.raw`${ literal }\s?(?<whole>\d{1,3}(?:,\d{3})+|\d+)(?:\.(?<cents>\d{1,2}))?`,
		merchant: "(?<merchant>.+?)",
		text: "(?:.+?)",
		"'": "['’]",
	};
}

const CUSTOM_FIELD = { text: ".+?", number: String.raw`[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?` };

/** The placeholders of a rule's custom fields, and which group captures which. */
function _customPlaceholders( fields: NonNullable<Rule["fields"]> ) {
	const names = Object.keys( fields );
	return {
		captures: Object.fromEntries( names.map( ( field, index ) => [ `field${ index }`, field ] ) ),
		placeholders: Object.fromEntries(
			names.map( ( field, index ) => [ field, `(?<field${ index }>${ CUSTOM_FIELD[ fields[ field ] ] })` ] )
		),
	};
}

function _compile( name: string, pack: RulePack ): CompiledRule[] {
	const placeholders = _placeholders( pack.symbol );
	const seen         = new Set<string>();
	return pack.rules.map( ( rule ) => {
		const fail   = ( problem: string ) => new Error( `Notification rule ${ name }.${ rule.id }: ${ problem }` );
		if ( seen.has( rule.id ) ) {
			throw fail( "the id is used twice" );
		}
		seen.add( rule.id );
		if ( !rule.pattern.startsWith( "^" ) ) {
			throw fail( "the pattern must start with ^" );
		}
		if ( rule.direction !== "none" && !rule.pattern.includes( "{amount}" ) ) {
			throw fail( "the pattern needs {amount}" );
		}
		const taken  = Object.keys( rule.fields ?? {} ).find( ( key ) => Object.hasOwn( placeholders, key ) );
		if ( taken ) {
			throw fail( `{${ taken }} is a placeholder already, so it cannot be a custom field` );
		}
		const custom = _customPlaceholders( rule.fields ?? {} );
		const known  = { ...placeholders, ...custom.placeholders };
		// A placeholder has a letter in it, so repeat counts such as \d{3} are left alone.
		const source = rule.pattern.replace(
			/\{([\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*|')\}/gu,
			( _match, key: string ) => {
				if ( !Object.hasOwn( known, key ) ) {
					throw fail( `{${ key }} is not a placeholder` );
				}
				return known[ key ];
			}
		);
		try {
			return {
				...rule,
				name: `${ name }.${ rule.id }`,
				currency: pack.currency,
				expression: new RegExp( source, "i" ),
				captures: custom.captures,
			};
		} catch ( error ) {
			throw fail( ( error as Error ).message );
		}
	} );
}

function _clean( value: string | undefined ) {
	return value?.replace( /\s+/g, " " ).trim().replace( /\.$/, "" ).trim();
}

function _customValues( rule: CompiledRule, groups: Record<string, string | undefined> ) {
	const values: Record<string, string | number> = {};
	for ( const [ group, field ] of Object.entries( rule.captures ) ) {
		const value = _clean( groups[ group ] );
		if ( value ) {
			values[ field ] = rule.fields![ field ] === "number" ? Number( value.replaceAll( ",", "" ) ) : value;
		}
	}
	return values;
}

function _transaction( rule: CompiledRule, groups: Record<string, string | undefined> ): Processed | null {
	const whole    = Number( groups.whole?.replaceAll( ",", "" ) );
	const amount   = `${ whole }.${ ( groups.cents ?? "" ).padEnd( 2, "0" ) }`;
	const merchant = _clean( groups.merchant );
	if ( !Number.isSafeInteger( whole ) || Number( amount ) === 0 || merchant === "" ) {
		return null;
	}
	return {
		state: "completed",
		kind: "transaction",
		amount,
		currency: rule.currency,
		direction: rule.direction === "credit" ? "credit" : "debit",
		merchant: merchant ?? rule.merchant ?? null,
	};
}

function _readLine( line: string, rules: CompiledRule[] ) {
	for ( const rule of rules ) {
		const match = rule.expression.exec( line );
		if ( match ) {
			const groups    = match.groups ?? {};
			const processed =
				rule.direction === "none"
					? _withoutMoney( "non_transaction", _clean( groups.merchant ) || rule.merchant || null )
					: _transaction( rule, groups );
			return processed && { processed, rule: rule.name, fields: _customValues( rule, groups ) };
		}
	}
	return null;
}

/** Throws when a pack has a mistake in it. `npm test` compiles every pack, so that is found first. */
export function createReader( packs: Record<string, RulePack> ): Reader {
	const rules = Object.entries( packs ).flatMap( ( [ name, pack ] ) => _compile( name, pack ) );
	return ( { title, text, bigText } ) => {
		// The expanded text first: the short one can cut a name off.
		const parts = [ bigText ?? "", text, title ];
		for ( const line of parts.flatMap( ( part ) => part.split( /\r?\n/ ) ) ) {
			const found = line.length <= MAX_LINE ? _readLine( line.trim(), rules ) : null;
			if ( found ) {
				return found;
			}
		}
		const kind  = MONEY.test( parts.join( "\n" ) ) ? "needs_review" : "non_transaction";
		return { processed: _withoutMoney( kind ), rule: null, fields: {} };
	};
}

/** As createReader, for what a message holds alone. */
export function createClassifier( packs: Record<string, RulePack> ): Classifier {
	const read = createReader( packs );
	return ( wording ) => read( wording ).processed;
}

function _packsFor( setting: string ) {
	if ( setting === "on" ) {
		return RULE_PACKS;
	}
	const names   = setting === "off" ? [] : setting.split( "," ).map( ( name ) => name.trim() );
	const unknown = names.filter( ( name ) => name && !Object.hasOwn( RULE_PACKS, name ) );
	if ( unknown.length ) {
		console.error(
			`NOTIFICATION_RULES has unknown names: ${ unknown.join( ", " ) }. Use on, off or any of ${ Object.keys( RULE_PACKS ).join( ", " ) }.`
		);
	}
	return Object.fromEntries( Object.entries( RULE_PACKS ).filter( ( [ name ] ) => names.includes( name ) ) );
}

function _readerFor( setting: string ) {
	const packs = _packsFor( setting );
	try {
		return Object.keys( packs ).length ? createReader( packs ) : null;
	} catch ( error ) {
		// A mistake in a rule costs the amounts, not the whole table.
		console.error( "Notification rules are off.", ( error as Error ).message );
		return null;
	}
}

let active: { setting: string; read: Reader | null } | null = null;

function _setting() {
	return process.env.NOTIFICATION_RULES?.trim().toLowerCase() || "on";
}

/** The packs NOTIFICATION_RULES turns on, or none when a mistake in one keeps them all from being used. */
export function activePacks() {
	return activeReader() ? _packsFor( _setting() ) : {};
}

/** The reader NOTIFICATION_RULES asks for, or null when no pack is on. */
export function activeReader() {
	const setting = _setting();
	if ( active?.setting !== setting ) {
		active = { setting, read: _readerFor( setting ) };
	}
	return active.read;
}
