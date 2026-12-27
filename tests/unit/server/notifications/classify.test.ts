import assert from "node:assert/strict";
import { test } from "node:test";
import { parseBuiltInSets } from "@/lib/messageFormats/builtInSets";
import { wordingFields } from "@/lib/messageFormats/wording";
import { builtInSets } from "@/server/notifications/builtInSets";
import { createClassifier, createReader } from "@/server/notifications/classify";
import { RULE_PACKS } from "@/server/notifications/rules";
import type { Rule, RulePack } from "@/server/notifications/rules/contract";

const all  = createClassifier( RULE_PACKS );
const read = ( text: string, classify = all ) => classify( { title: "", text, bigText: null } );

// Covers every pack, so adding one needs no new test. The reversed order proves that no pack
// depends on being listed before another.
const reversed = createClassifier( Object.fromEntries( Object.entries( RULE_PACKS ).reverse() ) );
for ( const [ name, pack ] of Object.entries( RULE_PACKS ) ) {
	test( `rule pack ${ name }: every example is read as written, alone and beside the others`, () => {
		assert.match( name, /^[a-z0-9_-]+$/, "NOTIFICATION_RULES needs a plain lowercase name" );
		assert.ok( ![ "on", "off" ].includes( name ), "on and off are settings, not names" );
		assert.match( pack.currency, /^[A-Z]{3}$/, "the dashboard shows three-letter currency codes only" );
		for ( const rule of pack.rules ) {
			const alone = createClassifier( { [ name ]: { ...pack, rules: [ rule ] } } );
			const none  = rule.direction === "none";
			for ( const { message, amount, merchant, fields } of rule.examples ) {
				const expected = {
					state: "completed",
					kind: none ? "non_transaction" : "transaction",
					amount: amount ?? null,
					currency: none ? null : pack.currency,
					direction: none ? null : rule.direction,
					merchant: merchant ?? null,
				};
				for ( const classify of [ alone, createClassifier( { [ name ]: pack } ), all, reversed ] ) {
					assert.deepEqual( read( message, classify ), expected, `${ name }.${ rule.id }: ${ message }` );
				}
				const reading  = createReader( RULE_PACKS )( { title: "", text: message, bigText: null } );
				assert.equal( reading.rule, `${ name }.${ rule.id }` );
				assert.deepEqual( reading.fields, fields ?? {} );
			}
		}
	} );
}

test( "amounts keep every digit and always show two decimals", () => {
	for ( const [ written, amount ] of [
		[ "RM0.01", "0.01" ],
		[ "RM18.9", "18.90" ],
		[ "RM18", "18.00" ],
		[ "RM 5.50", "5.50" ],
		[ "RM1,234.56", "1234.56" ],
		[ "RM1234.56", "1234.56" ],
		[ "RM12,345,678.00", "12345678.00" ],
	] ) {
		assert.equal( read( `You have paid ${ written } to Shop` ).amount, amount, written );
	}
} );

test( "the expanded text comes first, then the text, then the title, line by line", () => {
	const paid = ( shop: string ) => `You have paid RM1.00 to ${ shop }`;
	assert.equal( all( { title: "", text: paid( "Sho…" ), bigText: paid( "Shop" ) } ).merchant, "Shop" );
	assert.equal( all( { title: paid( "Title" ), text: "Tap to view", bigText: null } ).merchant, "Title" );
	assert.equal( read( `Payment\r\n${ paid( "Second line" ) }` ).merchant, "Second line" );
} );

test( "an amount no rule recognises is left for review, never guessed", () => {
	for ( const text of [
		"Get RM5 cashback this weekend!",
		"USD 12.50 paid at Some Shop",
		"€12 paid at Some Shop",
		"Payment of 12.50 successful",
		"You have paid RM0.00 to Shop",
		"You have paid RM1.005 to Shop",
		"You have paid RM99,999,999,999,999,999.00 to Shop",
		"You have paid RM1.00 to ",
		"Someone said you have paid RM1.00 to Shop",
		`You have paid RM1.00 to ${ "a".repeat( 500 ) }`,
	] ) {
		const { kind, amount } = read( text );
		assert.deepEqual( { kind, amount }, { kind: "needs_review", amount: null }, text.slice( 0, 60 ) );
	}
	for ( const text of [ "", "Get 50% cashback this weekend!", "Version 2.1 is available" ] ) {
		assert.equal( read( text ).kind, "non_transaction", text );
	}
} );

