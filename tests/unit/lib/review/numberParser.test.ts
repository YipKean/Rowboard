import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_PARSED_NUMBERS, parseNumbers } from "@/lib/review/numberParser";

function values( source: string ) {
	return parseNumbers( source ).map( ( number ) => number.value );
}

test( "reads a currency amount and ignores text without digits", () => {
	assert.deepEqual( values( "MYR 18.90" ), [ 18.9 ] );
	assert.deepEqual( values( "RM18.90" ), [ 18.9 ] );
	assert.deepEqual( values( "Pending" ), [] );
	assert.deepEqual( values( "" ), [] );
} );

test( "keeps numbers in the order they appear, so the first found leads", () => {
	assert.deepEqual( values( "Paid RM 18.90 to Shop 7. Balance RM 1,203.55" ), [ 18.9, 7, 1203.55 ] );
} );

test( "reads grouped thousands as one number and other commas as separators", () => {
	assert.deepEqual( values( "1,234,567.5" ), [ 1234567.5 ] );
	assert.deepEqual( values( "1,2,3" ), [ 1, 2, 3 ] );
	assert.deepEqual( values( "12,34" ), [ 12, 34 ] );
	assert.deepEqual( values( "1,2345" ), [ 1, 2345 ] );
	assert.deepEqual( values( "1234,567" ), [ 1234, 567 ] );
} );

test( "treats a minus as a sign only when it is not joined to a word or number", () => {
	assert.deepEqual( values( "Refund -12.50" ), [ -12.5 ] );
	assert.deepEqual( values( "-3" ), [ -3 ] );
	assert.deepEqual( values( "2026-11-30" ), [ 2026, 11, 30 ] );
	assert.deepEqual( values( "RM-5" ), [ 5 ] );
} );

test( "returns the matched text with surrounding context for the picker", () => {
	const [ first, second ] = parseNumbers( "Paid RM 1,203.55 to Example shop." );
	assert.equal( first.text, "1,203.55" );
	assert.equal( first.before, "Paid RM " );
	assert.equal( first.after, " to Example shop." );
	assert.equal( second, undefined );
	const [ late ]          = parseNumbers(
		"A long message that goes on before the   amount 42 and then\nkeeps going for a while."
	);
	assert.equal( late.before, "…on before the amount " );
	assert.equal( late.after, " and then keeps going fo…" );
} );

test( "skips digit runs too long to hold exactly and stops at the cap", () => {
	assert.deepEqual( values( "Card 1234567890123456 charged 5" ), [ 5 ] );
	assert.equal( parseNumbers( "1 2 3 4 5 6 7 8 9 10 11 12" ).length, MAX_PARSED_NUMBERS );
} );
