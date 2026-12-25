import assert from "node:assert/strict";
import { test } from "node:test";
import { exportLookupListJson, parseLookupListJson } from "@/lib/review/lookupListJson";
import {
	exportLookupRulesJson,
	LookupRuleError,
	MAX_RULE_JSON_LENGTH,
	MAX_RULE_KEYWORDS,
	parseLookupRulesJson,
} from "@/lib/review/smartLookup";
import { lookupOptions, MAX_LOOKUP_VALUE_LENGTH, MAX_LOOKUP_VALUES } from "@/lib/review/state";
import type { LookupDefinition } from "@/lib/review/types";

const newList = { id: "lookup-new", values: [] as string[] };

function issueOf( run: () => unknown ) {
	try {
		run();
	} catch ( error ) {
		assert.ok( error instanceof LookupRuleError );
		return error.issue;
	}
	assert.fail( "expected a LookupRuleError" );
}

test( "a list file creates its values in file order with a rule for each value that has keywords", () => {
	const parsed         = parseLookupListJson(
		JSON.stringify( {
			version: 1,
			name: " Categories ",
			rules: [
				{ option: "Food", keywords: [ "cafe", "Cafe", "shared" ], match: "contains" },
				{ category: "Fuel", keywords: [ "shell", "shared" ], match: "contains" },
				{ option: "Bills", keywords: [], match: "contains" },
			],
		} ),
		newList
	);
	const [ food, fuel ] = lookupOptions( { ...newList, name: "", values: [ "Food", "Fuel" ] } );
	assert.equal( parsed.name, "Categories" );
	assert.deepEqual( parsed.newValues, [ "Food", "Fuel", "Bills" ] );
	assert.deepEqual( parsed.imported.settings.rules, [
		{ id: `rule-${ food.id }`, optionId: food.id, keywords: [ "cafe", "shared" ], match: "contains" },
		{ id: `rule-${ fuel.id }`, optionId: fuel.id, keywords: [ "shell", "shared" ], match: "contains" },
	] );
	assert.equal( parsed.imported.duplicateKeywords, 1 );
	assert.deepEqual( parsed.imported.conflicts, [ "Food|Fuel" ] );
} );

test( "an existing value is reused ignoring case, and a field export imports without its source fields", () => {
	const lookup   = { id: "lookup-categories", name: "Categories", values: [ "Food" ] };
	const [ food ] = lookupOptions( lookup );
	const exported = exportLookupRulesJson(
		{
			lookupId: lookup.id,
			enabled: true,
			sourceFieldIds: [ "merchant" ],
			rules: [ { id: "rule-food", optionId: food.id, keywords: [ "cafe" ], match: "contains" } ],
		},
		lookupOptions( lookup )
	);
	const parsed   = parseLookupListJson( exported.replace( '"Food"', '"food"' ), lookup );
	assert.equal( parsed.name, "" );
	assert.deepEqual( parsed.newValues, [] );
	assert.equal( parsed.imported.settings.rules[ 0 ].optionId, food.id );
} );

test( "a list file is rejected for a bad name, value, repeat, size or empty rules", () => {
	const file       = ( rules: unknown[], extra: Record<string, unknown> = {} ) =>
		JSON.stringify( { version: 1, rules, ...extra } );
	const rule       = ( option: string ) => ( { option, keywords: [], match: "contains" } );
	assert.equal(
		issueOf( () => parseLookupListJson( file( [ rule( "A" ) ], { name: 7 } ), newList ) ).code,
		"invalidName"
	);
	assert.deepEqual(
		issueOf( () => parseLookupListJson( file( [ rule( "x".repeat( 41 ) ) ] ), newList ) ),
		{ code: "valueLabel", position: 1 }
	);
	assert.equal(
		issueOf( () => parseLookupListJson( file( [ rule( "Food" ), rule( "food" ) ] ), newList ) ).code,
		"repeatedOption"
	);
	assert.equal( issueOf( () => parseLookupListJson( file( [] ), newList ) ).code, "noRules" );
	const nearlyFull = { id: "lookup-full", values: Array.from( { length: 29 }, ( _, index ) => `V${ index }` ) };
	assert.equal(
		issueOf( () => parseLookupListJson( file( [ rule( "New 1" ), rule( "New 2" ) ] ), nearlyFull ) ).code,
		"valueLimit"
	);
	const tooMany    = Array.from( { length: 31 }, ( _, index ) => rule( `V${ index }` ) );
	assert.equal( issueOf( () => parseLookupListJson( file( tooMany ), newList ) ).code, "invalidRules" );
} );

