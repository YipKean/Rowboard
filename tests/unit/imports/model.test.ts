import assert from "node:assert/strict";
import { test } from "node:test";
import initSqlJs from "sql.js";
import type { FilterOperator } from "@/lib/datasets/contracts";
import {
	candidateFromJsonProperty,
	candidateFromRows,
	compileImportSnapshot,
	ImportDataError,
	inspectJsonText,
	MAX_IMPORT_BYTES,
} from "@/features/imports/model";
import { prepareSnapshotReplacement } from "@/features/imports/replacement";
import { candidateFromSqliteBytes, inspectSqliteBytes } from "@/features/imports/sqlite";
import { adapterForSnapshot } from "@/features/imports/snapshotAdapter";

function errorCode( code: ImportDataError["code"] ) {
	return ( error: unknown ) => error instanceof ImportDataError && error.code === code;
}

test( "JSON accepts a root array or an explicitly selected top-level array", () => {
	const root   = inspectJsonText( '[ { "name": "Ada", "count": 2 } ]', "Records" );
	assert.equal( root.kind, "root-array" );
	if ( root.kind === "root-array" ) {
		assert.equal( root.candidate.records.length, 1 );
	}
	const nested = inspectJsonText( '{ "records": [ { "name": "Ada" } ], "meta": { "count": 1 } }', "Export" );
	assert.equal( nested.kind, "array-properties" );
	if ( nested.kind === "array-properties" ) {
		assert.deepEqual( nested.properties, [ { key: "records", count: 1 } ] );
		assert.equal( candidateFromJsonProperty( nested, "records", "Export" ).records.length, 1 );
		assert.throws( () => candidateFromJsonProperty( nested, "missing", "Export" ), errorCode( "chooseArray" ) );
	}
} );

test( "JSON keeps numeric-looking strings as text and nested values in details", () => {
	const candidate = candidateFromRows( "json", "Accounts", [
		{ "Account number": "00123", details: { note: "first" } },
		{ "Account number": "00456", details: [ "second" ] },
	] );
	const account   = candidate.fields.find( ( field ) => field.label === "Account number" );
	const details   = candidate.fields.find( ( field ) => field.label === "details" );
	assert.ok( account );
	assert.equal( account.type, "text" );
	assert.ok( details?.detailOnly );
	const snapshot  = compileImportSnapshot( candidate, {
		id: "import-test",
		label: "Accounts",
		types: {},
		visibleFieldIds: [ account.id ],
	} );
	assert.equal( snapshot.records[ 0 ][ account.id ], "00123" );
	assert.equal(
		snapshot.dataset.fields.find( ( field ) => field.label === "Account number" )?.sourceKey,
		"Account number"
	);
	assert.deepEqual( snapshot.records[ 0 ][ details!.id ], { note: "first" } );
	assert.equal( snapshot.records[ 0 ][ snapshot.dataset.recordId ], "record_000001" );
	assert.equal( snapshot.dataset.capabilities.pagination, false );
	assert.equal( snapshot.dataset.capabilities.refresh, false );
} );

test( "date imports keep valid values and reject invalid instants", () => {
	function compile( dates: ( string | number )[] ) {
		const candidate = candidateFromRows(
			"json",
			"Dates",
			dates.map( ( date ) => ( { date } ) )
		);
		const fieldId   = candidate.fields.find( ( field ) => field.sourceKey === "date" )!.id;
		return compileImportSnapshot( candidate, {
			id: "import-dates",
			label: "Dates",
			types: { [ fieldId ]: "date" },
			visibleFieldIds: [ fieldId ],
		} );
	}

	const valid    = [ "2024-02-29", "2024-02-29T01:00:00Z", "2024-02-29T01:00:00+08:00", 0 ];
	const snapshot = compile( valid );
	const dateId   = snapshot.dataset.fields.find( ( field ) => field.sourceKey === "date" )!.id;
	assert.deepEqual(
		snapshot.records.map( ( record ) => record[ dateId ] ),
		valid
	);
	for ( const invalid of [
		"2026-02-30T01:00:00Z",
		"2026-02-29T01:00:00+08:00",
		"2026-02-29",
		"2026-03-02T01:00:00",
		"2026-03-02T01:00:00+25:00",
		8640000000000001,
	] ) {
		assert.throws( () => compile( [ invalid ] ), errorCode( "invalidFieldType" ) );
	}
} );

