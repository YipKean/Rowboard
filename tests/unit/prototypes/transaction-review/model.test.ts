import assert from "node:assert/strict";
import { test } from "node:test";
import {
	BASE_CATEGORIES,
	countUserLookups,
	createDefaultState,
	deleteCustomField,
	createLookupOptionRegistry,
	relabelLookupOptionInRegistry,
	restoreState,
	PROJECTS_LOOKUP_ID,
	MAX_LOOKUP_VALUES,
	MAX_USER_LOOKUPS,
	STORAGE_KEY,
	TRANSACTION_CATEGORIES_LOOKUP_ID,
	orderedFieldIdsForTable,
} from "@/app/prototypes/transaction-review/model";
import { MAX_PAGE_SIZE, MIN_PAGE_SIZE, tableItems } from "@/app/prototypes/transaction-review/tableLayouts";

function dailyTable( state: ReturnType<typeof createDefaultState> ) {
	return tableItems( state.viewLayouts.daily )[ 0 ];
}

// Saves written before charts held tables only, under `tables`.
function legacyLayout(
	layout: ReturnType<typeof createDefaultState>["viewLayouts"]["daily"],
	columns?: number
) {
	return {
		...( columns === undefined ? {} : { columns } ),
		tables: tableItems( layout ).map( ( table ) => {
			const legacy: Record<string, unknown> = { ...table };
			delete legacy.kind;
			return legacy;
		} ),
	};
}

test( "legacy browser data gains deterministic option IDs with suggestions off", () => {
	const current  = createDefaultState();
	const legacy   = { ...current } as Record<string, unknown>;
	delete legacy.lookupOptions;
	delete legacy.suggestionSettings;
	delete legacy.lookupAssignments;
	delete legacy.reviewStatusOverrides;
	delete legacy.viewLayouts;
	const restored = restoreState( JSON.stringify( legacy ) );
	assert.deepEqual( restored.viewLayouts, current.viewLayouts );
	assert.equal( restored.suggestionSettings[ "field-project" ], undefined );
	assert.equal( restored.suggestionSettings.category, undefined );
	assert.equal( restored.lookupOptions[ PROJECTS_LOOKUP_ID ].length, 4 );
	assert.equal(
		restored.lookupOptions[ PROJECTS_LOOKUP_ID ][ 0 ].id,
		createDefaultState().lookupOptions[ PROJECTS_LOOKUP_ID ][ 0 ].id
	);
	assert.equal( STORAGE_KEY, "general-data-dashboard.prototype.transaction-review.v1" );
} );

test( "starter lists extend old saves within limits and retain saved category IDs", () => {
	const state                      = createDefaultState();
	state.categories                 = [ ...BASE_CATEGORIES, "groceries" ];
	while ( state.categories.length < MAX_LOOKUP_VALUES - 1 ) {
		state.categories.push( `Custom ${ state.categories.length }` );
	}
	state.lookups                    = state.lookups.filter( ( { id } ) => id === PROJECTS_LOOKUP_ID );
	for ( let index = 0; index < MAX_USER_LOOKUPS; index++ ) {
		state.lookups.push( { id: `lookup-custom-${ index }`, name: `Custom ${ index }`, values: [] } );
	}
	state.lookupOptions              = createLookupOptionRegistry( state );
	state.manualOverrides            = { "tx-001": "groceries" };
	const restored                   = restoreState( JSON.stringify( state ) );
	assert.deepEqual( restored.categories, [ ...state.categories, "Tolls" ] );
	assert.deepEqual( restored.manualOverrides, state.manualOverrides );
	assert.deepEqual(
		restored.lookupOptions[ TRANSACTION_CATEGORIES_LOOKUP_ID ].slice( 0, -1 ),
		state.lookupOptions[ TRANSACTION_CATEGORIES_LOOKUP_ID ]
	);
	assert.equal( countUserLookups( restored.lookups ), MAX_USER_LOOKUPS );
	const tags                       = restored.lookups.find( ( { name } ) => name === "Transaction tags" )!;
	restored.fields.push( {
		id: "field-tags",
		label: "Tags",
		type: "multi-select",
		options: [],
		optionsFromCategories: false,
		lookupId: tags.id,
	} );
	restored.annotations[ "tx-001" ] = { "field-tags": [ "Work", "Receipt needed" ] };
	assert.ok( tags.values.includes( "Work" ) );
	assert.deepEqual( restoreState( JSON.stringify( restored ) ), restored );
} );

