import { formatCurrency } from "@/lib/i18n/format";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
	calculateSummaryCard,
	checkSummaryCard,
	checkSummaryCardShape,
	moneyEligibleFieldIds,
	type SummaryCard,
} from "@/lib/cards/summaryCards";
import type { ChartDataset, ChartRecord } from "@/lib/charts/chartTypes";

const dataset: ChartDataset = {
	id: "notifications",
	label: "Notifications",
	fields: [
		{ id: "processedAmount", label: "Parsed amount", type: "number" },
		{ id: "amount", label: "Display amount", type: "text" },
		{ id: "direction", label: "Direction", type: "text" },
		{ id: "currency", label: "Currency", type: "text" },
		{ id: "score", label: "Score", type: "number" },
	],
	filterFields: [ { id: "category", label: "Category", type: "lookup", options: [ "Food", "Transfer" ] } ],
	money: {
		amountFieldIds: [ "processedAmount", "amount" ],
		direction: { fieldId: "direction", out: "debit", in: "credit" },
		currencyFieldId: "currency",
	},
};

function record( id: string, values: ChartRecord["values"] ): ChartRecord {
	return { id, values };
}

const base: SummaryCard = {
	id: "total",
	name: "Total spent",
	datasetId: "notifications",
	measure: { calc: "sum", fieldId: "processedAmount" },
	money: "out",
	filters: [],
};

test( "card shape normalizes choices and contextual check allows parsed declared amounts", () => {
	assert.deepEqual( checkSummaryCardShape( { ...base, name: " Total spent " } ), {
		ok: true,
		card: { ...base, name: "Total spent" },
	} );
	const reviewFields = [ { id: "review-amount", type: "number", parseFrom: "amount" } ];
	assert.deepEqual( moneyEligibleFieldIds( dataset, reviewFields ), [ "processedAmount", "review-amount" ] );
	assert.equal(
		checkSummaryCard(
			{ ...base, measure: { calc: "sum", fieldId: "review-amount" } },
			dataset,
			reviewFields
		).ok,
		true
	);
	assert.equal(
		checkSummaryCard( { ...base, measure: { calc: "sum", fieldId: "score" } }, dataset ).ok,
		false
	);
} );

test( "money summaries keep paid amounts separate from credits and currency", () => {
	const records = [
		record( "a", { processedAmount: 80, direction: "debit", currency: "MYR", category: "Food" } ),
		record( "b", { processedAmount: 45, direction: "credit", currency: "MYR", category: "Food" } ),
		record( "c", { processedAmount: 20, direction: "debit", currency: "SGD", category: "Food" } ),
		record( "d", { processedAmount: 10, direction: "debit", currency: "SGD", category: "Food" } ),
		record( "e", { processedAmount: 9, direction: "unknown", currency: "MYR", category: "Food" } ),
		record( "f", { processedAmount: null, direction: "debit", currency: "MYR", category: "Food" } ),
		record( "g", { processedAmount: 3, direction: "debit", currency: "bad", category: "Food" } ),
	];
	const out     = calculateSummaryCard( records, base, dataset );
	assert.equal( out.value, "30.00" );
	assert.equal( out.currency, "SGD" );
	assert.deepEqual( out.otherCurrencies, [ { currency: "MYR", value: "80.00", count: 1 } ] );
	assert.equal( out.missingAmountCount, 1 );
	assert.equal( out.unknownDirectionCount, 1 );
	assert.equal( out.unknownCurrencyCount, 1 );
	const net     = calculateSummaryCard( records, { ...base, money: "net" }, dataset );
	assert.equal( net.value, "-35.00" );
	assert.equal( net.currency, "MYR" );
} );

