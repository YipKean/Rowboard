import assert from "node:assert/strict";
import { test } from "node:test";
import { SAMPLE_PAYMENTS, suggestedCategory } from "@/features/welcome/samples";
import { spending } from "@/features/welcome/spending";

test( "adds up the sample payments", () => {
	const { total, average, payments, merchants } = spending( SAMPLE_PAYMENTS, [] );
	assert.equal( total.toFixed( 2 ), "204.00" );
	assert.equal( average.toFixed( 2 ), "20.40" );
	assert.equal( payments.length, 10 );
	assert.equal( merchants.length, 5 );
} );

test( "a visitor's new merchants join at the end, and their records come first", () => {
	const add                     = ( merchant: string, amount: number ) => ( { merchant, amount, category: "", date: "" } );
	const { merchants, payments } = spending( SAMPLE_PAYMENTS, [
		add( "City Water", 38.6 ),
		add( "Noodle House", 18.9 ),
		add( "Book Nook", 5 ),
	] );
	assert.deepEqual(
		merchants.slice( 5 ).map( ( bar ) => bar.merchant ),
		[ "Book Nook", "City Water" ]
	);
	assert.equal( merchants[ 0 ].total.toFixed( 2 ), "52.70" );
	assert.equal( payments[ 0 ].merchant, "City Water" );
} );

test( "a keyword suggests the category, and a name without one gets none", () => {
	assert.equal( suggestedCategory( "Kedai KOPI Baru" ), "Food" );
	assert.equal( suggestedCategory( "City Water" ), "Utilities" );
	assert.equal( suggestedCategory( "Book Nook" ), null );
} );