test( "the snapshot session sorts all matching records without changing source order", async () => {
	const candidate = candidateFromRows( "json", "Stock", [
		{ sku: "a", count: 10, ready: true, date: "2024-01-03", details: {} },
		{ sku: "b", count: 2, ready: false, date: 1704067200000 },
		{ sku: "c", count: 2, ready: true, date: "2024-01-02T02:00:00+02:00" },
		{ sku: "d", count: null, ready: false, date: null },
		{ sku: "e", count: 20, ready: false, date: "2024-01-04" },
	] );
	const fieldId   = ( label: string ) => candidate.fields.find( ( field ) => field.label === label )!.id;
	const sku       = fieldId( "sku" );
	const count     = fieldId( "count" );
	const ready     = fieldId( "ready" );
	const date      = fieldId( "date" );
	const details   = fieldId( "details" );
	const snapshot  = compileImportSnapshot( candidate, {
		id: "import-sort",
		label: "Stock",
		types: { [ date ]: "date" },
		visibleFieldIds: [ sku ],
	} );
	const retired   = { id: "retired", label: "Retired", type: "text" as const, available: false };
	snapshot.dataset.fields.push( retired );
	const adapter   = adapterForSnapshot( snapshot );
	assert.deepEqual( snapshot.dataset.capabilities.sorting, [] );
	assert.deepEqual( adapter.dataset.capabilities.sorting, [ sku, count, ready, date ] );
	const session   = adapter.createSession( "" );
	const signal    = new AbortController().signal;
	const query     = { limit: 1, cursor: null, filters: [] };
	const codes     = ( records: typeof snapshot.records ) => records.map( ( record ) => record[ sku ] );
	const filtered  = await session.read(
		{
			...query,
			filters: [ { fieldId: count, operator: "lessThan", value: "15" } ],
			sort: { fieldId: count, direction: "ascending" },
		},
		signal
	);
	assert.deepEqual( codes( filtered.records ), [ "b", "c", "a" ] );
	assert.equal( filtered.nextCursor, null );
	for ( const [ fieldId, direction, expected ] of [
		[ count, "descending", [ "e", "a", "b", "c", "d" ] ],
		[ sku, "descending", [ "e", "d", "c", "b", "a" ] ],
		[ ready, "ascending", [ "b", "d", "e", "a", "c" ] ],
		[ date, "ascending", [ "b", "c", "a", "e", "d" ] ],
	] as const ) {
		const page = await session.read( { ...query, sort: { fieldId, direction } }, signal );
		assert.deepEqual( codes( page.records ), expected );
	}
	for ( const fieldId of [ details, retired.id, snapshot.dataset.recordId ] ) {
		await assert.rejects( session.read( { ...query, sort: { fieldId, direction: "ascending" } }, signal ), {
			code: "unsupported-query",
		} );
	}
	assert.deepEqual( codes( ( await session.read( query, signal ) ).records ), [ "a", "b", "c", "d", "e" ] );
} );