test( "a pre-existing Transaction tags list keeps its name, ID and values", () => {
	const state         = createDefaultState();
	const custom        = { id: "lookup-custom-tags", name: "TRANSACTION TAGS", values: [ "Existing tag" ] };
	state.lookups.splice( 1, 1, custom );
	state.lookupOptions = createLookupOptionRegistry( state );
	assert.deepEqual( restoreState( JSON.stringify( state ) ).lookups, state.lookups );
} );

test( "numeric prefixes and mobile table display settings survive restore", () => {
	const state    = createDefaultState();
	state.fields.push( {
		id: "field-distance",
		label: "Distance",
		type: "number",
		options: [],
		optionsFromCategories: false,
		prefix: "km",
	} );
	Object.assign( dailyTable( state ), {
		showDate: false,
		showAmount: false,
		amountPrefix: "",
		mobileLayout: "summary",
		mobilePinnedFields: [ "field-distance", "notes", "category" ],
	} );
	const restored = restoreState( JSON.stringify( state ) );
	assert.deepEqual( restored.fields, state.fields );
	assert.deepEqual( restored.viewLayouts, state.viewLayouts );

	const deleted = deleteCustomField( restored, "field-distance" );
	assert.deepEqual( dailyTable( deleted ).mobilePinnedFields, [ "notes", "category" ] );
	assert.deepEqual( restoreState( JSON.stringify( deleted ) ), deleted );

	const table = dailyTable( state );
	for ( const pins of [ [ "missing" ], [ "notes", "notes" ], [ "amount", "notes", "category", "reimbursable" ] ] ) {
		table.mobilePinnedFields = pins;
		assert.throws( () => restoreState( JSON.stringify( state ) ), /Invalid saved table pins/ );
	}
	delete table.mobilePinnedFields;
	for ( const [ legacy, expected ] of [
		[ "notes", [ "notes" ] ],
		[ null, [] ],
		[ "date", [] ],
	] as const ) {
		Object.assign( table, { mobilePinnedField: legacy } );
		const migrated = restoreState( JSON.stringify( state ) );
		assert.deepEqual( dailyTable( migrated ).mobilePinnedFields, expected );
	}
} );

test( "table page size is optional and restores only whole numbers from 1 to 100", () => {
	const restore = ( ...pageSize: unknown[] ) => {
		const saved = createDefaultState();
		if ( pageSize.length > 0 ) {
			Object.assign( dailyTable( saved ), { pageSize: pageSize[ 0 ] } );
		}
		return dailyTable( restoreState( JSON.stringify( saved ) ) );
	};

	assert.equal( "pageSize" in restore(), false );
	for ( const size of [ MIN_PAGE_SIZE, 50, MAX_PAGE_SIZE ] ) {
		assert.equal( restore( size ).pageSize, size );
	}
	for ( const size of [ 0, 101, 50.5, "50", null ] ) {
		assert.throws( () => restore( size ), { message: "Invalid saved table." } );
	}
} );

test( "field ordering stays per table, preserves hidden slots and validates saved references", () => {
	const state                   = createDefaultState();
	const legacy                  = { ...state } as Record<string, unknown>;
	delete legacy.fieldOrder;
	assert.deepEqual( restoreState( JSON.stringify( legacy ) ).fieldOrder, {} );
	state.fieldOrder.daily        = [ "notes", "category", "reimbursable" ];
	state.visibility.daily        = [ "reimbursable" ];
	assert.deepEqual( orderedFieldIdsForTable( state, "daily" ), [ "notes", "category", "reimbursable" ] );
	assert.deepEqual( orderedFieldIdsForTable( state, "monthly" ), [ "category", "reimbursable", "notes" ] );
	assert.deepEqual( restoreState( JSON.stringify( state ) ), state );
	state.fields.push( {
		id: "field-custom",
		label: "Custom",
		type: "text",
		options: [],
		optionsFromCategories: false,
	} );
	assert.deepEqual( orderedFieldIdsForTable( state, "daily" ), [
		"notes",
		"category",
		"reimbursable",
		"field-custom",
	] );
	state.fieldOrder.daily.push( "field-custom" );
	state.annotations[ "tx-001" ] = { "field-custom": "Keep until deleted", notes: "Keep this" };
	assert.deepEqual( restoreState( JSON.stringify( state ) ), state );
	const deleted                 = deleteCustomField( state, "field-custom" );
	assert.deepEqual( deleted.fieldOrder.daily, [ "notes", "category", "reimbursable" ] );
	assert.equal( deleted.annotations[ "tx-001" ].notes, "Keep this" );
	assert.deepEqual( restoreState( JSON.stringify( deleted ) ), deleted );
	for ( const fieldOrder of [
		{ daily: [ "notes", "notes" ] },
		{ daily: [ "missing" ] },
		{ missingTable: [ "notes" ] },
		{ daily: "notes" },
	] ) {
		assert.throws( () => restoreState( JSON.stringify( { ...state, fieldOrder } ) ) );
	}
} );

