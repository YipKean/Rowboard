import { activateFormats, readMessage, applyFormats } from "@/lib/messageFormats/apply";
import assert from "node:assert/strict";
import { test } from "node:test";
import { compileWording, matchLine } from "@/lib/messageFormats/match";
const fields = { points: { type: "number" } } as const;
const read   = ( wording: string, line: string, currency: string | null = null ) =>
	matchLine( compileWording( wording, fields, currency ), line );
for ( const [ wording, line ] of [
	[ "Paid{amount} {merchant}", "PaidUSD1 234.56 Shop" ],
	[ "Paid {text} via{amount} {merchant}", "Paid Card viaUSD1 234.56 Shop" ],
	[ "Paid {merchant} {points} {amount}", "Paid Shop USD1.005 balance 100 RM900" ],
	[ "Paid USD{amount} {points} points", "Paid USD1 234 points" ],
	[ "Paid FARM{amount}", "Paid FARM2" ],
] ) {
	test( "Unsupported wording " + wording, () => {
		assert.equal( read( wording, line, "MYR" ), null );
		assert.ok( compileWording( wording, fields, "MYR" ).problem );
	} );
}
test( "Digit-ending merchants before a unique comma", () => {
	for ( const name of [ "Shop 7", "012 345 6789", "24.12.2026" ] ) {
		assert.deepEqual( read( "Paid {merchant},{amount}", "Paid " + name + ",12.50", "MYR" ), {
			merchant: name,
			amount: "12.50",
			currency: "MYR",
			values: {},
		} );
	}
	assert.equal( read( "Paid:{merchant},RM{amount}", "Paid:USD1,23,RM900" )?.merchant, "USD1,23" );
} );
test( "Freeze edges before validation", () => {
	for ( const [ wording, line ] of [
		[ "Paid {merchant} {points} RM{amount}", "Paid Shop USD1.005 balance 100 RM900" ],
		[ "Paid {merchant} total RM{amount}", "Paid Shop total USD1 total RM900" ],
		[ "Paid {merchant} RM{amount}", "Paid Shop USD10 RM44.50" ],
		[ "Paid RM{amount} at {merchant}", "Paid RM10 at ABC at KL" ],
		[ "Paid {merchant} {text} RM{amount}", "Paid Shop A B RM10" ],
		[ "Paid RM{amount}", "Paid RM5." ],
		[ "Paid RM{amount}.", "Paid RM5.." ],
	] ) {
		assert.equal( compileWording( wording, fields ).problem, null, wording );
		assert.equal( read( wording, line ), null, line );
	}
	assert.equal( read( "Paid RM{amount}.", "Paid RM5." )?.amount, "5.00" );
	assert.equal( read( "Paid RM{amount}", "Paid RM9007199254740991.99" )?.amount, "9007199254740991.99" );
	assert.equal( read( "Paid {amount}", "Paid USD5", "MYR" ), null );
	assert.ok( compileWording( "Paid {amount}", fields ).problem );
	assert.ok( compileWording( "Paid RM{amount}", fields, "USD" ).problem );
} );
test( "A different line or a lower rule can win without mutating source records", () => {
	const invalid = {
		id: "invalid",
		wording: "Paid{amount} {merchant}",
		from: { packageName: null, sourceId: null },
		direction: "debit" as const,
		currency: "MYR",
		merchant: null,
	};
	const active  = activateFormats( {
		version: 1,
		builtInOff: [],
		fields: {},
		groups: [
			{
				id: "g",
				name: "g",
				formats: [
					invalid,
					{ ...invalid, id: "usd", wording: "Paid USD{amount}", currency: null },
					{ ...invalid, id: "rm", wording: "Paid RM{amount}", currency: null },
				],
			},
		],
	} );
	assert.equal( active.formats.length, 2 );
	const message = { bigText: "Paid USD1.005", text: "Paid RM9", title: "Paid USD2" };
	assert.equal( readMessage( active, message, null )?.format.id, "usd" );
	assert.equal( readMessage( active, { ...message, title: "" }, null )?.format.id, "rm" );
	const raw     = { text: "Paid USD1.005", processed: { amount: "7.00" }, _rowboard: { rule: "mae.test" } };
	assert.deepEqual( applyFormats( raw, active ).processed, { amount: "7.00" } );
	assert.equal( raw.processed.amount, "7.00" );
} );