test( "sum and average report missing numbers without mutating values", () => {
	const records = [ record( "a", { score: 0 } ), record( "b", { score: null } ), record( "c", { score: 4 } ) ];
	const card    = { ...base, measure: { calc: "average" as const, fieldId: "score" }, money: undefined };
	assert.deepEqual( calculateSummaryCard( records, card, dataset ), {
		count: 3,
		usableCount: 2,
		value: 2,
		otherCurrencies: [],
		missingAmountCount: 1,
		unknownDirectionCount: 0,
		missingCurrencyCount: 0,
		unknownCurrencyCount: 0,
	} );
	assert.deepEqual( records[ 0 ].values, { score: 0 } );
} );

test( "empty and malformed money metadata remain explicit", () => {
	assert.equal( calculateSummaryCard( [], base, dataset ).value, 0 );
	assert.equal( checkSummaryCardShape( { ...base, money: "income" } ).ok, false );
	assert.equal(
		checkSummaryCard(
			{ ...base, filters: [ { fieldId: "category", operator: "in", values: [ "Gone" ] } ] },
			dataset
		).ok,
		false
	);
} );

function moneyRecords( amounts: readonly number[], currency: string ) {
	return amounts.map( ( processedAmount, i ) =>
		record( currency + i, { processedAmount, currency, direction: "debit" } )
	);
}

const average: SummaryCard = { ...base, measure: { calc: "average", fieldId: "processedAmount" } };

for ( const [ currency, digits ] of [
	[ "MYR", 2 ],
	[ "KWD", 3 ],
] as const ) {
	test( `signed ${ currency } averages round every adjacent minor-unit pair in one major unit`, () => {
		const units = 10 ** digits;
		for ( let minor = units; minor < 2 * units; minor++ ) {
			const rows    = moneyRecords( [ minor / units, ( minor + 1 ) / units ], currency );
			const rounded = ( minor + 1 ) / units;
			for ( const [ money, sign ] of [
				[ "out", 1 ],
				[ "net", -1 ],
			] as const ) {
				const { value } = calculateSummaryCard( rows, { ...average, money }, dataset );
				assert.notEqual( value, null );
				assert.equal(
					formatCurrency( value!, currency ),
					formatCurrency( sign * rounded, currency ),
					`${ minor }, ${ money }`
				);
			}
		}
	} );
}

test( "rounding happens after the sum and covers secondary currencies, whole yen and negative zero", () => {
	const subCent = moneyRecords( [ 0.004, 0.004 ], "MYR" );
	const sum     = calculateSummaryCard( subCent, base, dataset );
	assert.equal( formatCurrency( sum.value!, "MYR" ), formatCurrency( 0.01, "MYR" ) );
	const zero    = calculateSummaryCard( subCent, { ...average, money: "net" }, dataset );
	assert.equal( formatCurrency( zero.value!, "MYR" ), formatCurrency( 0, "MYR" ) );
	const mixed   = [ ...moneyRecords( [ 100, 101, 100.5 ], "JPY" ), ...moneyRecords( [ 1.003, 1.004 ], "KWD" ) ];
	const result  = calculateSummaryCard( mixed, { ...average, money: "net" }, dataset );
	assert.equal( result.currency, "JPY" );
	assert.equal( formatCurrency( result.value!, "JPY" ), formatCurrency( -101, "JPY" ) );
	assert.equal( result.otherCurrencies[ 0 ].currency, "KWD" );
	assert.equal( formatCurrency( result.otherCurrencies[ 0 ].value, "KWD" ), formatCurrency( -1.004, "KWD" ) );
} );

test( "money averages stay finite even when the intermediate sum exceeds Number.MAX_VALUE", () => {
	const rows   = moneyRecords( [ 1e308, 1e308 ], "MYR" );
	const result = calculateSummaryCard( rows, average, dataset );
	assert.equal( formatCurrency( result.value!, "MYR" ), formatCurrency( 1e308, "MYR" ) );
} );

test( "a large sum preserves cents through currency formatting", () => {
	const result = calculateSummaryCard( moneyRecords( [ 1e16, 0.01 ], "MYR" ), base, dataset );
	assert.match( formatCurrency( result.value!, "MYR" ), /^RM\s*10,000,000,000,000,000\.01$/ );
} );
