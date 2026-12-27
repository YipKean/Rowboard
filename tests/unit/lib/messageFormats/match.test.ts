import assert from "node:assert/strict";
import { test } from "node:test";
import { compileWording, explainMismatch, matchLine } from "@/lib/messageFormats/match";
import {
	CURRENCIES,
	fieldKey,
	isUsableFieldKey,
	typedCurrency,
	wordingFields,
	wordingProblem,
	type CustomFields,
} from "@/lib/messageFormats/wording";
import { RULE_PACKS } from "@/server/notifications/rules";

const fields: CustomFields = { points: { type: "number" }, parcel_no: { type: "text" } };
const read                 = ( wording: string, line: string ) =>
	matchLine( compileWording( wording, fields, typedCurrency( wording ) ? null : "MYR" ), line );
const why                  = ( wording: string, line: string ) =>
	explainMismatch( compileWording( wording, fields, typedCurrency( wording ) ? null : "MYR" ), line );

test( "a typed wording reads the amount, with or without the symbol", () => {
	const expected = { amount: "18.90", currency: "MYR", merchant: null, values: {} };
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
	assert.equal( read( "You've received {amount} from zus", "You've received RM18.90 from ZUS" ), null );
	assert.deepEqual( read( "You've received {amount} from zus", "You've received 18.90 from ZUS" ), {
		...expected,
		currency: "MYR",
	} );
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
		{ amount: null, currency: null, merchant: "Kopi Corner", values: { points: 1250 } }
	);
	assert.equal( read( "You earned {points} points", "You earned many points" ), null );
	assert.deepEqual(
		read( "Parcel {Parcel no} is on its way with {text}", "Parcel MY 48-21 is on its way with Farid" ),
		{ amount: null, currency: null, merchant: null, values: { parcel_no: "MY 48-21" } }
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
				.replace( /RM\s?[\d.,]*\d/, "RM{amount}" )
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
	assert.deepEqual( why( "Paid RM{amount}", "Paid RM5 to Shop" ), {
		reason: "number",
		field: "amount",
		found: "5 to Shop",
	} );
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

test( "an amount after a text field requires its written separator", () => {
	for ( const line of [ "Paid Shop 1.005", "Paid Shop 1,23.00", "Paid 711" ] ) {
		assert.equal( read( "Paid {merchant} {amount}", line ), null, line );
	}
	assert.equal( read( "Paid {merchant} {amount}", "Paid Shop 12.50" ), null );
	assert.equal( read( "Paid {merchant} RM {amount}", "Paid Shop RM12.50" )?.amount, "12.50" );
	assert.equal( read( "Paid USD{amount} at {merchant}", "Paid USD12.00 at Shop" )?.currency, "USD" );
} );

test( "an ambiguous failed amount cannot be reassigned to the preceding merchant", () => {
	for ( const [ wording, line ] of [
		[ "Paid {merchant} {amount}", "Paid Shop USD 1 234.56" ],
		[ "Paid {merchant} {amount}", "Paid Shop 1 234.56" ],
		[ "Paid {merchant},{amount}", "Paid Shop,1,23.00" ],
		[ "Paid {merchant} {amount}", "Paid Shop USD 1.005" ],
		[ "Paid {amount} {merchant}", "Paid USD 1 234.56 Shop" ],
	] ) {
		assert.equal( read( wording, line ), null, line );
	}
	assert.equal( read( "Paid {merchant} {amount}", "Paid Shop 7 12.50" ), null );
	assert.deepEqual( read( "Paid {merchant} USD{amount}", "Paid Shop 7 USD 1,234.56" ), {
		amount: "1234.56",
		currency: "USD",
		merchant: "Shop 7",
		values: {},
	} );
	assert.equal( read( "Paid {merchant},{amount}", "Paid Shop,1,234.56" ), null );
} );

test( "a text field never takes part of the number after it, wherever the wording puts its fields", () => {
	for ( const [ wording, line ] of [
		[ "Paid {text} {merchant} {amount}", "Paid via Shop USD 1 234.56" ],
		[ "Paid {text} {merchant} {amount}", "Paid via Shop USD 1 234.56 ref 99" ],
		[ "Paid {text} {merchant} {amount}", "Paid via Shop 1 234.56 ref 99" ],
		[ "Paid {merchant} {amount}", "Paid Shop USD -1 234.56" ],
		[ "Paid {merchant} {amount}", "Paid Shop USD-1 234.56" ],
		[ "Paid {merchant} {amount}", "Paid Shop -1 234.56" ],
		[ "Paid {merchant} {amount}", "Paid Shop USD + 12.50" ],
		[ "Paid {merchant} {amount}", "Paid Shop -USD 12.50" ],
		[ "Paid {amount} {merchant}", "Paid RM1 234.56 Shop" ],
		[ "Paid {merchant} {points} {amount}", "Paid Shop USD 1 234.56" ],
		[ "Earned {merchant},{points}", "Earned Shop,1,23.00" ],
		[ "Earned {merchant} {points}", "Earned Shop 1 234.56" ],
		[ "Earned {text} {merchant} {points}", "Earned via Shop 1 234.56" ],
	] ) {
		assert.equal( read( wording, line ), null, `${ wording } | ${ line }` );
	}
} );

test( "an amount is not looked for past the first one with a currency", () => {
	for ( const [ wording, line ] of [
		[ "Paid {merchant} {amount}", "Paid Shop RM10.00 balance RM200.00" ],
		[ "Paid {text} {merchant} {amount}", "Paid via Shop RM10.00 balance RM200.00" ],
		[ "Paid {text} {merchant} {amount}", "Paid via Shop USD 10 Voucher 12.50" ],
		// Without a merchant in the message, the price is not the merchant.
		[ "Paid {merchant} {amount}", "Paid USD 12.50" ],
		[ "Paid {merchant} {amount} {text}", "Paid USD 12.50 3 items" ],
		[ "Paid {merchant} {amount} {text}", "Paid RM12.50 3 items" ],
	] ) {
		assert.equal( read( wording, line ), null, `${ wording } | ${ line }` );
	}
	const foreign = read( "Paid {merchant} {text} {amount}", "Paid Shop USD 10.00 RM44.50" );
	assert.equal( foreign, null );
	assert.equal(
		read( "Paid {merchant} total {amount}", "Paid USD 10 Voucher total 12.50" )?.merchant,
		"USD 10 Voucher"
	);
} );

test( "the wording can say that two numbers stand side by side", () => {
	for ( const [ wording, line, amount, points ] of [
		[ "Paid USD{amount} 100% cashback", "Paid USD 10 100% cashback", "10.00", undefined ],
		[ "Paid USD{amount} 100% cashback", "Paid USD 10.00 100% cashback", "10.00", undefined ],
		[ "Paid USD{amount} points {points}", "Paid USD 10 points 100", "10.00", 100 ],
		[ "Paid USD{amount} points {points}", "Paid USD 10 points 99", "10.00", 99 ],
		[ "Paid {merchant} USD{amount} points {points}", "Paid Shop 7 USD 10 points 100", "10.00", 100 ],
	] as const ) {
		const matched = read( wording, line );
		assert.equal( matched?.amount, amount, line );
		assert.equal( matched?.currency, "USD", line );
		assert.equal( matched?.values.points, points, line );
	}
	for ( const [ wording, line ] of [
		[ "Paid USD{amount} 100% cashback", "Paid USD 1 234 100% cashback" ],
		[ "Paid USD{amount} points {points}", "Paid USD 1 234 100 points" ],
		[ "Paid {merchant} USD{amount} points {points}", "Paid Shop 1 234 100 points" ],
	] ) {
		assert.equal( read( wording, line ), null, line );
	}
} );

test( "numbers that belong to a name stay in it", () => {
	for ( const name of [
		"Shop 7",
		"7 Eleven",
		"Block A1",
		"Lot B-1",
		"Outlet #1",
		"Shop 10:30",
		"Ali 012 345 6789",
		"Ali +60123456789",
		"Shop 24.12.2026",
	] ) {
		const paid   = read( "Paid {merchant} RM{amount}", `Paid ${ name } RM12.50` );
		assert.deepEqual( [ paid?.merchant, paid?.amount ], [ name, "12.50" ] );
		const earned = read( "Earned {merchant} {points} points", `Earned ${ name } 1,250 points` );
		assert.deepEqual( [ earned?.merchant, earned?.values.points ], [ name, 1250 ] );
	}
	assert.equal( read( "Paid {merchant} RM{amount}", "Paid Block A1 RM234.56" )?.amount, "234.56" );
	assert.equal( read( "Earned {merchant},{points}", "Earned Shop,1,234" )?.values.points, 1234 );
	assert.equal( read( "Balance {text} {points}", "Balance is RM 50.00" )?.values.points, 50 );
} );

test( "a mismatch over a number shows all of it, or nothing when the field before took its currency", () => {
	assert.deepEqual( why( "Paid {text} {merchant} USD{amount}", "Paid via Shop USD 1 234.56" ), {
		reason: "number",
		field: "amount",
		found: "1 234.56",
	} );
	assert.equal( why( "Paid {merchant} USD{amount}", "Paid USD 12.50" )?.reason, "boundary" );
} );

test( "a long line of numbers that never fits finishes quickly", () => {
	const names   = [ "a1", "b1", "c1", "d1", "e1", "f1", "g1" ];
	const wording = `go ${ names.map( ( name ) => `{${ name }}` ).join( " " ) } total RM{amount} stop`;
	for ( const part of [ "1 ", "1 234 ", "USD 1 234.56 ", "USD - " ] ) {
		const from = performance.now();
		assert.equal( read( wording, `go ${ part.repeat( Math.floor( 480 / part.length ) ) }end` ), null );
		assert.ok( performance.now() - from < 1000, `${ part }: ${ performance.now() - from } ms` );
	}
} );

test( "explicit currency cannot be shortened by padded or mixed spacing", () => {
	for ( const currency of [ "RM", "USD", "SGD", "US$", "EUR" ] ) {
		for ( const amount of [ "01 234.56", "1,234 567.89", "01 234", "1.00 234.56" ] ) {
			assert.equal(
				read( `Paid ${ currency }{amount} at {merchant}`, `Paid ${ currency } ${ amount } at Shop` ),
				null
			);
			assert.equal(
				read( `Paid ${ currency }{amount} at {merchant}`, `Paid ${ currency }${ amount } at Shop` ),
				null
			);
		}
	}
	assert.equal( read( "Paid USD{amount} at {merchant}", "Paid USD 1,234.56 at Shop" )?.amount, "1234.56" );
	assert.equal( read( "Paid USD{amount} 100% cashback", "Paid USD 01 100% cashback" )?.amount, "1.00" );
} );

test( "a comma required by the wording separates digit-ending names from amounts and numbers", () => {
	for ( const name of [ "Shop7", "Block A1", "Lot B-1", "Outlet #1" ] ) {
		for ( const [ written, amount, points ] of [
			[ "12.50", "12.50", 12.5 ],
			[ "1,234.56", "1234.56", 1234.56 ],
		] as const ) {
			const paid   = read( "Paid {merchant},RM{amount}", `Paid ${ name },RM${ written }` );
			assert.deepEqual( [ paid?.merchant, paid?.amount ], [ name, amount ] );
			const earned = read( "Earned {merchant},{points}", `Earned ${ name },${ written }` );
			assert.deepEqual( [ earned?.merchant, earned?.values.points ], [ name, points ] );
		}
		assert.equal( read( "Earned {merchant},{points}", `Earned ${ name },1,23.00` ), null );
	}
} );

test( "an invalid signed payment is never replaced by a later balance", () => {
	for ( const signed of [
		"USD -12.50",
		"USD +12.50",
		"USD-12.50",
		"-USD 12.50",
		"+ USD 12.50",
		"USD + 12.50",
	] ) {
		assert.equal( read( "Paid {merchant} {amount}", `Paid ${ signed } balance RM900` ), null, signed );
		assert.equal( read( "Paid {merchant} {amount}", `Paid Shop ${ signed } balance RM900` ), null, signed );
	}
	assert.equal(
		read( "Paid {merchant} total RM{amount}", "Paid USD -12.50 balance total RM900" )?.amount,
		"900.00"
	);
	assert.equal( read( "Earned {points} points", `Earned ${ "9".repeat( 310 ) } points` ), null );
} );

for ( const prefix of [ "Paid ", "Paid:", "Paid: ", "Paid/", "Paid / " ] ) {
	test( `an invalid money token cannot become a balance after ${ JSON.stringify( prefix ) }`, () => {
		const wording = `${ prefix }{merchant} USD{amount}`;
		for ( const currency of [ "USD", "usd", "US$", "$", "SGD", "\u20ac" ] ) {
			for ( const space of [ "", " ", "\u00a0", "\u202f", "\t" ] ) {
				for ( const sign of [ "-", "+", "\u2212" ] ) {
					const amount = `${ prefix }${ currency }${ space }12.50`;
					const before = `${ prefix }${ sign }${ space }${ currency }${ space }12.50`;
					const after  = `${ prefix }${ currency }${ space }${ sign }${ space }12.50`;
					for ( const token of [ before, after, amount + sign ] ) {
						const line = `${ token } balance RM900`;
						assert.equal( read( wording, line ), null, line );
					}
				}
			}
		}
		for ( const token of [
			"USD (12.50)",
			"(USD 12.50)",
			"( USD 12.50 )",
			"USD 12.50 -",
			"USD 1.234.567,89",
		] ) {
			const line = `${ prefix }${ token } balance RM900`;
			assert.equal( read( wording, line ), null, line );
		}
		for ( const name of [ "Shop", "+60 12-3456 Shop", "-Corner", "\u2212Corner" ] ) {
			const paid = read( wording, `${ prefix }${ name } USD 1,234.56` );
			assert.deepEqual( [ paid?.merchant, paid?.amount, paid?.currency ], [ name, "1234.56", "USD" ] );
		}
	} );
}

test( "worded boundaries can place signed text or a dash outside the amount", () => {
	for ( const delimiter of [ " total ", " | ", ",", " - " ] ) {
		const paid = read( `Paid:{merchant}${ delimiter }RM{amount}`, `Paid:\u2212USD12.50${ delimiter }RM900` );
		assert.deepEqual( [ paid?.merchant, paid?.amount, paid?.currency ], [ "\u2212USD12.50", "900.00", "MYR" ] );
	}
	const paid = read( "Paid USD{amount} - {merchant}", "Paid USD 12.50 - Shop" );
	assert.deepEqual( [ paid?.merchant, paid?.amount ], [ "Shop", "12.50" ] );
	assert.equal(
		read( "Paid:{merchant} {amount} - {text}", "Paid:USD 1.234.567,89 - balance RM900 - final" ),
		null
	);
} );

const symbols = [
	...CURRENCIES,
	"US$",
	"HK$",
	"NT$",
	"S$",
	"A$",
	"RM",
	"RP",
	"$",
	"\u20ac",
	"\u00a3",
	"\u0e3f",
	"usd",
];
const invalid = [
	"1.005",
	"12.345",
	"1,23",
	"1.2.3",
	"1.234.567,89",
	"01 234.56",
	"1,234 567.89",
	"0",
	"0.00",
	"9007199254740992",
	"-12",
	"+12",
	"\u221212",
	"(12)",
	"12-",
	"12 +",
	"1,,234",
	"1..2",
];

for ( const prefix of [ "Paid:", "Paid/", "Paid ", "Paid", "Paid |", "Paid: " ] ) {
	test( `generic text cannot absorb unread money after ${ JSON.stringify( prefix ) }`, () => {
		let failures = 0;
		let first    = "";
		for ( const slots of [ "{merchant}", "{text} {merchant}", "{merchant} {text}" ] ) {
			assert.ok( compileWording( prefix + slots + " {amount}", fields, "MYR" ).problem );
			const pattern = compileWording( prefix + slots + " RM{amount}", fields );
			assert.equal( pattern.problem, null );
			for ( const symbol of symbols ) {
				for ( const before of [ "", " ", "Shop ", "Via Shop " ] ) {
					for ( const gap of [ "", " ", "\u202f" ] ) {
						const money = prefix + before + symbol + gap;
						for ( const digits of invalid ) {
							const line = money + digits + " balance RM900";
							if ( matchLine( pattern, line ) !== null ) {
								failures++;
								first ||= slots + " / " + line;
							}
						}
					}
				}
			}
		}
		assert.equal( failures, 0, first );
	} );
}

test( "explicit prices require a place in the wording, including valid ones", () => {
	for ( const symbol of symbols ) {
		for ( const gap of [ "", " ", "\u00a0" ] ) {
			const price = symbol + gap + "1,234.56";
			assert.equal( read( "Paid:{merchant} {amount}", "Paid:" + price + " balance RM900" ), null );
			for ( const name of [ "Shop7", "24.12.2026 Store", "+60 12-3456 Store", "FARM7" ] ) {
				const result = read( "Paid:{merchant} " + symbol + "{amount}", "Paid:" + name + " " + price );
				assert.deepEqual( [ result?.merchant, result?.amount ], [ name, "1234.56" ] );
			}
			const pair  = read(
				"Paid:{merchant} " + symbol + "{amount} points {points}",
				"Paid:Shop " + price + " points 100"
			);
			assert.deepEqual( [ pair?.amount, pair?.values.points ], [ "1234.56", 100 ] );
			for ( const delimiter of [ " total ", " | ", ",", " - " ] ) {
				assert.equal(
					read(
						"Paid:{merchant}" + delimiter + "RM{amount}",
						"Paid:" + symbol + gap + "1.005" + delimiter + "RM900"
					)?.amount,
					"900.00"
				);
			}
		}
	}
} );

test( "a literal can end directly on a currency at any text slot", () => {
	for ( const symbol of symbols ) {
		for ( const digits of invalid ) {
			const line = "Paid Card via" + symbol + digits + " balance RM900";
			assert.equal( read( "Paid {text} via{merchant} {amount}", line ), null, line );
		}
	}
} );

test( "All printed spellings have separate compile failures and runtime controls", () => {
	for ( const marker of symbols.slice( 0, -1 ) ) {
		for ( const printed of [ marker, marker.toLowerCase() ] ) {
			const control = compileWording( "Paid {merchant} {points} " + marker + "{amount}", fields );
			const direct  = compileWording( "Paid " + marker + "{amount} at {merchant}", fields );
			assert.equal( control.problem, null );
			assert.equal( direct.problem, null );
			for ( const gap of [ "", " ", "\u00a0" ] ) {
				const money = printed + gap;
				assert.equal( matchLine( control, "Paid Shop 100 " + money + "1,234.56" )?.values.points, 100 );
				assert.equal( matchLine( direct, "Paid " + money + "1,234.56 at Shop" )?.amount, "1234.56" );
				assert.equal( matchLine( direct, "Paid " + money + "1 234.56 at Shop" ), null );
				assert.equal(
					read(
						"Paid {merchant} {points} RM{amount}",
						"Paid Shop " + money + "1.005 balance 100 RM900"
					),
					null
				);
				for ( const head of [ "Paid", "Paid {text} via" ] ) {
					assert.ok( compileWording( head + "{amount} {merchant}", fields, "USD" ).problem );
					assert.ok( compileWording( head + marker + "{amount} {merchant}", fields ).problem );
				}
			}
		}
	}
} );