const rule = ( changes: Partial<Rule> = {} ): Rule => ( {
	id: "x",
	pattern: "^{amount} to {merchant}$",
	direction: "debit",
	examples: [ { message: "" } ],
	...changes,
} );
const pack = ( ...rules: Rule[] ): Record<string, RulePack> => ( {
	bank: { name: "Test bank", currency: "SGD", symbol: "S$", rules },
} );

test( "a pack can use another currency, language and repeat counts", () => {
	const classify                       = createClassifier(
		pack( rule(), rule( { id: "ms", pattern: String.raw`^Kod \d{3}: bayar {amount} kepada {merchant}$` } ) )
	);
	const { amount, currency, merchant } = read( "Kod 123: bayar S$1,000.50 kepada Kedai Runcit", classify );
	assert.deepEqual(
		{ amount, currency, merchant },
		{ amount: "1000.50", currency: "SGD", merchant: "Kedai Runcit" }
	);
	assert.equal( read( "RM5.00 to Shop", classify ).kind, "needs_review" );
} );

test( "a mistake in a rule is reported with the rule's name", () => {
	for ( const [ changes, problem ] of [
		[ { pattern: "{amount} to {merchant}$" }, /must start with \^/ ],
		[ { pattern: "^paid to {merchant}$" }, /needs \{amount\}/ ],
		[ { pattern: "^{amount} to {payee}$" }, /\{payee\} is not a placeholder/ ],
		[ { pattern: "^{amount} to ({merchant}$" }, /Invalid regular expression/ ],
		[ { fields: { merchant: "text" } }, /\{merchant\} is a placeholder already/ ],
	] as const ) {
		assert.throws(
			() => createClassifier( pack( rule( changes ) ) ),
			( error: Error ) => {
				assert.match( error.message, /^Notification rule bank\.x: / );
				assert.match( error.message, problem );
				return true;
			}
		);
	}
	assert.throws( () => createClassifier( pack( rule(), rule() ) ), /bank\.x: the id is used twice/ );
} );

test( "a hostile message cannot hold up a read", () => {
	const line    = "You've sent RM1.00 to " + " using your".repeat( 43 );
	const started = performance.now();
	read( `${ line }\n`.repeat( 8 ) );
	assert.ok( performance.now() - started < 500 );
} );

test( "a rule can read custom fields, with money or without", () => {
	const reader = createReader( {
		shop: {
			name: "Test shop",
			currency: "MYR",
			symbol: "RM",
			rules: [
				rule( {
					id: "points",
					pattern: "^You{'}ve earned {points} points at {merchant} with {订单}$",
					direction: "none",
					fields: { points: "number", 订单: "text" },
				} ),
				rule( { id: "paid", pattern: "^Paid {amount}, order {order}$", fields: { order: "text" } } ),
			],
		},
	} );
	const points = reader( {
		title: "",
		text: "You’ve earned 1,250 points at Kopi Corner with A 7",
		bigText: null,
	} );
	assert.deepEqual( [ points.rule, points.fields ], [ "shop.points", { points: 1250, 订单: "A 7" } ] );
	assert.deepEqual( [ points.processed.kind, points.processed.merchant ], [ "non_transaction", "Kopi Corner" ] );
	const paid   = reader( { title: "", text: "Paid RM5, order X-1", bigText: null } );
	assert.deepEqual( [ paid.processed.amount, paid.fields ], [ "5.00", { order: "X-1" } ] );
	assert.deepEqual( reader( { title: "", text: "Hello", bigText: null } ).fields, {} );
} );

test( "the built-in sets are listed as a person would type them", () => {
	const sets = builtInSets( RULE_PACKS );
	assert.deepEqual( parseBuiltInSets( { sets } ), sets );
	assert.deepEqual(
		sets.map( ( { name } ) => name ),
		[ "MAE by Maybank", "Ryt Bank", "Touch 'n Go eWallet" ]
	);
	const tng  = sets.find( ( { id } ) => id === "tng" )!;
	assert.equal( tng.formats[ 0 ].wording, "You have paid RM{amount} to {merchant}" );
	for ( const { formats } of sets ) {
		for ( const { wording, direction } of formats ) {
			assert.equal( wordingFields( wording ).includes( "amount" ), direction !== "none", wording );
		}
	}
} );