test( "option registry keeps IDs on append and in-place label changes", () => {
	const state       = createDefaultState();
	const previous    = state.lookupOptions;
	const relabeled   = relabelLookupOptionInRegistry(
		previous,
		"transaction-categories",
		previous[ "transaction-categories" ][ 0 ].id,
		"Meals"
	);
	const renamed     = createLookupOptionRegistry(
		{ categories: [ "Meals", ...state.categories.slice( 1 ) ], lookups: state.lookups },
		relabeled
	);
	assert.equal( renamed[ "transaction-categories" ][ 0 ].id, previous[ "transaction-categories" ][ 0 ].id );
	assert.equal( renamed[ "transaction-categories" ][ 0 ].label, "Meals" );
	const replaced    = createLookupOptionRegistry(
		{ categories: [ ...state.categories.slice( 1 ), "New category" ], lookups: state.lookups },
		previous
	);
	const replacement = replaced[ "transaction-categories" ].at( -1 )!;
	assert.deepEqual(
		replaced[ "transaction-categories" ].slice( 0, -1 ).map( ( option ) => option.id ),
		previous[ "transaction-categories" ].slice( 1 ).map( ( option ) => option.id )
	);
	assert.equal( replacement.label, "New category" );
	assert.ok( !previous[ "transaction-categories" ].some( ( option ) => option.id === replacement.id ) );
} );

test( "persists lookup IDs, assignment provenance, and explicit review status", () => {
	const state                                 = createDefaultState();
	const option                                = state.lookupOptions[ PROJECTS_LOOKUP_ID ][ 0 ];
	state.fields                                = [
		{
			id: "field-project",
			label: "Project",
			type: "lookup",
			options: [],
			optionsFromCategories: false,
			lookupId: PROJECTS_LOOKUP_ID,
		},
	];
	state.visibility.daily.push( "field-project" );
	state.suggestionSettings[ "field-project" ] = {
		lookupId: PROJECTS_LOOKUP_ID,
		enabled: true,
		sourceFieldIds: [ "merchant" ],
		rules: [ { id: `rule-${ option.id }`, optionId: option.id, keywords: [ "shell" ], match: "contains" } ],
	};
	state.annotations[ "tx-001" ]               = { "field-project": option.label };
	state.lookupAssignments[ "tx-001" ]         = {
		"field-project": {
			optionId: option.id,
			origin: "suggestion",
			confirmation: "confirmed",
			matchedTerm: "shell",
		},
	};
	state.reviewStatusOverrides[ "tx-001" ]     = "needs-review";
	const restored                              = restoreState( JSON.stringify( state ) );
	assert.equal( restored.suggestionSettings[ "field-project" ].enabled, true );
	assert.equal( restored.lookupAssignments[ "tx-001" ][ "field-project" ].optionId, option.id );
	assert.equal( restored.reviewStatusOverrides[ "tx-001" ], "needs-review" );
} );

test( "rejects a saved rule whose stable option ID is no longer available", () => {
	const state                       = createDefaultState();
	state.suggestionSettings.category = {
		lookupId: "transaction-categories",
		enabled: true,
		sourceFieldIds: [ "merchant" ],
		rules: [
			{ id: "stale-rule", optionId: "option-0000000000000000", keywords: [ "cafe" ], match: "contains" },
		],
	};
	assert.throws( () => restoreState( JSON.stringify( state ) ), /unavailable option/i );
} );

test( "deleting an option and adding a replacement cannot inherit the deleted rule ID", () => {
	const state                                 = createDefaultState();
	const removedId                             = state.lookupOptions[ PROJECTS_LOOKUP_ID ][ 0 ].id;
	state.lookups[ 0 ].values                   = [ "Travel", ...state.lookups[ 0 ].values.slice( 1 ) ];
	state.lookupOptions                         = createLookupOptionRegistry( state, state.lookupOptions );
	assert.notEqual( state.lookupOptions[ PROJECTS_LOOKUP_ID ][ 0 ].id, removedId );
	state.fields                                = [
		{
			id: "field-project",
			label: "Project",
			type: "lookup",
			options: [],
			optionsFromCategories: false,
			lookupId: PROJECTS_LOOKUP_ID,
		},
	];
	state.visibility.daily.push( "field-project" );
	state.suggestionSettings[ "field-project" ] = {
		lookupId: PROJECTS_LOOKUP_ID,
		enabled: true,
		sourceFieldIds: [ "merchant" ],
		rules: [ { id: "removed-option-rule", optionId: removedId, keywords: [ "client" ], match: "contains" } ],
	};
	assert.throws( () => restoreState( JSON.stringify( state ) ), /unavailable option/i );
} );

