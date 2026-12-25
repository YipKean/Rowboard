import assert from "node:assert/strict";
import { test } from "node:test";
import type { LookupOption, LookupSuggestionSettings } from "@/lib/review/types";
import {
	exportLookupRulesJson,
	matchLookupSuggestion,
	mergeLookupRules,
	normalizeMatchText,
	parseLookupRulesJson,
	previewLookupRuleImport,
} from "@/lib/review/smartLookup";

const options: LookupOption[] = [
	{ id: "restaurant-id", label: "Restaurant" },
	{ id: "petrol-id", label: "Petrol" },
];
const availableSources        = [ "merchant", "notes" ];

function settings(
	rules: LookupSuggestionSettings["rules"],
	sourceFieldIds = [ "merchant" ]
): LookupSuggestionSettings {
	return { lookupId: "transaction-categories", enabled: true, sourceFieldIds, rules };
}

test( "normalizes Unicode, punctuation, and spacing while preserving letters", () => {
	assert.equal( normalizeMatchText( "  Café—BISTRO   PJ  " ), "café bistro pj" );
	assert.equal( normalizeMatchText( "!!!" ), "" );
} );

test( "matches configured sources only and handles apostrophe abbreviations", () => {
	const result    = matchLookupSuggestion(
		{ merchant: "Payment at McDonald’s, PJ", notes: "shellfish" },
		settings(
			[
				{
					id: "restaurant-rule",
					optionId: "restaurant-id",
					keywords: [ "mcd", "bistro", "cafe" ],
					match: "contains",
				},
				{ id: "petrol-rule", optionId: "petrol-id", keywords: [ "shell" ], match: "contains" },
			],
			[ "merchant" ]
		)
	);
	assert.equal( result.kind, "single" );
	if ( result.kind === "single" ) {
		assert.equal( result.optionId, "restaurant-id" );
		assert.equal( result.term, "mcd" );
	}
	const ignored   = matchLookupSuggestion(
		{ merchant: "McDonald’s", notes: "Cafe receipt" },
		settings( [
			{ id: "restaurant-rule", optionId: "restaurant-id", keywords: [ "cafe" ], match: "contains" },
		] )
	);
	assert.equal( ignored.kind, "none" );
	const wholeWord = matchLookupSuggestion(
		{ merchant: "Shellfish Cafe" },
		settings( [ { id: "petrol-rule", optionId: "petrol-id", keywords: [ "shell" ], match: "contains" } ] )
	);
	assert.equal( wholeWord.kind, "none" );
} );

test( "returns no match, one option, and ambiguity without picking a winner", () => {
	const rules = [
		{
			id: "restaurant-rule",
			optionId: "restaurant-id",
			keywords: [ "bistro", "cafe" ],
			match: "contains" as const,
		},
		{ id: "petrol-rule", optionId: "petrol-id", keywords: [ "petronas" ], match: "contains" as const },
	];
	assert.equal( matchLookupSuggestion( { merchant: "Book shop" }, settings( rules ) ).kind, "none" );
	assert.equal( matchLookupSuggestion( { merchant: "The Cafe" }, settings( rules ) ).kind, "single" );
	assert.equal( matchLookupSuggestion( { merchant: "Cafe Petronas" }, settings( rules ) ).kind, "multiple" );
} );

test( "disabled matching ignores a known match without changing its fingerprint", () => {
	const sources         = { merchant: "The Cafe" };
	const enabledSettings = settings( [
		{ id: "restaurant-rule", optionId: "restaurant-id", keywords: [ "cafe" ], match: "contains" },
	] );
	const enabled         = matchLookupSuggestion( sources, enabledSettings );
	const disabled        = matchLookupSuggestion( sources, { ...enabledSettings, enabled: false } );

	assert.equal( enabled.kind, "single" );
	assert.equal( disabled.kind, "none" );
	assert.equal( disabled.fingerprint, enabled.fingerprint );
} );

