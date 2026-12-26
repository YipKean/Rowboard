import assert from "node:assert/strict";
import { test } from "node:test";
import { compileWording, explainMismatch, matchLine } from "@/lib/messageFormats/match";
import {
	fieldKey,
	isUsableFieldKey,
	typedCurrency,
	wordingFields,
	wordingProblem,
	type CustomFields,
} from "@/lib/messageFormats/wording";
import { RULE_PACKS } from "@/server/notifications/rules";

const fields: CustomFields = { points: { type: "number" }, parcel_no: { type: "text" } };
const read                 = ( wording: string, line: string ) => matchLine( compileWording( wording, fields ), line );
const why                  = ( wording: string, line: string ) => explainMismatch( compileWording( wording, fields ), line );

test( "the wording Kean typed reads the amount, with or without the symbol", () => {
	const expected = { amount: "18.90", merchant: null, values: {} };
	assert.deepEqual(
		read( "you've received RM{amount} from zus", "You've received RM18.90 from ZUS." ),
		expected
	);
	assert.deepEqual(
		read( "You've received RM {amount} from zus", "You’ve  received RM18.90 from ZUS" ),
		expected
	);
	assert.deepEqual(
		read( "You've received RM{amount} from zus", "You've received RM 18.90 from ZUS" ),
		expected
	);
	assert.deepEqual( read( "You've received {amount} from zus", "You've received RM18.90 from ZUS" ), expected );
	assert.deepEqual( read( "You've received {amount} from zus", "You've received 18.90 from ZUS" ), expected );
} );

test( "amounts follow the rules in code: every digit, two decimals, never zero or cut short", () => {
	for ( const [ written, amount ] of [
		[ "0.01", "0.01" ],
		[ "18.9", "18.90" ],
		[ "18", "18.00" ],
		[ "1,234.56", "1234.56" ],
		[ "12,345,678.00", "12345678.00" ],
	] ) {
		assert.equal( read( "Paid RM{amount} today", `Paid RM${ written } today` )?.amount, amount, written );
	}
	for ( const written of [ "0.00", "1.005", "1,23.00", "99,999,999,999,999,999.00", "abc", "" ] ) {
		assert.equal( read( "Paid RM{amount} today", `Paid RM${ written } today` ), null, written );
		assert.equal( read( "Paid RM{amount}", `Paid RM${ written }` ), null, written );
	}
} );

test( "custom fields arrive as numbers or text", () => {
	assert.deepEqual(
		read( "You earned {points} points at {merchant}", "You earned 1,250 points at Kopi Corner." ),
		{ amount: null, merchant: "Kopi Corner", values: { points: 1250 } }
	);
	assert.equal( read( "You earned {points} points", "You earned many points" ), null );
	assert.deepEqual(
		read( "Parcel {Parcel no} is on its way with {text}", "Parcel MY 48-21 is on its way with Farid" ),
		{ amount: null, merchant: null, values: { parcel_no: "MY 48-21" } }
	);
	assert.deepEqual( read( "Balance change {points}", "Balance change -3.5" )?.values, { points: -3.5 } );
} );

test( "a text field takes the shortest text that lets the rest of the line fit", () => {
	assert.equal(
		read( "Sent to {merchant} on {text}", "Sent to Kedai on Wheels on Monday" )?.merchant,
		"Kedai"
	);
	assert.equal(
		read( "Sent to {merchant} on Monday", "Sent to Kedai on Wheels on Monday" )?.merchant,
		"Kedai on Wheels"
	);
	assert.equal( read( "{merchant} has paid you", "Tan Ah Kow has paid you." )?.merchant, "Tan Ah Kow" );
	assert.equal( read( "Paid to {merchant}", "Paid to ABC Sdn. Bhd." )?.merchant, "ABC Sdn. Bhd" );
} );

test( "the whole line has to fit, and typed symbols mean themselves", () => {
	assert.equal( read( "Paid RM{amount}", "Someone said: Paid RM5" ), null );
	assert.equal( read( "Paid RM{amount}", "Paid RM5 to Shop" ), null );
	assert.equal( read( "Paid (.*) [x] {merchant}", "Paid lots [x] Shop" ), null );
	assert.equal( read( "Paid (.*) [x] {merchant}", "Paid (.*) [x] Shop" )?.merchant, "Shop" );
	assert.equal( read( "Hello {merchant}", "Hello  " ), null );
} );

