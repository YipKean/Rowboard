import assert from "node:assert/strict";
import { test } from "node:test";
import { assertPagedSession } from "../../support/sessionConformance";
import { createSpendingProvider } from "@/features/demo/demoProvider";
import { spendingRecords, spendingSchema } from "@/features/demo/spendingDemo";
import { DEMO_MESSAGE_ID, demoMessage } from "@/lib/demo/demoMessage";
import { displayValue } from "@/features/dashboard/model/tableRecords";
import { activateFormats } from "@/lib/messageFormats/apply";
import { saveFormat } from "@/lib/messageFormats/changes";
import { EMPTY_FORMATS, type FormatDocument, type MessageFormat } from "@/lib/messageFormats/document";
import { createFormatDesk } from "@/lib/messageFormats/recentMessages";

const DAY = 86_400_000;
test( "the spending demo conforms to the paged dataset session contract", () =>
	assertPagedSession( { ...spendingSchema, id: "demo-spending" }, () =>
		createSpendingProvider().datasets.spending.createSession()
	) );

test( "the spending demo always has money in and out within the past 30 days", () => {
	const records = spendingRecords();
	const recent  = records.filter( ( record ) => Date.now() - Date.parse( String( record.paidAt ) ) < 29 * DAY );
	assert.deepEqual( [ ...new Set( recent.map( ( record ) => record.direction ) ) ].sort(), [ "In", "Out" ] );
	assert.equal( new Set( records.map( ( record ) => record.id ) ).size, records.length );
} );

test( "a payment that the visitor's format reads comes first in the table", () => {
	const desk   = createFormatDesk();
	const format = {
		id: "own",
		wording: "You paid RM{amount} at {merchant}.",
		direction: "debit",
		from: { packageName: null },
	} as MessageFormat;
	const saved  = saveFormat( { format, group: { id: "g", name: "My formats" }, types: {}, isNew: true } )(
		EMPTY_FORMATS
	);
	desk.add( [ demoMessage() ], [] );
	assert.equal( spendingRecords( desk ).length, spendingRecords().length );

	desk.use( activateFormats( saved as FormatDocument ) );
	const [ first, ...rest ] = spendingRecords( desk );
	assert.deepEqual(
		{ ...first, paidAt: null },
		{
			id: DEMO_MESSAGE_ID,
			paidAt: null,
			merchant: "Kopi Corner",
			amount: 14.9,
			direction: "Out",
			currency: "MYR",
		}
	);
	assert.equal( rest.length, spendingRecords().length );
} );

test( "the demo's amounts keep two decimals, and other numbers stay as they were", () => {
	const amount = spendingSchema.fields.find( ( { id } ) => id === "amount" )!;
	assert.equal( displayValue( 8.5, amount ), "8.50" );
	assert.equal( displayValue( 4200, amount ), "4,200.00" );
	assert.equal( displayValue( 8.5, { ...amount, format: "decimal" } ), "8.5" );
	assert.equal( displayValue( 8.5, { ...amount, format: undefined } ), "8.5" );
	assert.equal( displayValue( 8.5, { ...amount, format: "integer" } ), "9" );
} );