test( "deleting custom fields clears both views and saved values without breaking lookup references", () => {
	const state                          = createDefaultState();
	const sourceId                       = "field-description";
	const lookupId                       = "field-project";
	state.fields                         = [
		{ id: sourceId, label: "Description", type: "text", options: [], optionsFromCategories: false },
		{
			id: lookupId,
			label: "Project",
			type: "lookup",
			lookupId: PROJECTS_LOOKUP_ID,
			options: [],
			optionsFromCategories: false,
		},
	];
	state.visibility.daily.push( sourceId, lookupId );
	state.visibility.monthly.push( sourceId, lookupId );
	state.viewLayouts.daily.items.push( { kind: "table", id: "table-extra", title: "Extra", span: "half" } );
	state.visibility[ "table-extra" ]    = [ sourceId, lookupId ];
	state.preFilters[ "table-extra" ]    = [
		{
			id: "with-project",
			label: "With project",
			enabled: true,
			conditions: [ { fieldId: lookupId, operator: "in", values: [ "Client onboarding" ] } ],
		},
	];
	const option                         = state.lookupOptions[ PROJECTS_LOOKUP_ID ][ 0 ];
	state.annotations[ "tx-001" ]        = { [ sourceId ]: "shell", [ lookupId ]: option.label, notes: "Keep this note" };
	state.lookupAssignments[ "tx-001" ]  = {
		[ lookupId ]: { optionId: option.id, origin: "manual", confirmation: "confirmed" },
	};
	state.suggestionSettings[ lookupId ] = {
		lookupId: PROJECTS_LOOKUP_ID,
		enabled: true,
		sourceFieldIds: [ sourceId ],
		rules: [ { id: "rule-shell", optionId: option.id, keywords: [ "shell" ], match: "contains" } ],
	};
	const withoutLookup                  = deleteCustomField( state, lookupId );
	assert.equal(
		withoutLookup.fields.some( ( field ) => field.id === lookupId ),
		false
	);
	assert.equal( withoutLookup.visibility.daily.includes( lookupId ), false );
	assert.equal( withoutLookup.visibility.monthly.includes( lookupId ), false );
	assert.deepEqual( withoutLookup.visibility[ "table-extra" ], [ sourceId ] );
	assert.deepEqual( withoutLookup.preFilters[ "table-extra" ], [] );
	assert.equal( withoutLookup.annotations[ "tx-001" ][ lookupId ], undefined );
	assert.equal( withoutLookup.lookupAssignments[ "tx-001" ][ lookupId ], undefined );
	assert.equal( withoutLookup.suggestionSettings[ lookupId ], undefined );
	assert.equal( withoutLookup.annotations[ "tx-001" ].notes, "Keep this note" );
	assert.deepEqual( withoutLookup.lookups, state.lookups );
	assert.deepEqual( withoutLookup.lookupOptions, state.lookupOptions );
	assert.deepEqual( restoreState( JSON.stringify( withoutLookup ) ), withoutLookup );
	const withoutSource                  = deleteCustomField( state, sourceId );
	assert.deepEqual( withoutSource.suggestionSettings[ lookupId ].sourceFieldIds, [] );
	assert.equal( withoutSource.suggestionSettings[ lookupId ].enabled, false );
	assert.deepEqual(
		withoutSource.suggestionSettings[ lookupId ].rules,
		state.suggestionSettings[ lookupId ].rules
	);
	assert.deepEqual( restoreState( JSON.stringify( withoutSource ) ), withoutSource );
	assert.equal( state.fields.length, 2 );
	assert.equal( state.suggestionSettings[ lookupId ].enabled, true );
	assert.equal( deleteCustomField( state, "category" ), state );
	assert.equal( deleteCustomField( state, "notes" ), state );
} );