test( "imports, exports, aliases, duplicates, and rejects unsafe references", () => {
	const parsed        = parseLookupRulesJson(
		JSON.stringify( {
			version: 1,
			sourceFields: [ "merchant" ],
			rules: [ { category: "Restaurant", keywords: [ " cafe ", "CAFE" ], match: "contains" } ],
		} ),
		options,
		availableSources
	);
	assert.equal( parsed.duplicateKeywords, 1 );
	assert.deepEqual( parsed.settings.rules[ 0 ].keywords, [ "cafe" ] );
	assert.equal( parsed.conflicts.length, 0 );
	const configuration = settings( parsed.settings.rules );
	assert.deepEqual( JSON.parse( exportLookupRulesJson( configuration, options ) ), {
		version: 1,
		sourceFields: [ "merchant" ],
		rules: [ { option: "Restaurant", keywords: [ "cafe" ], match: "contains" } ],
	} );
	assert.throws( () => parseLookupRulesJson( "{", options, availableSources ), /valid JSON/i );
	assert.throws(
		() =>
			parseLookupRulesJson(
				JSON.stringify( { version: 1, sourceFields: [ "missing" ], rules: [] } ),
				options,
				availableSources
			),
		/Unknown source field/
	);
	assert.throws(
		() =>
			parseLookupRulesJson(
				JSON.stringify( {
					version: 1,
					sourceFields: [ "merchant" ],
					rules: [ { option: "Unknown", keywords: [ "x" ], match: "contains" } ],
				} ),
				options,
				availableSources
			),
		/unknown option/i
	);
	assert.throws(
		() =>
			parseLookupRulesJson(
				JSON.stringify( {
					version: 1,
					sourceFields: [ "merchant" ],
					rules: [ { option: "Restaurant", keywords: [ "!!!" ], match: "contains" } ],
				} ),
				options,
				availableSources
			),
		/no letters or numbers/i
	);
} );

test( "reports cross-option conflicts and merges without duplicate normalized terms", () => {
	const parsed   = parseLookupRulesJson(
		JSON.stringify( {
			version: 1,
			sourceFields: [ "merchant" ],
			rules: [
				{ option: "Restaurant", keywords: [ "cafe" ], match: "contains" },
				{ option: "Petrol", keywords: [ "cafe", "shell" ], match: "contains" },
			],
		} ),
		options,
		availableSources
	);
	assert.deepEqual( parsed.conflicts, [ "Restaurant|Petrol" ] );
	const current  = settings( [
		{ id: "restaurant-rule", optionId: "restaurant-id", keywords: [ "Cafe" ], match: "contains" },
	] );
	const merged   = mergeLookupRules( current, parsed.settings, "merge" );
	assert.deepEqual( merged.rules[ 0 ].keywords, [ "Cafe" ] );
	assert.deepEqual( mergeLookupRules( current, parsed.settings, "replace" ).rules, parsed.settings.rules );
	const conflict = matchLookupSuggestion( { merchant: "cafe" }, merged );
	assert.equal( conflict.kind, "multiple" );
} );

test( "previews merge and replace effects against current rules", () => {
	const current  = settings( [
		{ id: "restaurant-rule", optionId: "restaurant-id", keywords: [ "Cafe" ], match: "contains" },
	] );
	const imported = parseLookupRulesJson(
		JSON.stringify( {
			version: 1,
			sourceFields: [ "merchant" ],
			rules: [ { option: "Petrol", keywords: [ "cafe" ], match: "contains" } ],
		} ),
		options,
		availableSources
	);
	const preview  = previewLookupRuleImport( current, imported, options );
	assert.deepEqual( preview.merge.conflicts, [ "Restaurant|Petrol" ] );
	assert.equal( preview.merge.newKeywords, 1 );
	assert.equal( preview.merge.existingKeywords, 0 );
	assert.equal( preview.merge.keywordCount, 2 );
	assert.deepEqual( preview.replace.conflicts, [] );
	assert.equal( preview.replace.currentKeywordsRemoved, 1 );
	assert.deepEqual( current.rules[ 0 ].keywords, [ "Cafe" ] );

	const sameOptionImport  = parseLookupRulesJson(
		JSON.stringify( {
			version: 1,
			sourceFields: [ "merchant" ],
			rules: [ { option: "Restaurant", keywords: [ "cafe", "CAFE" ], match: "contains" } ],
		} ),
		options,
		availableSources
	);
	const sameOptionPreview = previewLookupRuleImport( current, sameOptionImport, options );
	assert.equal( sameOptionPreview.imported.duplicateKeywords, 1 );
	assert.equal( sameOptionPreview.merge.newKeywords, 0 );
	assert.equal( sameOptionPreview.merge.existingKeywords, 1 );
	assert.equal( sameOptionPreview.merge.duplicateKeywordsRemoved, 2 );
	assert.equal( sameOptionPreview.merge.keywordCount, 1 );
} );

