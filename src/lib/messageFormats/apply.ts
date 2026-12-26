import { allFormats, type FormatDocument, type MessageFormat } from "./document";
import { compileWording, matchLine, type CompiledWording, type Matched } from "./match";
import { FIELDS_KEY, typedCurrency, wordingProblem } from "./wording";

// Fills in a notification from the formats people typed. It runs in the browser as records arrive, so
// it covers every live source, wherever the formats are kept.

/** The key the built-in receiver adds to an item for this file. It never becomes a column. */
export const EXTRAS_KEY = "_rowboard";

/** What the list leaves out of an item, and what the rules in code made of it. */
export type ItemExtras = {
	text?: string;
	bigText?: string;
	/** "<set>.<rule>" when a built-in rule read the message. */
	rule?: string;
	/** The custom fields that rule read. */
	fields?: Record<string, string | number>;
};

export type MessageText = { title: string; text: string; bigText: string | null };

/** What a format puts in the record. */
export type FormatResult = {
	amount: string | null;
	currency: string | null;
	direction: "debit" | "credit" | null;
	merchant: string | null;
	values: Record<string, string | number>;
};

type ActiveFormat = { format: MessageFormat; compiled: CompiledWording };

export type ActiveFormats = { formats: ActiveFormat[]; setsOff: ReadonlySet<string> };

export const NO_FORMATS: ActiveFormats = { formats: [], setsOff: new Set() };

/** The document made ready to read messages with. A wording with a problem is left out. */
export function activateFormats( document: FormatDocument ): ActiveFormats {
	return {
		formats: allFormats( document )
			.filter( ( { wording } ) => wordingProblem( wording ) === null )
			.map( ( format ) => ( { format, compiled: compileWording( format.wording, document.fields ) } ) ),
		setsOff: new Set( document.builtInOff ),
	};
}

/** The lines a format may match. The expanded text first: the short one can cut a name off. */
export function messageLines( { title, text, bigText }: MessageText ) {
	return [ bigText ?? "", text, title ].flatMap( ( part ) => part.split( /\r?\n/ ) );
}

export function formatResult( format: MessageFormat, matched: Matched ): FormatResult {
	const { amount, merchant, values } = matched;
	return {
		amount,
		currency: amount === null ? null : ( typedCurrency( format.wording ) ?? format.currency ),
		direction: amount === null ? null : ( format.direction ?? "debit" ),
		merchant: merchant ?? format.merchant,
		values,
	};
}

/** The first format, in screen order, that fits a line of the message. */
export function readMessage( active: ActiveFormats, message: MessageText, packageName: string | null ) {
	const lines = messageLines( message );
	for ( const { format, compiled } of active.formats ) {
		if ( format.from.packageName !== null && format.from.packageName !== packageName ) {
			continue;
		}
		for ( const line of lines ) {
			const matched = matchLine( compiled, line );
			if ( matched ) {
				return { format, result: formatResult( format, matched ) };
			}
		}
	}
	return null;
}

function _isObject( value: unknown ): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray( value );
}

function _text( value: unknown ) {
	return typeof value === "string" ? value : "";
}

function _extras( item: Record<string, unknown> ): ItemExtras {
	return _isObject( item[ EXTRAS_KEY ] ) ? ( item[ EXTRAS_KEY ] as ItemExtras ) : {};
}

/** The wording of an item, with the parts the list left out. */
export function itemText( item: Record<string, unknown> ): MessageText {
	const extras = _extras( item );
	return {
		title: _text( item.title ),
		text: _text( extras.text ) || _text( item.text ),
		bigText: _text( extras.bigText ) || null,
	};
}

/** The built-in rule that read an item, unless its set is switched off. */
export function builtInRule( item: Record<string, unknown>, active: ActiveFormats ) {
	const rule = _text( _extras( item ).rule );
	return rule && !active.setsOff.has( rule.split( "." )[ 0 ] ) ? rule : null;
}

function _withValues( item: Record<string, unknown>, values: Record<string, unknown> | undefined ) {
	return values && Object.keys( values ).length > 0
		? { ...item, [ FIELDS_KEY ]: { ...( _isObject( item[ FIELDS_KEY ] ) ? item[ FIELDS_KEY ] : {} ), ...values } }
		: item;
}

function _unread( processed: unknown ) {
	const hadAmount = _isObject( processed ) && processed.amount !== null && processed.amount !== undefined;
	return {
		state: "completed",
		kind: hadAmount ? "needs_review" : "non_transaction",
		amount: null,
		currency: null,
		direction: null,
		merchant: null,
	};
}

/**
 * The item as the table should read it. A person's own format comes first, so they can correct what a
 * built-in rule made of a message; a rule whose set is off counts as not having read it.
 */
export function applyFormats( raw: Record<string, unknown>, active: ActiveFormats ): Record<string, unknown> {
	const extras = _extras( raw );
	const item   = { ...raw };
	delete item[ EXTRAS_KEY ];
	const own    = active.formats.length
		? readMessage( active, itemText( raw ), typeof raw.packageName === "string" ? raw.packageName : null )
		: null;
	if ( own ) {
		const { values, ...money } = own.result;
		const processed            = {
			...( _isObject( item.processed ) ? item.processed : {} ),
			state: "completed",
			kind: money.amount === null ? "non_transaction" : "transaction",
			...money,
		};
		return _withValues( { ...item, processed }, values );
	}
	if ( extras.rule && builtInRule( raw, active ) === null ) {
		return { ...item, processed: _unread( item.processed ) };
	}
	return _withValues( item, _isObject( extras.fields ) ? extras.fields : undefined );
}
