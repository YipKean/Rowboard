import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { defaultDashboardConfig, parseDashboardConfig } from "@/lib/dashboard/contracts";
import type { PreFilterCondition } from "@/lib/dashboard/preFilters";
import { VIEW_FORMAT, viewFormatOf } from "@/lib/dashboard/viewFormat";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import { dataDir, fileDocuments } from "@/server/fileStore";
import { viewStore } from "@/server/viewStore";
import { postgresDocuments } from "@/server/documentPg";
import { openPostgres } from "@/server/postgres.mjs";
import { workspacePg } from "@/server/workspacePg.mjs";
import { needsRacePostgres, raceSchema } from "../../support/racePostgres";

const dataset: DatasetDefinition = {
	id: "notes",
	label: "Notes",
	recordId: "id",
	fields: [ { id: "id", label: "Id", type: "text" } ],
	capabilities: { filters: {}, sorting: [], details: false, pagination: false, refresh: false },
};

async function tempDir( context: { after( fn: () => Promise<void> ): void } ) {
	const dir = await mkdtemp( path.join( tmpdir(), "views-" ) );
	context.after( () => rm( dir, { recursive: true, force: true } ) );
	return dir;
}

test( "the first write needs an empty base and later writes need the current revision", async ( context ) => {
	const dir    = await tempDir( context );
	const config = defaultDashboardConfig( [ dataset ] );
	assert.deepEqual( await viewStore.read( fileDocuments( dir ) ), { revision: "", value: null } );

	const first = await viewStore.write( fileDocuments( dir ), "", config );
	assert.ok( first.ok );
	const saved = await viewStore.read( fileDocuments( dir ) );
	assert.equal( saved.revision, first.revision );
	assert.deepEqual( saved.value, config );

	const renamed = { ...config, views: [ { ...config.views[ 0 ], name: "Renamed" } ] };
	const stale   = await viewStore.write( fileDocuments( dir ), "", renamed );
	assert.equal( stale.ok, false );
	assert.ok( !stale.ok && stale.reason === "conflict" );
	assert.deepEqual( !stale.ok && stale.reason === "conflict" && stale.value, config );

	const second = await viewStore.write( fileDocuments( dir ), first.revision, renamed );
	assert.ok( second.ok && second.revision !== first.revision );
} );

test( "invalid views are refused and leave the file untouched", async ( context ) => {
	const dir    = await tempDir( context );
	const config = defaultDashboardConfig( [ dataset ] );
	const first  = await viewStore.write( fileDocuments( dir ), "", config );
	assert.ok( first.ok );
	for ( const raw of [ null, {}, { ...config, views: [] }, { ...config, activeViewId: "missing" } ] ) {
		assert.deepEqual( await viewStore.write( fileDocuments( dir ), first.revision, raw ), {
			ok: false,
			reason: "invalid",
		} );
	}
	assert.deepEqual( JSON.parse( await readFile( path.join( dir, "views.json" ), "utf8" ) ), config );
} );

test( "DATA_DIR=off turns server storage off", ( context ) => {
	const original       = process.env.DATA_DIR;
	context.after( () => {
		if ( original === undefined ) {
			delete process.env.DATA_DIR;
		} else {
			process.env.DATA_DIR = original;
		}
	} );
	process.env.DATA_DIR = "off";
	assert.equal( dataDir(), null );
	process.env.DATA_DIR = "/srv/data";
	assert.equal( dataDir(), "/srv/data" );
} );

const emptyCheck = { fieldId: "id", operator: "notEmpty" as const };
const equals     = { fieldId: "id", operator: "equals" as const, value: " Grab " };
const preFilter  = {
	id: "f1",
	label: "No id",
	enabled: true,
	conditions: [ { fieldId: "id", operator: "empty" as const } ] as PreFilterCondition[],
};
const chart      = {
	kind: "chart" as const,
	id: "chart",
	title: "Notes",
	span: "full" as const,
	config: {
		datasetId: "notes",
		mode: "summary" as const,
		groupAxis: "x" as const,
		group: { fieldId: "id" },
		measure: { calc: "count" as const },
		filters: [ emptyCheck ] as PreFilterCondition[],
	},
};

