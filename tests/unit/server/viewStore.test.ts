import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { defaultDashboardConfig } from "@/lib/dashboard/contracts";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import { dataDir, fileDocuments } from "@/server/fileStore";
import { viewStore } from "@/server/viewStore";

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
const preFilter  = {
	id: "f1",
	label: "No id",
	enabled: true,
	conditions: [ { fieldId: "id", operator: "empty" as const } ],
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
		filters: [ emptyCheck ],
	},
};

function withSecondView( place: "table" | "chart" ) {
	const config = defaultDashboardConfig( [ dataset ] );
	const items  = config.views[ 0 ].items.map( ( item ) =>
		item.kind === "table" && place === "table" ? { ...item, preFilters: [ preFilter ] } : item
	);
	const second = { id: "two", name: "Two", items: place === "chart" ? [ ...items, chart ] : items };
	return { config, both: { ...config, views: [ ...config.views, second ] } };
}

for ( const place of [ "table", "chart" ] as const ) {
	test( `a page that cannot read an empty check in a ${ place } cannot replace the views`, async ( context ) => {
		const dir              = await tempDir( context );
		const file             = path.join( dir, "views.json" );
		const { config, both } = withSecondView( place );
		const first            = await viewStore.write( fileDocuments( dir ), "", both, 2 );
		assert.ok( first.ok );
		const before           = await readFile( file, "utf8" );
		for ( const format of [ undefined, 1, Number.NaN ] ) {
			const refused = await viewStore.write( fileDocuments( dir ), first.revision, config, format );
			assert.deepEqual( refused, { ok: false, reason: "outdated" } );
		}
		assert.equal( await readFile( file, "utf8" ), before );
		assert.equal( ( await viewStore.read( fileDocuments( dir ) ) ).revision, first.revision );

		const stale = await viewStore.write( fileDocuments( dir ), "older", config );
		assert.ok( !stale.ok && stale.reason === "conflict" );
		assert.ok( ( await viewStore.write( fileDocuments( dir ), first.revision, config, 2 ) ).ok );
	} );
}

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