test( "snapshot filters text, category, number, and boolean fields across every record", async () => {
	const candidate = candidateFromRows(
		"json",
		"Parts",
		Array.from( { length: 60 }, ( _, index ) => ( {
			code: `ITEM-${ index + 1 }`,
			category: index % 3 === 0 ? "Tools" : "Parts",
			stock: index === 10 ? null : index,
			ready: index % 2 === 0,
		} ) )
	);
	const fieldId   = ( label: string ) => candidate.fields.find( ( field ) => field.label === label )!.id;
	const code      = fieldId( "code" );
	const snapshot  = compileImportSnapshot( candidate, {
		id: "import-filters",
		label: "Parts",
		types: {},
		visibleFieldIds: [ code ],
	} );
	const session   = adapterForSnapshot( snapshot ).createSession( "" );
	const signal    = new AbortController().signal;
	async function codes( ...filters: [string, FilterOperator, string][] ) {
		const page = await session.read(
			{
				limit: 10,
				cursor: null,
				filters: filters.map( ( [ label, operator, value ] ) => ( {
					fieldId: fieldId( label ),
					operator,
					value,
				} ) ),
			},
			signal
		);
		assert.equal( page.nextCursor, null );
		return page.records.map( ( record ) => record[ code ] );
	}
	assert.deepEqual( await codes( [ "code", "contains", "item-6" ] ), [ "ITEM-6", "ITEM-60" ] );
	assert.equal( ( await codes( [ "code", "startsWith", "ITEM-5" ] ) ).length, 11 );
	assert.equal( ( await codes( [ "category", "equals", "tools" ] ) ).length, 20 );
	assert.deepEqual( await codes( [ "stock", "equals", "59" ] ), [ "ITEM-60" ] );
	assert.deepEqual( await codes( [ "stock", "greaterThan", "55" ] ), [
		"ITEM-57",
		"ITEM-58",
		"ITEM-59",
		"ITEM-60",
	] );
	assert.equal( ( await codes( [ "stock", "lessThan", "20" ] ) ).length, 19 );
	assert.deepEqual( await codes( [ "stock", "equals", "" ] ), [ "ITEM-11" ] );
	assert.deepEqual( await codes( [ "stock", "lessThan", "many" ] ), [] );
	assert.equal( ( await codes( [ "ready", "equals", "true" ] ) ).length, 30 );
	assert.deepEqual( await codes( [ "category", "equals", "Tools" ], [ "stock", "greaterThan", "50" ] ), [
		"ITEM-52",
		"ITEM-55",
		"ITEM-58",
	] );
} );

test( "SQLite rejects unreadable files, files without tables, and empty tables", async () => {
	await assert.rejects(
		inspectSqliteBytes( new TextEncoder().encode( "not a database" ) ),
		errorCode( "invalidSqlite" )
	);
	const SQL      = await initSqlJs();
	const blank    = new SQL.Database();
	const noTables = blank.export();
	blank.close();
	await assert.rejects( inspectSqliteBytes( noTables ), errorCode( "noTables" ) );
	const database = new SQL.Database();
	database.exec( "CREATE TABLE items (code TEXT)" );
	const empty    = database.export();
	database.close();
	await assert.rejects( candidateFromSqliteBytes( empty, "items", "Items" ), errorCode( "noRows" ) );
	await assert.rejects( candidateFromSqliteBytes( empty, "missing", "Items" ), errorCode( "invalidTable" ) );
} );

test( "replacement maps renamed columns, preserves keyed record IDs, and counts detached annotations", () => {
	const original       = candidateFromRows( "json", "Stock", [
		{ sku: "001", stock: 2, name: "A" },
		{ sku: "002", stock: 3, name: "B" },
	] );
	const sku            = original.fields.find( ( field ) => field.sourceKey === "sku" )!;
	const stock          = original.fields.find( ( field ) => field.sourceKey === "stock" )!;
	const oldSnapshot    = compileImportSnapshot( original, {
		id: "import-stock",
		label: "Stock",
		types: {},
		visibleFieldIds: [ sku.id, stock.id ],
	} );
	const skuId          = oldSnapshot.dataset.fields.find( ( field ) => field.sourceKey === "sku" )!.id;
	const stockId        = oldSnapshot.dataset.fields.find( ( field ) => field.sourceKey === "stock" )!.id;
	const replacement    = candidateFromRows( "json", "New file", [
		{ quantity: 8, name: "A changed", sku: "001" },
		{ quantity: 4, name: "D", sku: "004" },
	] );
	const quantity       = replacement.fields.find( ( field ) => field.sourceKey === "quantity" )!;
	const replacementSku = replacement.fields.find( ( field ) => field.sourceKey === "sku" )!;
	const prepared       = prepareSnapshotReplacement( oldSnapshot, replacement, {
		types: {},
		visibleFieldIds: [ quantity.id, replacementSku.id ],
		fieldMappings: { [ stockId ]: quantity.id },
		matchFieldId: replacementSku.id,
		annotatedRecordIds: [ "record_000001", "record_000002", "orphan-record" ],
	} );
	assert.equal( prepared.snapshot.dataset.id, oldSnapshot.dataset.id );
	assert.equal(
		prepared.snapshot.dataset.fields.find( ( field ) => field.sourceKey === "quantity" )?.id,
		stockId
	);
	assert.equal( prepared.snapshot.records[ 0 ][ skuId ], "001" );
	assert.equal(
		prepared.snapshot.records[ 0 ][ oldSnapshot.dataset.recordId ],
		oldSnapshot.records[ 0 ][ oldSnapshot.dataset.recordId ]
	);
	assert.notEqual(
		prepared.snapshot.records[ 1 ][ oldSnapshot.dataset.recordId ],
		oldSnapshot.records[ 1 ][ oldSnapshot.dataset.recordId ]
	);
	assert.equal( prepared.unmatchedAnnotatedRecordCount, 1 );
	assert.equal(
		prepared.matchKeys.some( ( item ) => item.candidateFieldId === replacementSku.id ),
		true
	);
} );

