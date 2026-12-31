import { formatCurrency } from "@/lib/i18n/format";
import assert from "node:assert/strict";
import { test } from "node:test";
import { notificationSchema } from "@/features/notifications/notificationSchema";
import { chartDatasetFor, chartRecordsFor } from "@/features/dashboard/model/chartDataset";
import { calculateSummaryCard, checkSummaryCard, type SummaryCard } from "@/lib/cards/summaryCards";
import { measureRecords } from "@/lib/charts/chartCalculations";
import { isDatasetDefinition } from "@/lib/datasets/contracts";

const dataset           = { ...notificationSchema, id: "live" };
const review            = {
	lookups: [],
	getReviewStatus: () => undefined,
	resolve: () => ( { value: null, status: "none" as const } ),
};
const chart             = chartDatasetFor( dataset, [], review );
const receipts          = [
	{ receiptId: "one", processedAmount: 80, direction: "debit", currency: "MYR" },
	{ receiptId: "two", processedAmount: 45, direction: "credit", currency: "MYR" },
];
const mapped            = chartRecordsFor( dataset, chart, receipts, [], review );
const card: SummaryCard = {
	id: "a",
	name: "Spent",
	datasetId: "live",
	money: "out",
	measure: { calc: "sum", fieldId: "processedAmount" },
	filters: [],
};

test( "the declared schema rejects missing or unusable money references", () => {
	const declared = dataset;
	assert.ok( isDatasetDefinition( declared ) );
	for ( const patch of [
		{ direction: { ...dataset.money.direction, in: "debit" } },
		{ currencyFieldId: "receivedAt" },
		{ amountFieldIds: [ "gone" ] },
		{ amountFieldIds: [ "postedAt" ] },
	] ) {
		assert.equal( isDatasetDefinition( { ...declared, money: { ...dataset.money, ...patch } } ), false );
	}
} );

test( "gross paid remains 80 after a 45 credit and raw charts still sum to 125", () => {
	assert.equal( checkSummaryCard( card, chart ).ok, true );
	assert.equal( checkSummaryCard( { ...card, money: undefined }, chart ).ok, false );
	for ( const amount of [ 80, -80 ] ) {
		const rows = mapped.map( ( row, i ) =>
			i ? row : { ...row, values: { ...row.values, processedAmount: amount } }
		);
		for ( const [ money, total ] of [
			[ "out", "80.00" ],
			[ "in", "45.00" ],
			[ "net", "-35.00" ],
		] as const ) {
			assert.equal( calculateSummaryCard( rows, { ...card, money }, chart ).value, total );
		}
		assert.equal(
			calculateSummaryCard(
				rows,
				{ ...card, money: "net", measure: { calc: "average", fieldId: "processedAmount" } },
				chart
			).value,
			"-17.50"
		);
		assert.equal(
			calculateSummaryCard( rows, { ...card, money: undefined, measure: { calc: "count" } }, chart )
				.value,
			2
		);
	}
	assert.equal( measureRecords( mapped, card.measure ).value, 125 );
} );

test( "unknown codes are excluded, empty outflow keeps a single known currency, and duplicates count by ID", () => {
	const creditOnly = calculateSummaryCard( mapped.slice( 1 ), card, chart );
	assert.deepEqual( [ creditOnly.value, creditOnly.currency ], [ 0, "MYR" ] );
	const unknown    = calculateSummaryCard(
		[ { id: "bad", values: { ...mapped[ 0 ].values, currency: "ZZZ" } } ],
		card,
		chart
	);
	assert.deepEqual( [ unknown.value, unknown.unknownCurrencyCount ], [ null, 1 ] );
	assert.equal(
		calculateSummaryCard( [ mapped[ 0 ], { ...mapped[ 0 ], id: "another" } ], card, chart ).value,
		"160.00"
	);
} );

test( "currency formatting rounds both signs at the currency precision and suppresses negative zero", () => {
	assert.match( formatCurrency( 1.005, "MYR" ), /^RM\s*1\.01$/ );
	assert.match( formatCurrency( -0.005, "MYR" ), /^-RM\s*0\.01$/ );
	assert.match( formatCurrency( -0.004, "MYR" ), /^RM\s*0\.00$/ );
	assert.equal( formatCurrency( -0, "MYR" ), formatCurrency( 0, "MYR" ) );
	assert.match( formatCurrency( -1.5, "JPY" ), /^-\D+2$/ );
	assert.equal( formatCurrency( -0.4, "JPY" ), formatCurrency( 0, "JPY" ) );
	assert.match( formatCurrency( -1.2345, "KWD" ), /^-KWD\s*1\.235$/ );
	assert.equal( formatCurrency( -0.0004, "KWD" ), formatCurrency( 0, "KWD" ) );
	assert.match( formatCurrency( 1e307, "MYR" ), /^RM\s*10(?:,000){102}\.00$/ );
} );