// Golden fixture: pins the matcher's exact output so a faster implementation cannot drift.
const goldenRules: LookupSuggestionSettings["rules"] = [
	{
		id: "r-food",
		optionId: "o-food",
		match: "contains",
		keywords: [ "mcd", "Café", "family mart", "RM12.50", "  ", "burger-king", "Ｆａｍｉｌｙ" ],
	},
	{ id: "r-fuel", optionId: "o-fuel", match: "contains", keywords: [ "!!!", "SHELL", "pet" ] },
	{ id: "r-shop", optionId: "o-shop", match: "contains", keywords: [ "mart", "café" ] },
	{ id: "r-food-2", optionId: "o-food", match: "contains", keywords: [ "tesco", "mc d", "mcdo" ] },
	{ id: "r-misc", optionId: "o-misc", match: "contains", keywords: [ "12", "true", "日本語", "tn" ] },
];
const goldenRulesJson                                =
	'[["r-food","o-food",["mcd","Café","family mart","RM12.50","  ","burger-king","Ｆａｍｉｌｙ"]],["r-fuel","o-fuel",["!!!","SHELL","pet"]],["r-shop","o-shop",["mart","café"]],["r-food-2","o-food",["tesco","mc d","mcdo"]],["r-misc","o-misc",["12","true","日本語","tn"]]]';

function goldenSettings( enabled = true ): LookupSuggestionSettings {
	return { lookupId: "l", enabled, sourceFieldIds: [ "merchant", "notes" ], rules: goldenRules };
}

function goldenFingerprint( merchant: string, notes: string ) {
	return `{"sourceFieldIds":["merchant","notes"],"sources":[["merchant",${ merchant }],["notes",${ notes }]],"rules":${ goldenRulesJson }}`;
}

type GoldenCase = {
	sources: Record<string, unknown>;
	expected:
		| { kind: "none" }
		| { kind: "single"; optionId: string; ruleId: string; term: string }
		| { kind: "multiple"; optionIds: string[]; terms: string[] };
	merchant?: string;
	notes?: string;
};

const none                      = { kind: "none" } as const;
const goldenCases: GoldenCase[] = [
	{
		sources: { merchant: "McDonald’s PJ" },
		merchant: '"McDonald’s PJ"',
		expected: { kind: "single", optionId: "o-food", ruleId: "r-food", term: "mcd" },
	},
	{
		sources: { merchant: "McDonald's" },
		merchant: '"McDonald\'s"',
		expected: { kind: "single", optionId: "o-food", ruleId: "r-food", term: "mcd" },
	},
	{
		sources: { merchant: "Mc'Donalds" },
		merchant: '"Mc\'Donalds"',
		expected: { kind: "single", optionId: "o-food", ruleId: "r-food", term: "mcd" },
	},
	{ sources: { merchant: "mcdonald" }, merchant: '"mcdonald"', expected: none },
	{
		sources: { merchant: "Ｆａｍｉｌｙ Mart" },
		merchant: '"Ｆａｍｉｌｙ Mart"',
		expected: { kind: "multiple", optionIds: [ "o-food", "o-shop" ], terms: [ "family mart", "mart" ] },
	},
	{
		sources: { merchant: "Ｆａｍｉｌｙ" },
		merchant: '"Ｆａｍｉｌｙ"',
		expected: { kind: "single", optionId: "o-food", ruleId: "r-food", term: "Ｆａｍｉｌｙ" },
	},
	{
		sources: { merchant: "Family" },
		merchant: '"Family"',
		expected: { kind: "single", optionId: "o-food", ruleId: "r-food", term: "Ｆａｍｉｌｙ" },
	},
	{
		sources: { merchant: "CAFÉ" },
		merchant: '"CAFÉ"',
		expected: { kind: "multiple", optionIds: [ "o-food", "o-shop" ], terms: [ "Café", "café" ] },
	},
	{ sources: { merchant: "Cafe" }, merchant: '"Cafe"', expected: none },
	{
		sources: { merchant: "Paid RM12.50 to x" },
		merchant: '"Paid RM12.50 to x"',
		expected: { kind: "single", optionId: "o-food", ruleId: "r-food", term: "RM12.50" },
	},
	{
		sources: { merchant: "Burger King" },
		merchant: '"Burger King"',
		expected: { kind: "single", optionId: "o-food", ruleId: "r-food", term: "burger-king" },
	},
	{ sources: {}, merchant: '""', expected: none },
	{ sources: { merchant: null }, merchant: '""', expected: none },
	{ sources: { merchant: undefined, notes: "" }, merchant: '""', expected: none },
	{ sources: { merchant: "   " }, merchant: '"   "', expected: none },
	{ sources: { merchant: {} }, merchant: "{}", expected: none },
	{
		sources: { merchant: 12 },
		merchant: "12",
		expected: { kind: "single", optionId: "o-misc", ruleId: "r-misc", term: "12" },
	},
	{
		sources: { merchant: true },
		merchant: "true",
		expected: { kind: "single", optionId: "o-misc", ruleId: "r-misc", term: "true" },
	},
	{
		sources: { merchant: "x", notes: "Shell station" },
		merchant: '"x"',
		notes: '"Shell station"',
		expected: { kind: "single", optionId: "o-fuel", ruleId: "r-fuel", term: "SHELL" },
	},
	{
		sources: { merchant: "Pet's Place" },
		merchant: '"Pet\'s Place"',
		expected: { kind: "single", optionId: "o-fuel", ruleId: "r-fuel", term: "pet" },
	},
	{ sources: { merchant: "Pets Place" }, merchant: '"Pets Place"', expected: none },
	{
		sources: { merchant: "Pete’s" },
		merchant: '"Pete’s"',
		expected: { kind: "single", optionId: "o-fuel", ruleId: "r-fuel", term: "pet" },
	},
	{
		sources: { merchant: "pe't" },
		merchant: '"pe\'t"',
		expected: { kind: "single", optionId: "o-fuel", ruleId: "r-fuel", term: "pet" },
	},
	{
		sources: { merchant: "日本語店's" },
		merchant: '"日本語店\'s"',
		expected: { kind: "single", optionId: "o-misc", ruleId: "r-misc", term: "日本語" },
	},
	{
		sources: { merchant: "TN's" },
		merchant: '"TN\'s"',
		expected: { kind: "single", optionId: "o-misc", ruleId: "r-misc", term: "tn" },
	},
	{
		sources: { merchant: "Tesco Mart" },
		merchant: '"Tesco Mart"',
		expected: { kind: "multiple", optionIds: [ "o-shop", "o-food" ], terms: [ "mart", "tesco" ] },
	},
	{
		sources: { merchant: "Tesco", notes: "Shell Mart" },
		merchant: '"Tesco"',
		notes: '"Shell Mart"',
		expected: {
			kind: "multiple",
			optionIds: [ "o-fuel", "o-shop", "o-food" ],
			terms: [ "SHELL", "mart", "tesco" ],
		},
	},
	{
		sources: { merchant: "McDonald’s", notes: "Family Mart", other: "Shell" },
		merchant: '"McDonald’s"',
		notes: '"Family Mart"',
		expected: { kind: "multiple", optionIds: [ "o-food", "o-shop" ], terms: [ "mcd", "mart" ] },
	},
];