test( "replacement does not use ambiguous duplicate rows or reclaim orphan IDs", () => {
	const candidate     = candidateFromRows( "json", "Duplicate", [
		{ code: "A", count: 1 },
		{ code: "A", count: 1 },
	] );
	const code          = candidate.fields.find( ( field ) => field.sourceKey === "code" )!;
	const snapshot      = compileImportSnapshot( candidate, {
		id: "import-duplicate",
		label: "Duplicate",
		types: {},
		visibleFieldIds: [ code.id ],
	} );
	const nextCandidate = candidateFromRows( "json", "Next", [ { count: 1, code: "A" } ] );
	const nextCode      = nextCandidate.fields.find( ( field ) => field.sourceKey === "code" )!;
	const prepared      = prepareSnapshotReplacement( snapshot, nextCandidate, {
		types: {},
		visibleFieldIds: [ nextCode.id ],
		annotatedRecordIds: [ "record_000001", "orphan-record" ],
	} );
	assert.notEqual(
		prepared.snapshot.records[ 0 ][ snapshot.dataset.recordId ],
		snapshot.records[ 0 ][ snapshot.dataset.recordId ]
	);
	assert.notEqual( prepared.snapshot.records[ 0 ][ snapshot.dataset.recordId ], "orphan-record" );
	assert.equal( prepared.unmatchedAnnotatedRecordCount, 1 );
} );

test( "replacement still enforces the per-record size limit", () => {
	const oldCandidate                                                       = candidateFromRows( "json", "Stock", [ { sku: "A" } ] );
	const oldSnapshot                                                        = compileImportSnapshot( oldCandidate, {
		id: "import-size-check",
		label: "Stock",
		types: {},
		visibleFieldIds: [ oldCandidate.fields.find( ( field ) => field.sourceKey === "sku" )!.id ],
	} );
	const oversized                                                          = candidateFromRows( "json", "New stock", [
		{ first: "a".repeat( 50_000 ), second: "b".repeat( 50_000 ), third: "c".repeat( 50_000 ), amount: 1 },
		{ first: "x", second: "y", third: "z", amount: "invalid" },
	] );
	oversized.fields.find( ( field ) => field.sourceKey === "amount" )!.type = "number";
	assert.throws(
		() =>
			prepareSnapshotReplacement( oldSnapshot, oversized, {
				types: {},
				visibleFieldIds: oversized.fields
					.filter( ( field ) => !field.detailOnly )
					.map( ( field ) => field.id ),
			} ),
		errorCode( "recordTooLarge" )
	);
} );

test( "JSON missing keys do not inherit prototype values", () => {
	const records     = JSON.parse( '[ { "constructor": "own", "__proto__": "safe" }, { "other": 1 } ]' ) as Record<
		string,
		unknown
	>[];
	const candidate   = candidateFromRows( "json", "Prototype", records );
	const constructor = candidate.fields.find( ( field ) => field.sourceKey === "constructor" );
	const proto       = candidate.fields.find( ( field ) => field.sourceKey === "__proto__" );
	assert.ok( constructor );
	assert.ok( proto );
	const snapshot    = compileImportSnapshot( candidate, {
		id: "import-safe",
		label: "Prototype",
		types: {},
		visibleFieldIds: [ constructor.id ],
	} );
	assert.equal( snapshot.records[ 0 ][ constructor.id ], "own" );
	assert.equal( Object.hasOwn( snapshot.records[ 1 ], constructor.id ), false );
	assert.equal( Object.hasOwn( snapshot.records[ 1 ], proto.id ), false );
} );