test( "a list export rebuilds the same values and keywords", () => {
	const lookup    = { id: "lookup-categories", name: "Categories", values: [ "Food", "Bills" ] };
	const [ food ]  = lookupOptions( lookup );
	const withRules = {
		...lookup,
		rules: [ { id: `rule-${ food.id }`, optionId: food.id, keywords: [ "cafe" ], match: "contains" as const } ],
	};
	const parsed    = parseLookupListJson( exportLookupListJson( withRules ), { id: lookup.id, values: [] } );
	assert.equal( parsed.name, "Categories" );
	assert.deepEqual( parsed.newValues, [ "Food", "Bills" ] );
	assert.deepEqual( parsed.imported.settings.rules, withRules.rules );
} );

// Every value and keyword at its length limit, made of characters JSON escapes to six,
// as a list can become through repeated imports and edits.
function _largestList(): LookupDefinition {
	const values = Array.from( { length: MAX_LOOKUP_VALUES }, ( _, index ) =>
		`V${ index }`.padEnd( MAX_LOOKUP_VALUE_LENGTH, "\u0001" )
	);
	const list   = { id: "lookup-largest", name: "L".padEnd( 40, "\u0001" ), values };
	return {
		...list,
		rules: lookupOptions( list ).map( ( option ) => ( {
			id: `rule-${ option.id }`,
			optionId: option.id,
			keywords: Array.from( { length: MAX_RULE_KEYWORDS }, ( _, index ) =>
				`k${ index }`.padEnd( 100, "\u0001" )
			),
			match: "contains" as const,
		} ) ),
	};
}

test( "the largest valid list and field rules export within the import limit and import back", () => {
	const lookup   = _largestList();
	const listJson = exportLookupListJson( lookup );
	assert.ok( listJson.length <= MAX_RULE_JSON_LENGTH, `list export is ${ listJson.length } characters` );
	const list     = parseLookupListJson( listJson, { id: lookup.id, values: [] } );
	assert.deepEqual( list.newValues, lookup.values );
	assert.deepEqual( list.imported.settings.rules, lookup.rules );

	const sources   = Array.from( { length: 50 }, ( _, index ) => `source-field-${ index }` );
	const settings  = { lookupId: lookup.id, enabled: true, sourceFieldIds: sources, rules: lookup.rules! };
	const fieldJson = exportLookupRulesJson( settings, lookupOptions( lookup ) );
	assert.ok( fieldJson.length <= MAX_RULE_JSON_LENGTH, `field export is ${ fieldJson.length } characters` );
	assert.deepEqual(
		parseLookupRulesJson( fieldJson, lookupOptions( lookup ), sources ).settings.rules,
		lookup.rules
	);
} );

test( "a value whose name contains a pipe is not a conflict with itself", () => {
	const file = ( rules: unknown[] ) => JSON.stringify( { version: 1, rules } );
	const own  = parseLookupListJson( file( [ { option: "A|B", keywords: [ "x" ], match: "contains" } ] ), newList );
	assert.deepEqual( own.imported.conflicts, [] );
	const two  = parseLookupListJson(
		file( [
			{ option: "A|B", keywords: [ "x" ], match: "contains" },
			{ option: "C", keywords: [ "x" ], match: "contains" },
		] ),
		newList
	);
	assert.deepEqual( two.imported.conflicts, [ "A|B|C" ] );
} );