// The saved views with a second one whose table or chart holds `condition`.
function withSecondView( place: "table" | "chart", condition?: PreFilterCondition, enabled = true ) {
	const config  = defaultDashboardConfig( [ dataset ] );
	const filter  = condition ? { ...preFilter, enabled, conditions: [ condition ] } : preFilter;
	const items   = config.views[ 0 ].items.map( ( item ) =>
		item.kind === "table" && place === "table" ? { ...item, preFilters: [ filter ] } : item
	);
	const charted = condition ? { ...chart, config: { ...chart.config, filters: [ condition ] } } : chart;
	const second  = { id: "two", name: "Two", items: place === "chart" ? [ ...items, charted ] : items };
	return { config, both: { ...config, views: [ ...config.views, second ] } };
}

const newerChecks = [
	{
		name: "Is none of",
		condition: { fieldId: "id", operator: "notIn" as const, values: [ "own" ] },
		format: 5,
		older: [ undefined, 1, 2, 3, 4 ],
	},
	{
		name: "a relative date",
		condition: { fieldId: "seen", operator: "pastDays" as const, value: 30 },
		format: 4,
		older: [ undefined, 1, 2, 3, Number.NaN ],
	},
	{ name: "an empty check", condition: undefined, format: 2, older: [ undefined, 1, Number.NaN ] },
	{ name: "Equals", condition: equals, format: 3, older: [ undefined, 1, 2, Number.NaN ] },
];

for ( const { name, condition, format, older } of newerChecks ) {
	for ( const place of [ "table", "chart" ] as const ) {
		test( `a page that cannot read ${ name } in a ${ place } cannot replace the views`, async ( context ) => {
			const dir              = await tempDir( context );
			const file             = path.join( dir, "views.json" );
			const { config, both } = withSecondView( place, condition, false );
			assert.equal( viewFormatOf( both ), format );
			const first            = await viewStore.write( fileDocuments( dir ), "", both, format );
			assert.ok( first.ok );
			const before           = await readFile( file, "utf8" );
			for ( const reads of older ) {
				const refused = await viewStore.write( fileDocuments( dir ), first.revision, config, reads );
				assert.deepEqual( refused, { ok: false, reason: "outdated" } );
			}
			assert.equal( await readFile( file, "utf8" ), before );
			assert.equal( ( await viewStore.read( fileDocuments( dir ) ) ).revision, first.revision );

			const stale = await viewStore.write( fileDocuments( dir ), "older", config );
			assert.ok( !stale.ok && stale.reason === "conflict" );
			assert.ok( ( await viewStore.write( fileDocuments( dir ), first.revision, config, format ) ).ok );
		} );
	}
}

test( "a view's format is the highest any table or chart needs, hidden and switched off ones included", () => {
	const contains = { fieldId: "id", operator: "contains" as const, value: "Grab" };
	for ( const place of [ "table", "chart" ] as const ) {
		assert.equal( viewFormatOf( withSecondView( place, contains ).both ), 1 );
		assert.equal( viewFormatOf( withSecondView( place ).both ), 2 );
		assert.equal( viewFormatOf( withSecondView( place, equals ).both ), 3 );
	}
	assert.equal( viewFormatOf( withSecondView( "table", equals, false ).both ), 3 );

	// A source filter's equals is the source's own operator, which every build reads.
	const config   = defaultDashboardConfig( [ dataset ] );
	const filtered = config.views[ 0 ].items.map( ( item ) =>
		item.kind === "table"
			? { ...item, filters: [ { fieldId: "id", operator: "equals" as const, value: "Grab" } ] }
			: item
	);
	assert.equal( viewFormatOf( { ...config, views: [ { ...config.views[ 0 ], items: filtered } ] } ), 1 );

	const mixed      = withSecondView( "table", { fieldId: "seen", operator: "thisMonth" }, false ).both;
	mixed.views[ 0 ] = { ...mixed.views[ 0 ], items: [ ...mixed.views[ 0 ].items, chart ] };
	assert.equal( viewFormatOf( mixed ), 4 );
} );