test( "table layouts restore independent settings and reject invalid saved items", () => {
	const state                       = createDefaultState();
	state.viewLayouts.daily.items.push( { kind: "table", id: "table-extra", title: "Extra", span: "full" } );
	state.visibility[ "table-extra" ] = [ "notes" ];
	state.preFilters[ "table-extra" ] = [];
	assert.deepEqual( restoreState( JSON.stringify( state ) ), state );

	const [ original ]    = state.viewLayouts.daily.items;
	for ( const invalid of [
		{ columns: 3, items: state.viewLayouts.daily.items },
		{ columns: 2, items: [] },
		{ items: [ ...state.viewLayouts.daily.items, original ] },
		{ items: [ original, { kind: "table", id: "table-extra", title: " ", span: "half" } ] },
		{ items: [ original, { kind: "table", id: "table-extra", title: "Extra", span: "invalid" } ] },
		{ items: [ original, { id: "table-extra", title: "Extra", span: "half" } ] },
		{ items: [ original, { kind: "pie", id: "table-extra", title: "Extra", span: "half" } ] },
		{
			items: Array.from( { length: 9 }, ( _, index ) => ( {
				kind: "table",
				id: index ? `table-${ index }` : "daily",
				title: "Extra",
				span: "half",
			} ) ),
		},
	] ) {
		const saved = { ...state, viewLayouts: { ...state.viewLayouts, daily: invalid } };
		assert.throws( () => restoreState( JSON.stringify( saved ) ) );
	}
	const missingSettings = structuredClone( state );
	delete missingSettings.visibility[ "table-extra" ];
	assert.throws( () => restoreState( JSON.stringify( missingSettings ) ) );
	state.viewLayouts.daily.items.reverse();
	assert.deepEqual( restoreState( JSON.stringify( state ) ), state );
} );

test( "the original table can be absent from a view", () => {
	const state                      = createDefaultState();
	state.viewLayouts.daily.items    = [ { kind: "table", id: "table-only", title: "Only", span: "full" } ];
	state.visibility[ "table-only" ] = [ "notes" ];
	state.preFilters[ "table-only" ] = [];
	delete state.visibility.daily;
	delete state.preFilters.daily;
	assert.deepEqual( restoreState( JSON.stringify( state ) ), state );

	state.visibility[ "table-only" ] = [ "missing-field" ];
	assert.throws( () => restoreState( JSON.stringify( state ) ) );
} );

test( "saves written before charts restore their tables, order and settings unchanged", () => {
	const state                       = createDefaultState();
	state.viewLayouts.daily.items     = [
		{
			kind: "table",
			id: "table-extra",
			title: "Extra",
			span: "half",
			showDate: false,
			mobileLayout: "summary",
			mobilePinnedFields: [ "notes", "category" ],
			pageSize: 25,
		},
		{ kind: "table", id: "daily", title: "Transactions", span: "full" },
	];
	state.visibility[ "table-extra" ] = [ "notes" ];
	state.preFilters[ "table-extra" ] = [];
	const legacy                      = {
		...state,
		viewLayouts: {
			daily: legacyLayout( state.viewLayouts.daily ),
			monthly: legacyLayout( state.viewLayouts.monthly ),
		},
	};
	assert.equal( "items" in legacy.viewLayouts.daily, false );
	assert.deepEqual( restoreState( JSON.stringify( legacy ) ), state );

	const olderPin = structuredClone( legacy );
	Object.assign( olderPin.viewLayouts.daily.tables[ 0 ], { mobilePinnedField: "notes" } );
	delete olderPin.viewLayouts.daily.tables[ 0 ].mobilePinnedFields;
	assert.deepEqual(
		tableItems( restoreState( JSON.stringify( olderPin ) ).viewLayouts.daily )[ 0 ].mobilePinnedFields,
		[ "notes" ]
	);
} );

test( "legacy column choices migrate to per-table widths without changing saved data", () => {
	const state                   = createDefaultState();
	state.annotations[ "tx-001" ] = { notes: "Keep this note" };
	dailyTable( state ).span      = "half";
	for ( const columns of [ 1, 2 ] ) {
		const legacy   = {
			...state,
			viewLayouts: {
				daily: legacyLayout( state.viewLayouts.daily, columns ),
				monthly: legacyLayout( state.viewLayouts.monthly, columns ),
			},
		};
		const restored = restoreState( JSON.stringify( legacy ) );
		assert.equal( dailyTable( restored ).span, columns === 1 ? "full" : "half" );
		assert.equal( "columns" in restored.viewLayouts.daily, false );
		assert.deepEqual( restored.annotations, state.annotations );
	}
} );
