import type { MessageFormat } from "./document";
import { plainLine } from "./match";
import { symbolAtEnd, typedSymbol, wordingParts, type CustomFields, type FieldKind } from "./wording";

// Turns a typed format into a rule for src/server/notifications/rules, where it works for everyone who
// runs this dashboard. The example is made up, so no real message ends up in the code.

type CodeExample = {
	message: string;
	amount?: string;
	merchant?: string;
	fields?: Record<string, string | number>;
};

/** The same shape as Rule in src/server/notifications/rules/contract.ts. */
export type CodeRule = {
	id: string;
	pattern: string;
	direction: "debit" | "credit" | "none";
	merchant?: string;
	fields?: Record<string, FieldKind>;
	examples: [CodeExample];
};

const SYMBOL_OF: Record<string, string> = { MYR: "RM", USD: "$", EUR: "€", GBP: "£", SGD: "S$" };
const SAMPLE_MERCHANT                   = "Test Shop";
const SAMPLE_NUMBER                     = 12;

function _escaped( text: string ) {
	return text.replace( /[\\^$.*+?()[\]{}|]/g, "\\$&" ).replaceAll( "'", "{'}" );
}

function _ruleId( samples: string[] ) {
	const words = samples.flatMap( ( text ) => text.toLowerCase().match( /[a-z]{2,}/g ) ?? [] ).slice( 0, 4 );
	return words.join( "_" ) || "my_format";
}

function _withoutSymbol( text: string ) {
	const found = symbolAtEnd( text );
	return found ? text.trimEnd().slice( 0, -found.symbol.length ) : text;
}

type Piece = { pattern: string; sample: string };

function _fieldPiece( field: string, symbol: string, type: FieldKind ): Piece {
	const samples: Record<string, string> = {
		amount: `${ symbol }1.00`,
		merchant: SAMPLE_MERCHANT,
		text: "something",
	};
	return {
		pattern: `{${ field }}`,
		sample: samples[ field ] ?? ( type === "number" ? String( SAMPLE_NUMBER ) : "Example" ),
	};
}

/** The currency and symbol of the rule file a format belongs in. */
export function codePack( format: MessageFormat ) {
	const typed    = typedSymbol( format.wording );
	const currency = typed?.currency ?? format.currency ?? "MYR";
	return { currency, symbol: typed?.symbol ?? SYMBOL_OF[ currency ] ?? currency };
}

export function codeRule( format: MessageFormat, fields: CustomFields ): CodeRule {
	const parts      = wordingParts( plainLine( format.wording ) );
	const { symbol } = codePack( format );
	const type       = ( field: string ) => ( Object.hasOwn( fields, field ) ? fields[ field ].type : "text" );
	const pieces     = parts.map( ( part, index ): Piece => {
		if ( "field" in part ) {
			return _fieldPiece( part.field, symbol, type( part.field ) );
		}
		const next = parts[ index + 1 ];
		// {amount} holds the symbol in a rule, unlike in a typed format.
		const text =
			next && "field" in next && next.field === "amount" ? _withoutSymbol( part.text ) : part.text;
		return { pattern: _escaped( text ), sample: text };
	} );
	const named      = parts.flatMap( ( part ) => ( "field" in part ? [ part.field ] : [] ) );
	const custom     = named.filter( ( field ) => ![ "amount", "merchant", "text" ].includes( field ) );
	const hasAmount  = named.includes( "amount" );
	const merchant   = named.includes( "merchant" ) ? SAMPLE_MERCHANT : format.merchant;
	return {
		id: _ruleId( pieces.flatMap( ( piece, index ) => ( "text" in parts[ index ] ? [ piece.sample ] : [] ) ) ),
		pattern: `^${ pieces.map( ( piece ) => piece.pattern ).join( "" ) }\\.?$`,
		direction: hasAmount ? ( format.direction ?? "debit" ) : "none",
		...( format.merchant && !named.includes( "merchant" ) ? { merchant: format.merchant } : {} ),
		...( custom.length ? { fields: Object.fromEntries( custom.map( ( field ) => [ field, type( field ) ] ) ) } : {} ),
		examples: [
			{
				message: pieces.map( ( piece ) => piece.sample ).join( "" ),
				...( hasAmount ? { amount: "1.00" } : {} ),
				...( merchant ? { merchant } : {} ),
				...( custom.length
					? {
							fields: Object.fromEntries(
								custom.map( ( field ) => [
									field,
									type( field ) === "number" ? SAMPLE_NUMBER : "Example",
								] )
							),
						}
					: {} ),
			},
		],
	};
}

function _key( key: string ) {
	return /^[A-Za-z_]\w*$/.test( key ) ? key : JSON.stringify( key );
}

function _inline( value: Record<string, unknown> ) {
	const entries = Object.entries( value ).map( ( [ key, item ] ) => `${ _key( key ) }: ${ JSON.stringify( item ) }` );
	return `{ ${ entries.join( ", " ) } }`;
}

function _pattern( pattern: string ) {
	return pattern.includes( "`" ) || pattern.includes( "${" )
		? JSON.stringify( pattern )
		: `String.raw\`${ pattern }\``;
}

/** The rule as text to paste into the `rules` list of a rule file. */
export function codeText( rule: CodeRule ) {
	const [ { fields, ...example } ] = rule.examples;
	const exampleLines               = [
		...Object.entries( example ).map( ( [ key, value ] ) => `${ key }: ${ JSON.stringify( value ) },` ),
		...( fields ? [ `fields: ${ _inline( fields ) },` ] : [] ),
	];
	return [
		"{",
		`\tid: ${ JSON.stringify( rule.id ) },`,
		`\tpattern: ${ _pattern( rule.pattern ) },`,
		`\tdirection: ${ JSON.stringify( rule.direction ) },`,
		...( rule.merchant ? [ `\tmerchant: ${ JSON.stringify( rule.merchant ) },` ] : [] ),
		...( rule.fields ? [ `\tfields: ${ _inline( rule.fields ) },` ] : [] ),
		"\texamples: [",
		"\t\t{",
		...exampleLines.map( ( line ) => `\t\t\t${ line }` ),
		"\t\t},",
		"\t],",
		"},",
	].join( "\n" );
}
