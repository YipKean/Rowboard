import assert from "node:assert/strict";
import { test } from "node:test";
import { matchLookupSuggestion, parseLookupRulesJson } from "@/lib/review/smartLookup";
import rules from "@/app/prototypes/transaction-review/categoryLookupRules.json";
import {
	createDefaultState,
	TRANSACTION_CATEGORIES_LOOKUP_ID,
	TRANSACTIONS,
} from "@/app/prototypes/transaction-review/model";

const options  = createDefaultState().lookupOptions[ TRANSACTION_CATEGORIES_LOOKUP_ID ];
const imported = parseLookupRulesJson( JSON.stringify( rules ), options, [ "merchant" ] );

function suggestedCategory( merchant: string ) {
	const match = matchLookupSuggestion(
		{ merchant },
		{ lookupId: TRANSACTION_CATEGORIES_LOOKUP_ID, ...imported.settings }
	);
	if ( match.kind !== "single" ) {
		return match.kind;
	}
	return options.find( ( option ) => option.id === match.optionId )?.label;
}

test( "category rules import cleanly and cover every starter category", () => {
	assert.equal( imported.duplicateKeywords, 0 );
	assert.deepEqual( imported.conflicts, [] );
	assert.deepEqual(
		imported.settings.rules.map( ( rule ) => options.find( ( option ) => option.id === rule.optionId )?.label ),
		options.map( ( option ) => option.label )
	);
} );

test( "category rules suggest one category for each sample merchant", () => {
	const expected: Record<string, string> = {
		"Shell Jalan Ampang": "Petrol",
		"DBKL Parking Plaza": "Parking",
		"Touch ‘n Go Parking": "Parking",
		"TGV Cinemas 1 Utama": "Entertainment",
		"Village Grocer Bangsar": "Groceries",
		"Brew & Crumb, PJ": "Food",
		"Grab Malaysia": "Ride-hailing",
		"Kedai Buku Ilham": "Shopping",
		"Petronas Jalan Gasing": "Petrol",
		"Kopi Tepi Taman": "Food",
	};
	for ( const { merchant } of TRANSACTIONS ) {
		assert.equal( suggestedCategory( merchant ), expected[ merchant ], merchant );
	}
	assert.equal( suggestedCategory( "GrabFood Bangsar" ), "Food" );
	assert.equal( suggestedCategory( "PLUS Malaysia Tol Sungai Besi" ), "Tolls" );
	assert.equal( suggestedCategory( "Unknown merchant" ), "none" );
} );