test( "matcher output is pinned over a varied fixture", () => {
	for ( const item of goldenCases ) {
		assert.deepEqual(
			matchLookupSuggestion( item.sources, goldenSettings() ),
			{ ...item.expected, fingerprint: goldenFingerprint( item.merchant ?? '""', item.notes ?? '""' ) },
			JSON.stringify( item.sources )
		);
	}
} );

test( "matcher pins one complete fingerprint literally and ignores disabled settings", () => {
	assert.deepEqual( matchLookupSuggestion( {}, goldenSettings( false ) ), {
		kind: "none",
		fingerprint:
			'{"sourceFieldIds":["merchant","notes"],"sources":[["merchant",""],["notes",""]],"rules":[["r-food","o-food",["mcd","Café","family mart","RM12.50","  ","burger-king","Ｆａｍｉｌｙ"]],["r-fuel","o-fuel",["!!!","SHELL","pet"]],["r-shop","o-shop",["mart","café"]],["r-food-2","o-food",["tesco","mc d","mcdo"]],["r-misc","o-misc",["12","true","日本語","tn"]]]}',
	} );
	const disabled = matchLookupSuggestion( { merchant: "Shell" }, goldenSettings( false ) );
	assert.equal( disabled.kind, "none" );
	assert.equal(
		disabled.fingerprint,
		matchLookupSuggestion( { merchant: "Shell" }, goldenSettings() ).fingerprint
	);
} );

test( "matcher gives the same answer for a reused settings object and after its rules change", () => {
	const reused  = goldenSettings();
	const first   = matchLookupSuggestion( { merchant: "Shell" }, reused );
	const second  = matchLookupSuggestion( { merchant: "Shell" }, reused );
	const changed = {
		...reused,
		rules: reused.rules.map( ( rule ) =>
			rule.id === "r-fuel" ? { ...rule, keywords: [ "petronas" ] } : rule
		),
	};
	assert.deepEqual( second, first );
	assert.equal( first.kind, "single" );
	assert.equal( matchLookupSuggestion( { merchant: "Shell" }, changed ).kind, "none" );
} );
