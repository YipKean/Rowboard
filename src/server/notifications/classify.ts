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
type CompiledRule     = Rule & { currency: string; expression: RegExp };

// Bank messages are short. The limit keeps a slow pattern from being fed a very long line.
const MAX_LINE = 500;

// A currency before a number, or a bare number with two decimals.
const MONEY = /(?:\b(?:RM|[A-Z]{3})|\p{Sc})\s?\d|\d\.\d{2}\b/u;

function _withoutMoney( kind: "non_transaction" | "needs_review" ): Processed {
	return { state: "completed", kind, amount: null, currency: null, direction: null, merchant: null };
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
		// A placeholder starts with a letter, so repeat counts such as \d{3} are left alone.
		const source = rule.pattern.replace( /\{([A-Za-z]\w*|')\}/g, ( _match, key: string ) => {
			if ( !Object.hasOwn( placeholders, key ) ) {
				throw fail( `{${ key }} is not a placeholder` );
			}
			return placeholders[ key ];
		} );
		try {
			return { ...rule, currency: pack.currency, expression: new RegExp( source, "i" ) };
		} catch ( error ) {
			throw fail( ( error as Error ).message );
		}
	} );
}

function _transaction( rule: CompiledRule, groups: Record<string, string | undefined> ): Processed | null {
	const whole    = Number( groups.whole?.replaceAll( ",", "" ) );
	const amount   = `${ whole }.${ ( groups.cents ?? "" ).padEnd( 2, "0" ) }`;
	const merchant = groups.merchant?.replace( /\s+/g, " " ).trim().replace( /\.$/, "" ).trim();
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
			return rule.direction === "none"
				? _withoutMoney( "non_transaction" )
				: _transaction( rule, match.groups ?? {} );
		}
	}
	return null;
}

/** Throws when a pack has a mistake in it. `npm test` compiles every pack, so that is found first. */
export function createClassifier( packs: Record<string, RulePack> ): Classifier {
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
		return _withoutMoney( MONEY.test( parts.join( "\n" ) ) ? "needs_review" : "non_transaction" );
	};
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

function _classifierFor( setting: string ) {
	const packs = _packsFor( setting );
	try {
		return Object.keys( packs ).length ? createClassifier( packs ) : null;
	} catch ( error ) {
		// A mistake in a rule costs the amounts, not the whole table.
		console.error( "Notification rules are off.", ( error as Error ).message );
		return null;
	}
}

let active: { setting: string; classify: Classifier | null } | null = null;

/** The classifier NOTIFICATION_RULES asks for, or null when no pack is on. */
export function activeClassifier() {
	const setting = process.env.NOTIFICATION_RULES?.trim().toLowerCase() || "on";
	if ( active?.setting !== setting ) {
		active = { setting, classify: _classifierFor( setting ) };
	}
	return active.classify;
}