test( "letters that change length in lower case keep every position right", () => {
	assert.equal( read( "İstanbul {merchant} ok", "İstanbul Café ok" )?.merchant, "Café" );
	assert.equal(
		read( "你已收到 RM{amount} 来自 {merchant}", "你已收到 RM8.80 来自 咖啡店" )?.merchant,
		"咖啡店"
	);
} );

test( "eight open fields on a long line that almost fits finish quickly", () => {
	const names   = [ "a1", "b1", "c1", "d1", "e1", "f1", "g1", "h1" ];
	const wording = `go ${ names.map( ( name ) => `{${ name }}` ).join( " " ) } stop`;
	const line    = `go ${ "x ".repeat( 240 ) }end`;
	assert.equal( wordingProblem( wording ), null );
	const from    = performance.now();
	assert.equal( read( wording, line ), null );
	assert.ok( performance.now() - from < 1000, `${ performance.now() - from } ms` );
	assert.equal( read( "Paid to {merchant}", `Paid to ${ "a".repeat( 500 ) }` ), null );
} );

test( "every message the built-in rules know can be read by a typed format too", () => {
	for ( const pack of Object.values( RULE_PACKS ) ) {
		for ( const { message, amount, merchant } of pack.rules.flatMap( ( rule ) => rule.examples ) ) {
			if ( !amount ) {
				continue;
			}
			const typed  = message
				.replace( /RM\s?[\d.,]*\d/, "{amount}" )
				.replace( merchant ?? "\0", "{merchant}" );
			const result = read( typed, message );
			assert.equal( result?.amount, amount, message );
			assert.equal( result?.merchant, typed.includes( "{merchant}" ) ? merchant : null, message );
		}
	}
} );

test( "problems are named, one at a time", () => {
	for ( const [ wording, problem ] of [
		[ " ", "empty" ],
		[ "x".repeat( 401 ), "tooLong" ],
		[ "Paid {amount}\nto you", "severalLines" ],
		[ "Paid {amount to you", "bracket" ],
		[ "Paid amount} to you", "bracket" ],
		[ "Paid { } to you", "unnamedField" ],
		[ `Paid {${ "包".repeat( 40 ) }} to you`, "fieldName" ],
		[ "Paid to you", "noField" ],
		[ "{a}1{b}2{c}3{d}4{e}5{f}6{g}7{h}8{i} words", "tooManyFields" ],
		[ "Paid {amount} or {Amount}", "repeatedField" ],
		[ "Paid {amount}{merchant}", "touchingFields" ],
		[ "{merchant} - {amount}", "fewWords" ],
		[ "Paid {text} and {text}", null ],
		[ "You've received RM{amount} from zus", null ],
	] as const ) {
		assert.equal( wordingProblem( wording ), problem, wording );
	}
} );

test( "field names are tidied and the currency comes from the symbol", () => {
	assert.equal( fieldKey( " Parcel No. " ), "parcel_no" );
	assert.deepEqual( wordingFields( "{Parcel no} {text} {parcel_no}" ), [ "parcel_no", "text" ] );
	assert.ok( isUsableFieldKey( "订单" ) );
	assert.ok( isUsableFieldKey( "2nd" ) );
	assert.ok( !isUsableFieldKey( "2" ) );
	for ( const [ wording, currency ] of [
		[ "RM{amount}", "MYR" ],
		[ "Paid rm {amount}", "MYR" ],
		[ "US${amount}", "USD" ],
		[ "S${amount}", "SGD" ],
		[ "SGD {amount}", "SGD" ],
		[ "€{amount}", "EUR" ],
		[ "FARM{amount}", null ],
		[ "Paid {amount}", null ],
		[ "Paid {merchant}", null ],
	] as const ) {
		assert.equal( typedCurrency( wording ), currency, wording );
	}
} );

test( "a mismatch says where the message and the wording part", () => {
	assert.equal( why( "Paid RM{amount} to {merchant}", "Paid RM5 to Shop" ), null );
	assert.deepEqual( why( "Paid RM{amount}", "Paid RM5 to Shop" ), { reason: "rest", found: "to Shop" } );
	assert.deepEqual( why( "Sent RM{amount}", "Paid RM5" ), {
		reason: "words",
		expected: "Sent RM",
		found: "Paid RM5",
	} );
	assert.deepEqual( why( "Paid RM{amount}", "Paid RMx" ), { reason: "number", field: "amount", found: "x" } );
	assert.deepEqual( why( "To {merchant} on Monday", "To Shop today" ), {
		reason: "wordsAfter",
		expected: "on Monday",
		field: "merchant",
	} );
} );