test( "JSON rejects malformed structures, unsafe numbers, and bounded overflows", () => {
	assert.throws( () => inspectJsonText( "{", "Bad" ), errorCode( "invalidJson" ) );
	assert.throws( () => inspectJsonText( "[1]", "Bad" ), errorCode( "invalidRows" ) );
	assert.throws(
		() => inspectJsonText( '[ { "account": 9007199254740993 } ]', "Bad" ),
		errorCode( "unsafeJsonInteger" )
	);
	assert.throws( () => inspectJsonText( '[ { "account": 1e400 } ]', "Bad" ), errorCode( "unsafeJsonInteger" ) );
	assert.throws( () => inspectJsonText( " ".repeat( MAX_IMPORT_BYTES + 1 ), "Bad" ), errorCode( "fileTooLarge" ) );
	assert.throws(
		() =>
			candidateFromRows(
				"json",
				"Too many",
				Array.from( { length: 1001 }, () => ( { value: 1 } ) )
			),
		errorCode( "tooManyRows" )
	);
	assert.equal(
		candidateFromRows(
			"json",
			"At limit",
			Array.from( { length: 1000 }, () => ( { value: 1 } ) )
		).records.length,
		1000
	);
	assert.throws(
		() =>
			candidateFromRows( "json", "Too many", [
				Object.fromEntries( Array.from( { length: 81 }, ( _, index ) => [ `f${ index }`, index ] ) ),
			] ),
		errorCode( "tooManyFields" )
	);
} );

test( "field confirmation rejects incompatible coercions and empty visible fields", () => {
	const candidate = candidateFromRows( "json", "Values", [ { amount: "9007199254740993" } ] );
	const amount    = candidate.fields.find( ( field ) => field.label === "amount" );
	assert.ok( amount );
	assert.throws(
		() =>
			compileImportSnapshot( candidate, {
				id: "import-bad-number",
				label: "Values",
				types: { [ amount.id ]: "number" },
				visibleFieldIds: [ amount.id ],
			} ),
		errorCode( "invalidFieldType" )
	);
	assert.throws(
		() =>
			compileImportSnapshot( candidate, {
				id: "import-no-columns",
				label: "Values",
				types: {},
				visibleFieldIds: [],
			} ),
		errorCode( "noVisibleColumns" )
	);
} );

test( "SQLite lists ordinary main tables and preserves large integers and BLOB bytes", async () => {
	const SQL       = await initSqlJs();
	const database  = new SQL.Database();
	database.exec(
		'CREATE TABLE "odd""table" (id INTEGER, large INTEGER, binary BLOB, label TEXT, generated TEXT GENERATED ALWAYS AS (lower(label)) VIRTUAL); INSERT INTO "odd""table" VALUES (1, 9007199254740993, x\'00ff01\', \'Alpha\');'
	);
	database.exec( "CREATE TABLE sequence_test (id INTEGER PRIMARY KEY AUTOINCREMENT)" );
	const bytes     = database.export();
	database.close();
	assert.deepEqual( ( await inspectSqliteBytes( bytes ) ).sort(), [ 'odd"table', "sequence_test" ].sort() );
	const candidate = await candidateFromSqliteBytes( bytes, 'odd"table', "Account file" );
	assert.deepEqual(
		candidate.fields.filter( ( field ) => field.id !== "import_record_id" ).map( ( field ) => field.label ),
		[ "id", "large", "binary", "label" ]
	);
	const large     = candidate.fields.find( ( field ) => field.label === "large" );
	const binary    = candidate.fields.find( ( field ) => field.label === "binary" );
	assert.ok( large );
	assert.ok( binary );
	assert.equal( candidate.records[ 0 ][ large.sourceKey ], "9007199254740993" );
	assert.equal( candidate.records[ 0 ][ binary.sourceKey ], "base64:AP8B" );
} );

test( "SQLite rejects snapshots beyond the row cap", async () => {
	const SQL      = await initSqlJs();
	const database = new SQL.Database();
	database.exec(
		"CREATE TABLE rows (value INTEGER); WITH RECURSIVE numbers(value) AS (SELECT 1 UNION ALL SELECT value + 1 FROM numbers WHERE value < 1001) INSERT INTO rows SELECT value FROM numbers;"
	);
	const bytes    = database.export();
	database.close();
	await assert.rejects( candidateFromSqliteBytes( bytes, "rows", "Rows" ), errorCode( "tooManyRows" ) );
} );
