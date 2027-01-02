import assert from "node:assert/strict";
import { test } from "node:test";
import { DEMO_APP, demoMessage, demoPayment, demoPayments } from "@/lib/demo/demoMessage";
import { activateFormats, NO_FORMATS } from "@/lib/messageFormats/apply";
import { createFormatDesk } from "@/lib/messageFormats/recentMessages";
import { saveFormat } from "@/lib/messageFormats/changes";
import { EMPTY_FORMATS, type FormatDocument, type MessageFormat } from "@/lib/messageFormats/document";

const message = demoMessage( Date.parse( "2027-01-01T12:00:00Z" ) );

function withWording( wording: string, changes: Partial<MessageFormat> = {} ) {
	const format = {
		id: "own",
		wording,
		direction: "debit",
		currency: null,
		merchant: null,
		from: { packageName: null },
		...changes,
	} as MessageFormat;
	const saved  = saveFormat( { format, group: { id: "g", name: "My formats" }, types: {}, isNew: true } )(
		EMPTY_FORMATS
	);
	assert.notEqual( typeof saved, "string", String( saved ) );
	return activateFormats( saved as FormatDocument );
}

test( "the tour's wording turns the message into a payment", () => {
	assert.deepEqual( demoPayment( message, withWording( "You paid RM{amount} at {merchant}." ) ), {
		id: "demo-bank-message",
		receivedAt: "2027-01-01T11:59:00.000Z",
		amount: "14.90",
		currency: "MYR",
		direction: "debit",
		merchant: "Kopi Corner",
		values: {},
	} );
} );

test( "no format, another wording or another app leaves it unread", () => {
	assert.equal( demoPayment( message, NO_FORMATS ), null );
	assert.equal( demoPayment( message, withWording( "You sent RM{amount} to {merchant}." ) ), null );
	assert.equal( demoPayment( message, withWording( "You paid RM14.90 at {merchant}." ) ), null );
	assert.equal(
		demoPayment(
			message,
			withWording( "You paid RM{amount} at {merchant}.", {
				from: { packageName: "other.bank" },
			} as never )
		),
		null
	);
} );

test( "a demo table gets the payment once a format reads it, and no other source's message", () => {
	const desk = createFormatDesk();
	desk.use( withWording( "You paid RM{amount} at {merchant}." ) );
	desk.add( [ { ...message, id: "real", sourceId: "notification-receiver" } ], [] );
	assert.deepEqual( demoPayments( desk ), [] );
	desk.add( [ message ], [ DEMO_APP ] );
	assert.deepEqual(
		demoPayments( desk ).map( ( { id, merchant } ) => [ id, merchant ] ),
		[ [ "demo-bank-message", "Kopi Corner" ] ]
	);
	desk.use( NO_FORMATS );
	assert.deepEqual( demoPayments( desk ), [] );
} );