test( "a document with Equals in a table and a chart is saved trimmed and opens again", async ( context ) => {
	const dir                 = await tempDir( context );
	const table               = withSecondView( "table", equals ).both;
	const mixed               = {
		...table,
		views: [ ...table.views, { ...withSecondView( "chart", equals ).both.views[ 1 ], id: "three" } ],
	};
	assert.ok( ( await viewStore.write( fileDocuments( dir ), "", mixed, VIEW_FORMAT ) ).ok );
	const saved               = parseDashboardConfig( ( await viewStore.read( fileDocuments( dir ) ) ).value );
	assert.ok( saved );
	const [ , second, third ] = saved.views;
	const stored              = { ...equals, value: "Grab" };
	assert.deepEqual(
		second.items.map( ( item ) => item.kind === "table" && item.preFilters?.[ 0 ].conditions ),
		second.items.map( () => [ stored ] )
	);
	const charted             = third.items.find( ( item ) => item.kind === "chart" );
	assert.deepEqual( charted?.kind === "chart" && charted.config.filters, [ stored ] );
} );

test( "cards alone require reader 6 and refuse current-revision older writers", async ( context ) => {
	const dir    = await tempDir( context );
	const config = defaultDashboardConfig( [ dataset ] );
	const row    = {
		kind: "cards" as const,
		id: "row",
		title: "Summary",
		span: "full" as const,
		cards: [
			{
				id: "one",
				name: "Notes",
				datasetId: "notes",
				measure: { calc: "count" as const },
				filters: [],
			},
		],
	};
	const saved  = { ...config, views: [ { ...config.views[ 0 ], items: [ row ] } ] };
	assert.equal( viewFormatOf( saved ), 6 );
	const first  = await viewStore.write( fileDocuments( dir ), "", saved, VIEW_FORMAT );
	assert.ok( first.ok );
	for ( const reader of [ undefined, 4, 5 ] ) {
		assert.deepEqual( await viewStore.write( fileDocuments( dir ), first.revision, config, reader ), {
			ok: false,
			reason: "outdated",
		} );
	}
	assert.deepEqual( ( await viewStore.read( fileDocuments( dir ) ) ).value, saved );
} );

test( "views this server cannot read are never replaced, whatever the page reads", async ( context ) => {
	const dir          = await tempDir( context );
	const file         = path.join( dir, "views.json" );
	const { both }     = withSecondView( "table" );
	const newer        = JSON.stringify( both ).replace( '"empty"', '"addedLater"' );
	await writeFile( file, newer );
	const { revision } = await viewStore.read( fileDocuments( dir ) );
	assert.deepEqual( await viewStore.write( fileDocuments( dir ), revision, both, 99 ), {
		ok: false,
		reason: "outdated",
	} );
	assert.equal( await readFile( file, "utf8" ), newer );
} );

test(
	"PostgreSQL reopens view formats one through six and old writers preserve each newer revision",
	{ skip: needsRacePostgres },
	async ( context ) => {
		const schema     = await raceSchema();
		const connection = openPostgres( schema.url );
		context.after( async () => {
			await connection.close();
			await schema.drop();
		} );
		const documents  = postgresDocuments( workspacePg( connection ) );
		const legacy     = defaultDashboardConfig( [ dataset ] );
		const cards      = {
			kind: "cards" as const,
			id: "summary",
			title: "Summary",
			span: "full" as const,
			cards: [
				{
					id: "count",
					name: "Notes",
					datasetId: "notes",
					measure: { calc: "count" as const },
					filters: [],
				},
			],
		};
		const successive = [
			legacy,
			withSecondView( "table" ).both,
			withSecondView( "chart", { ...equals, value: "Synthetic" } ).both,
			withSecondView( "table", { fieldId: "seen", operator: "thisMonth" } ).both,
			withSecondView( "chart", { fieldId: "id", operator: "notIn", values: [ "Excluded choice" ] } ).both,
			{ ...legacy, views: [ { ...legacy.views[ 0 ], items: [ cards ] } ] },
		];
		let revision     = "";
		for ( const [ index, config ] of successive.entries() ) {
			const level   = index + 1;
			assert.equal( viewFormatOf( config ), level );
			const written = await viewStore.write( documents, revision, config, level );
			assert.ok( written.ok );
			revision      = written.revision;
			if ( level > 1 ) {
				assert.deepEqual( await viewStore.write( documents, revision, legacy, level - 1 ), {
					ok: false,
					reason: "outdated",
				} );
			}
			assert.deepEqual( await viewStore.read( documents ), { revision, value: config } );
		}
	}
);
