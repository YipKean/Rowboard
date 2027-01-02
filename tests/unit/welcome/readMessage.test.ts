import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessage } from "@/features/welcome/readMessage";
import { EXAMPLES } from "@/features/welcome/samples";

test( "every example on the page is read, and cut where its fields are", () => {
	for ( const { id, format, message } of EXAMPLES ) {
		const reading = readMessage( format, message );
		assert.equal( reading.result, "read", id );
		if ( reading.result === "read" ) {
			assert.equal( reading.pieces.map( ( piece ) => piece.text ).join( "" ), message );
			assert.deepEqual(
				reading.pieces.filter( ( piece ) => piece.field ).map( ( piece ) => piece.text ),
				reading.fields.map( ( field ) => field.value )
			);
		}
	}
} );

test( "the payment goes to the chart only with both an amount and a merchant", () => {
	const payment = readMessage( EXAMPLES[ 0 ].format, EXAMPLES[ 0 ].message );
	assert.deepEqual( payment.result === "read" && payment.payment, {
		merchant: "Noodle House",
		amount: 18.9,
	} );
	const parcel  = readMessage( EXAMPLES[ 2 ].format, EXAMPLES[ 2 ].message );
	assert.equal( parcel.result === "read" && parcel.payment, null );
} );

test( "an amount keeps its thousands, and one without a currency is in ringgit", () => {
	const large = readMessage( "Paid RM{amount} at {merchant}", "paid rm1,234.50 at Shop" );
	assert.deepEqual( large.result === "read" && large.payment, { merchant: "Shop", amount: 1234.5 } );
	assert.equal( readMessage( "Paid {amount} at {merchant}", "Paid 5 at Shop" ).result, "read" );
} );

test( "says what is wrong with a format, or that the message doesn't fit", () => {
	assert.deepEqual( readMessage( "", "Paid RM5" ), { result: "problem", problem: "empty" } );
	assert.deepEqual( readMessage( "Paid RM{amount", "Paid RM5" ), { result: "problem", problem: "bracket" } );
	assert.deepEqual( readMessage( "Paid something", "Paid something" ), {
		result: "problem",
		problem: "noField",
	} );
	assert.deepEqual( readMessage( "Paid RM{amount} at {merchant}", "Hello" ), { result: "noFit" } );
} );
