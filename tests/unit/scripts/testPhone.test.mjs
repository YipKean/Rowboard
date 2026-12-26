import assert from "node:assert/strict";
import { test } from "node:test";
import { outcome, phoneUpload, SAMPLES } from "../../../scripts/testPhone.mjs";
import { activeReader } from "../../../src/server/notifications/classify.ts";
import { isSensitive, parseIncoming } from "../../../src/server/notifications/incoming.ts";

test( "the receiver takes every sample as an upload, and refuses only the code", () => {
	const items = SAMPLES.map( ( sample ) => parseIncoming( phoneUpload( sample ) ) );
	assert.ok( items.every( Boolean ) );
	assert.deepEqual(
		items.filter( isSensitive ).map( ( { text } ) => text ),
		[ "Your OTP is 123456" ]
	);
} );

test( "the samples show each kind of record the bank rules make", () => {
	const reader   = activeReader();
	const read     = SAMPLES.slice( 0, 5 ).map( ( sample ) => {
		const { kind, direction, amount, merchant } = reader( phoneUpload( sample ) ).processed;
		return [ kind, direction, amount, merchant ];
	} );
	assert.deepEqual( read, [
		[ "transaction", "debit", "12.50", "Test Petrol" ],
		[ "transaction", "debit", "20.50", "Test Burger" ],
		[ "transaction", "credit", "100.00", "Tan Test" ],
		[ "needs_review", null, null, null ],
		[ "non_transaction", null, null, null ],
	] );
} );

test( "an answer is read as the app reads it", () => {
	assert.equal( outcome( 200 ), "stored" );
	for ( const status of [ 302, 400, 403, 422 ] ) {
		assert.match( outcome( status, "x" ), /^x: .*drop it$/ );
	}
	for ( const status of [ 0, 429, 503 ] ) {
		assert.match( outcome( status ), /^no reason given: .*try again later$/ );
	}
} );
