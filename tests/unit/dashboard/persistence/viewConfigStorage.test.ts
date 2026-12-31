import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
	defaultTableForDataset,
	tableItem,
	type DashboardConfig,
	type DashboardViewConfig,
} from "@/lib/dashboard/contracts";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import { createViewWriter } from "@/features/dashboard/controllers/viewWriter";
import {
	loadViewConfig,
	readViewConfigForImpact,
	readDraftBase,
	resumeServerStore,
	saveViewConfig,
	splitByDatasets,
	ViewConflictError,
	ViewForbiddenError,
	ViewSignedOutError,
	ViewUpdateRequiredError,
} from "@/features/dashboard/persistence/viewConfigStorage";

const cacheKey       = "general-data-dashboard.view-config.v1";
const scopeKey       = "general-data-dashboard.workspace-scope.v1";
const revisionKey    = "general-data-dashboard.view-config-revision.v1";
const serverCacheKey = "general-data-dashboard.view-config-server.v1";

function dataset( id: string ): DatasetDefinition {
	return {
		id,
		label: id,
		recordId: "id",
		fields: [ { id: "id", label: "Id", type: "text" } ],
		capabilities: { filters: {}, sorting: [], details: false, pagination: false, refresh: false },
	};
}

function view( id: string, datasetId: string ): DashboardViewConfig {
	return {
		id,
		name: id,
		items: [ tableItem( defaultTableForDataset( dataset( datasetId ), `${ id }-table`, "full" ) ) ],
	};
}

function config( activeViewId: string, ...views: DashboardViewConfig[] ): DashboardConfig {
	return { version: 1, activeViewId, views };
}

function fakeBrowser(
	context: TestContext,
	responses: Array<Response | Error>,
	values = new Map<string, string>()
) {
	const requests: RequestInit[] = [];
	values.set( scopeKey, "device" );
	const originals               = [ "localStorage", "fetch" ].map(
		( key ) => [ key, Object.getOwnPropertyDescriptor( globalThis, key ) ] as const
	);
	context.after( () => {
		for ( const [ key, descriptor ] of originals ) {
			if ( descriptor ) {
				Object.defineProperty( globalThis, key, descriptor );
			} else {
				Reflect.deleteProperty( globalThis, key );
			}
		}
	} );
	Object.defineProperty( globalThis, "localStorage", {
		configurable: true,
		value: {
			get length() {
				return values.size;
			},
			key: ( index: number ) => [ ...values.keys() ][ index ] ?? null,
			getItem: ( key: string ) => values.get( key ) ?? null,
			setItem: ( key: string, value: string ) => values.set( key, value ),
			removeItem: ( key: string ) => values.delete( key ),
		},
	} );
	Object.defineProperty( globalThis, "fetch", {
		configurable: true,
		value: async ( _url: string, init: RequestInit = {} ) => {
			requests.push( init );
			const next = responses.shift();
			if ( !next || next instanceof Error ) {
				throw next ?? new Error( "No response left." );
			}
			return next;
		},
	} );
	return { values, requests };
}

test( "views whose datasets are missing are hidden, not dropped", () => {
	const split = splitByDatasets( config( "imported", view( "imported", "upload" ), view( "live", "notes" ) ), [
		dataset( "notes" ),
	] );
	assert.deepEqual(
		split.config?.views.map( ( item ) => item.id ),
		[ "live" ]
	);
	assert.equal( split.config?.activeViewId, "live" );
	assert.deepEqual(
		split.hiddenViews.map( ( item ) => item.id ),
		[ "imported" ]
	);
	assert.equal( splitByDatasets( config( "imported", view( "imported", "upload" ) ), [] ).config, null );
} );

test( "a local save writes the document it is given and refuses a stale copy with what is there", async ( context ) => {
	const { values } = fakeBrowser( context, [] );
	const store      = { mode: "local" as const, revision: "", hiddenViews: [] };
	const document   = config( "live", view( "live", "notes" ), view( "imported", "upload" ) );
	const saved      = await saveViewConfig( document, store );
	assert.deepEqual( JSON.parse( values.get( cacheKey )! ), document );

	const newer = JSON.stringify( config( "other", view( "other", "notes" ) ) );
	values.set( cacheKey, newer );
	await assert.rejects( saveViewConfig( document, saved ), ( error ) => {
		assert.ok( error instanceof ViewConflictError );
		assert.deepEqual( error.latest, { config: JSON.parse( newer ), revision: newer } );
		return true;
	} );
	assert.equal( values.get( cacheKey ), newer );

	// A copy this build cannot read is never treated as an ordinary conflict.
	values.set( cacheKey, "another tab" );
	await assert.rejects( saveViewConfig( document, saved ), ViewUpdateRequiredError );
	assert.equal( values.get( cacheKey ), "another tab" );
} );

test( "a server conflict carries the newer views, and the browser-only copy is left alone", async ( context ) => {
	const latest     = config( "live", view( "live", "notes" ) );
	const { values } = fakeBrowser( context, [
		Response.json( { revision: "b", config: latest }, { status: 409 } ),
	] );
	values.set( cacheKey, "kept" );
	await assert.rejects(
		saveViewConfig( config( "live", view( "live", "notes" ) ), {
			mode: "server",
			revision: "a",
			hiddenViews: [],
		} ),
		( error ) => {
			assert.ok( error instanceof ViewConflictError );
			assert.deepEqual( error.latest, { config: latest, revision: "b" } );
			return true;
		}
	);
	assert.equal( values.get( cacheKey ), "kept" );
	assert.deepEqual( JSON.parse( values.get( serverCacheKey )! ), { config: latest, revision: "b" } );
} );

test( "views saved in this browser move to an empty server", async ( context ) => {
	const local                = config( "live", view( "live", "notes" ) );
	const { values, requests } = fakeBrowser(
		context,
		[ Response.json( { enabled: true, revision: "", config: null } ), Response.json( { revision: "r1" } ) ],
		new Map( [ [ cacheKey, JSON.stringify( local ) ] ] )
	);
	const loaded               = await loadViewConfig( [ dataset( "notes" ) ] );
	assert.equal( requests[ 1 ].method, "PUT" );
	assert.deepEqual( JSON.parse( String( requests[ 1 ].body ) ), { baseRevision: "", config: local } );
	assert.deepEqual( loaded.store, { mode: "server", revision: "r1", hiddenViews: [] } );
	assert.deepEqual( loaded.config, local );
} );

// A kept view edit of this scope; only its key matters to the loading of views.
const keptEditKey = "general-data-dashboard.view-working-copy.v1.live.11111111-2222-4333-8444-555555555555";

test( "a server copy that disappeared is not rebuilt from the cache while a view edit is kept", async ( context ) => {
	const cached       = JSON.stringify( { config: config( "live", view( "live", "notes" ) ), revision: "r1" } );
	const { requests } = fakeBrowser(
		context,
		[ Response.json( { enabled: true, revision: "r2", config: null } ) ],
		new Map( [
			[ serverCacheKey, cached ],
			[ keptEditKey, "{}" ],
		] )
	);
	const loaded       = await loadViewConfig( [ dataset( "notes" ) ] );

	assert.equal( loaded.config, null );
	assert.equal( loaded.store.mode, "server" );
	assert.equal( requests.length, 1 );
} );

test( "views saved only in this browser still move to an empty server while a view edit is kept", async ( context ) => {
	const local        = config( "live", view( "live", "notes" ) );
	const { requests } = fakeBrowser(
		context,
		[ Response.json( { enabled: true, revision: "", config: null } ), Response.json( { revision: "r1" } ) ],
		new Map( [
			[ cacheKey, JSON.stringify( local ) ],
			[ keptEditKey, "{}" ],
		] )
	);
	const loaded       = await loadViewConfig( [ dataset( "notes" ) ] );

	assert.equal( loaded.store.revision, "r1" );
	assert.equal( requests[ 1 ].method, "PUT" );
} );

test( "server reads stay usable when the browser cache cannot be read or written", async ( context ) => {
	const remote = config( "live", view( "live", "notes" ) );
	fakeBrowser( context, [ Response.json( { enabled: true, revision: "r4", config: remote } ) ] );
	Object.defineProperty( globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: () => {
				throw new Error( "Storage is unavailable." );
			},
			setItem: () => {
				throw new Error( "Storage is unavailable." );
			},
		},
	} );

	const loaded = await loadViewConfig( [ dataset( "notes" ) ] );
	assert.deepEqual( loaded.config, remote );
	assert.equal( loaded.store.revision, "r4" );
	assert.equal( loaded.cacheWarning, true );
} );

test( "a successful server save reports cache failure without failing the save", async ( context ) => {
	fakeBrowser( context, [ Response.json( { revision: "r2" } ) ] );
	Object.defineProperty( globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: ( key: string ) => ( key === scopeKey ? "device" : null ),
			setItem: () => {
				throw new Error( "Storage is unavailable." );
			},
		},
	} );

	const saved = await saveViewConfig( config( "live", view( "live", "notes" ) ), {
		mode: "server",
		revision: "r1",
		hiddenViews: [],
	} );
	assert.equal( saved.revision, "r2" );
	assert.equal( saved.cacheWarning, true );
} );

test( "a failed first server cache write leaves no partial local payload", async ( context ) => {
	const { values }  = fakeBrowser( context, [
		Response.json( { revision: "r1" } ),
		new TypeError( "Failed to fetch" ),
	] );
	Object.defineProperty( globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: ( key: string ) => values.get( key ) ?? null,
			setItem: ( key: string, value: string ) => {
				if ( key === serverCacheKey ) {
					throw new Error( "Quota exceeded." );
				}
				values.set( key, value );
			},
			removeItem: ( key: string ) => values.delete( key ),
		},
	} );
	const serverStore = { mode: "server" as const, revision: "", hiddenViews: [] };
	const saved       = await saveViewConfig( config( "live", view( "live", "notes" ) ), serverStore );
	assert.equal( saved.cacheWarning, true );
	assert.deepEqual( saved.revision, "r1" );

	const offline = await loadViewConfig( [ dataset( "notes" ) ] );
	assert.equal( offline.store.revision, "" );
	assert.equal( offline.config, null );
} );

test( "a server save reopens offline with its matching revision", async ( context ) => {
	const savedConfig = config( "live", view( "live", "notes" ) );
	fakeBrowser( context, [ Response.json( { revision: "rA" } ), new TypeError( "Failed to fetch" ) ] );
	await saveViewConfig( savedConfig, { mode: "server", revision: "", hiddenViews: [] } );

	const offline = await loadViewConfig( [ dataset( "notes" ) ] );
	assert.equal( offline.store.mode, "server" );
	assert.equal( offline.store.revision, "rA" );
	assert.deepEqual( offline.config, savedConfig );
} );

test( "server seeding reports cache failure after the server accepts the local views", async ( context ) => {
	const local = config( "live", view( "live", "notes" ) );
	fakeBrowser( context, [
		Response.json( { enabled: true, revision: "", config: null } ),
		Response.json( { revision: "r1" } ),
	] );
	Object.defineProperty( globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: ( key: string ) => {
				if ( key === scopeKey ) {
					return "device";
				}
				return key === cacheKey ? JSON.stringify( local ) : null;
			},
			setItem: () => {
				throw new Error( "Storage is unavailable." );
			},
			removeItem: () => undefined,
		},
	} );

	const loaded = await loadViewConfig( [ dataset( "notes" ) ] );
	assert.equal( loaded.store.revision, "r1" );
	assert.equal( loaded.cacheWarning, true );
	assert.deepEqual( loaded.config, local );
} );

test( "local-only saves still fail when browser storage is unavailable", async ( context ) => {
	fakeBrowser( context, [] );
	Object.defineProperty( globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: ( key: string ) => ( key === scopeKey ? "device" : null ),
			setItem: () => {
				throw new Error( "Storage is unavailable." );
			},
		},
	} );

	await assert.rejects(
		saveViewConfig( config( "live", view( "live", "notes" ) ), {
			mode: "local",
			revision: "",
			hiddenViews: [],
		} ),
		/Storage is unavailable\./
	);
} );

test( "offline, the last server copy opens with its revision", async ( context ) => {
	const cached = config( "live", view( "live", "notes" ) );
	fakeBrowser(
		context,
		[ new TypeError( "Failed to fetch" ) ],
		new Map( [
			[ cacheKey, JSON.stringify( cached ) ],
			[ revisionKey, "r7" ],
		] )
	);
	const loaded = await loadViewConfig( [ dataset( "notes" ) ] );
	assert.equal( loaded.offline, true );
	assert.deepEqual( loaded.store, { mode: "server", revision: "r7", hiddenViews: [] } );
	assert.deepEqual( loaded.config, cached );
} );

test( "offline, a missing server cache does not trust its separately stored revision", async ( context ) => {
	fakeBrowser( context, [ new TypeError( "Failed to fetch" ) ] );
	Object.defineProperty( globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: ( key: string ) => {
				if ( key === scopeKey ) {
					return "device";
				}
				if ( key === revisionKey ) {
					return "r7";
				}
				return null;
			},
			setItem: () => undefined,
			removeItem: () => undefined,
		},
	} );

	const loaded = await loadViewConfig( [ dataset( "notes" ) ] );
	assert.equal( loaded.store.mode, "server" );
	assert.equal( loaded.store.revision, "" );
	assert.equal( loaded.cacheWarning, true );
} );

test( "an invalid server envelope cannot fall through to legacy data", async ( context ) => {
	const legacy = config( "live", view( "live", "notes" ) );
	fakeBrowser(
		context,
		[ new TypeError( "Failed to fetch" ) ],
		new Map( [
			[ serverCacheKey, "not json" ],
			[ cacheKey, JSON.stringify( legacy ) ],
			[ revisionKey, "r7" ],
		] )
	);

	const loaded = await loadViewConfig( [ dataset( "notes" ) ] );
	assert.equal( loaded.store.mode, "server" );
	assert.equal( loaded.store.revision, "" );
	assert.equal( loaded.config, null );
	assert.equal( loaded.cacheWarning, true );
	assert.throws( () => readViewConfigForImpact(), /could not be validated/i );
} );

test( "with server storage off, views stay in this browser", async ( context ) => {
	const cached = JSON.stringify( config( "live", view( "live", "notes" ) ) );
	fakeBrowser( context, [ Response.json( { enabled: false } ) ], new Map( [ [ cacheKey, cached ] ] ) );
	const loaded = await loadViewConfig( [ dataset( "notes" ) ] );
	assert.deepEqual( loaded.store, { mode: "local", revision: cached, hiddenViews: [] } );
} );

test( "a view using a discovered field this device lacks stays saved, hidden and untouched", () => {
	const base: DatasetDefinition      = {
		...dataset( "notes" ),
		fields: [
			{ id: "id", label: "Id", type: "text" },
			{ id: "title", label: "Title", type: "text" },
		],
	};
	const effective: DatasetDefinition = {
		...base,
		fields: [ ...base.fields, { id: "@processed/reference", label: "Reference", type: "text" } ],
	};
	const ordinary                     = view( "ordinary", "notes" );
	const discovered                   = view( "discovered", "notes" );
	const table                        = tableItem( defaultTableForDataset( effective, "discovered-table", "full" ) );
	discovered.items                   = [
		{
			...table,
			mobilePinnedFieldIds: [ "@processed/reference" ],
			preFilters: [
				{
					id: "p1",
					label: "Has reference",
					enabled: true,
					conditions: [ { fieldId: "@processed/reference", operator: "contains", value: "0" } ],
				},
			],
		},
	];
	const saved                        = config( "discovered", ordinary, discovered );

	const without = splitByDatasets( saved, [ base ] );
	assert.deepEqual(
		without.config?.views.map( ( item ) => item.id ),
		[ "ordinary" ]
	);
	assert.deepEqual(
		without.hiddenViews.map( ( item ) => item.id ),
		[ "discovered" ]
	);
	assert.equal( without.config?.activeViewId, "ordinary" );

	const withField = splitByDatasets( saved, [ effective ] );
	assert.deepEqual(
		withField.config?.views.map( ( item ) => item.id ),
		[ "ordinary", "discovered" ]
	);
	assert.deepEqual( withField.hiddenViews, [] );
} );

test( "saving keeps the hidden view that uses an unknown discovered field", async ( context ) => {
	const hidden       = view( "discovered", "notes" );
	const table        = hidden.items[ 0 ];
	assert.equal( table.kind, "table" );
	Object.assign( table, { mobilePinnedFieldIds: [ "@processed/reference" ] } );
	const stored       = config( "ordinary", view( "ordinary", "notes" ), hidden );
	const { requests } = fakeBrowser( context, [
		Response.json( { enabled: true, revision: "r1", config: stored } ),
		Response.json( { revision: "r2" } ),
	] );
	const loaded       = await loadViewConfig( [ dataset( "notes" ) ] );
	assert.deepEqual(
		loaded.store.hiddenViews.map( ( item ) => item.id ),
		[ "discovered" ]
	);

	const writer = createViewWriter();
	writer.know( { document: loaded.document, store: loaded.store } );
	const mine   = { ...loaded.config!.views[ 0 ], name: "Mine" };
	await writer.save(
		{
			id: mine.id,
			draft: mine,
			view: mine,
			base: loaded.config!.views[ 0 ],
			standIns: [],
			spareId: "spare",
		},
		( item ) => item.id !== "discovered",
		false
	);
	const sent   = JSON.parse( String( requests[ 1 ].body ) ) as { config: DashboardConfig };
	assert.deepEqual( sent.config.views, [ mine, hidden ] );
} );

test( "signed out, the cached copy opens, is marked signed out and keeps its revision", async ( context ) => {
	const cached               = config( "live", view( "live", "notes" ) );
	const { values, requests } = fakeBrowser(
		context,
		[ Response.json( { error: "Sign in to use the workspace.", signedIn: false }, { status: 401 } ) ],
		new Map( [
			[ cacheKey, JSON.stringify( cached ) ],
			[ revisionKey, "r7" ],
		] )
	);
	const loaded               = await loadViewConfig( [ dataset( "notes" ) ] );
	assert.equal( loaded.signedOut, true );
	assert.equal( loaded.offline, false );
	assert.deepEqual( loaded.store, { mode: "server", revision: "r7", hiddenViews: [] } );
	assert.deepEqual( loaded.config, cached );
	assert.equal( requests.length, 1 );
	assert.equal( values.get( cacheKey ), JSON.stringify( cached ) );
	assert.equal( values.get( revisionKey ), "r7" );
} );

test( "a server error that is not a sign-in request is offline, not signed out", async ( context ) => {
	fakeBrowser( context, [ new Response( "Unavailable", { status: 503 } ) ] );
	const loaded = await loadViewConfig( [ dataset( "notes" ) ] );
	assert.equal( loaded.offline, true );
	assert.equal( loaded.signedOut, false );
} );

test( "saving as a signed-out or viewer account is named, and the local copy is left alone", async ( context ) => {
	const { values } = fakeBrowser( context, [
		Response.json( { signedIn: false }, { status: 401 } ),
		Response.json( { signedIn: true }, { status: 403 } ),
	] );
	values.set( cacheKey, "kept" );
	const store      = { mode: "server" as const, revision: "a", hiddenViews: [] };
	const next       = config( "live", view( "live", "notes" ) );
	await assert.rejects( saveViewConfig( next, store ), ViewSignedOutError );
	await assert.rejects( saveViewConfig( next, store ), ViewForbiddenError );
	assert.equal( values.get( cacheKey ), "kept" );
} );

test( "after a sign-in, a copy that never reached the server saves from the empty revision", () => {
	const hiddenViews = [ view( "hidden", "missing" ) ];
	assert.deepEqual( resumeServerStore( { mode: "local", revision: "cached text", hiddenViews } ), {
		mode: "server",
		revision: "",
		hiddenViews,
	} );
	const server      = { mode: "server" as const, revision: "r1", hiddenViews };
	assert.equal( resumeServerStore( server ), server );
} );

test( "turning server storage off continues from the last server view even with a stale legacy copy", async ( context ) => {
	const remote     = config( "remote", view( "remote", "notes" ) );
	const local      = config( "local", view( "local", "notes" ) );
	const { values } = fakeBrowser(
		context,
		[ Response.json( { enabled: false } ), new TypeError( "offline" ) ],
		new Map( [
			[ cacheKey, JSON.stringify( local ) ],
			[ serverCacheKey, JSON.stringify( { config: remote, revision: "r7" } ) ],
		] )
	);
	const loaded     = await loadViewConfig( [ dataset( "notes" ) ] );
	assert.deepEqual( loaded.config, remote );
	await saveViewConfig( local, loaded.store );
	assert.equal( values.has( serverCacheKey ), false );
	const offline    = await loadViewConfig( [ dataset( "notes" ) ] );
	assert.equal( offline.store.mode, "local" );
	assert.deepEqual( offline.config, local );
} );

test( "an older draft check or initial read cannot roll back another tab's completed save", async ( context ) => {
	const old        = config( "live", view( "live", "notes" ) );
	const latest     = config( "live", { ...view( "live", "notes" ), name: "Latest" } );
	const datasets   = [ dataset( "notes" ) ];
	const { values } = fakeBrowser( context, [] );
	let release!: () => void;
	const held       = new Promise<void>( ( resolve ) => ( release = resolve ) );
	globalThis.fetch = async ( _, init ) => {
		if ( init?.method === "PUT" ) {
			return Response.json( { revision: "aaa" } );
		}
		await held;
		return Response.json( { enabled: true, revision: "zzz", config: old } );
	};
	const check      = readDraftBase( () => true );
	const open       = loadViewConfig( datasets );
	await saveViewConfig( latest, { mode: "server", revision: "zzz", hiddenViews: [] } );
	release();
	await Promise.all( [ check, open ] );
	assert.deepEqual( JSON.parse( values.get( serverCacheKey )! ), { config: latest, revision: "aaa" } );
	globalThis.fetch = async () => {
		throw new Error( "Offline" );
	};
	const reopened   = await loadViewConfig( datasets );
	assert.equal( reopened.store.revision, "aaa" );
	assert.deepEqual( reopened.config, latest );
} );

// What a later build could save: valid JSON that this build refuses as a whole.
function newerViews() {
	const saved = config( "live", view( "live", "notes" ), view( "second", "notes" ) );
	const table = saved.views[ 1 ].items[ 0 ];
	return {
		...saved,
		views: [
			saved.views[ 0 ],
			{
				...saved.views[ 1 ],
				items: [
					{
						...table,
						preFilters: [
							{
								id: "f",
								label: "F",
								enabled: true,
								conditions: [ { fieldId: "id", operator: "later" } ],
							},
						],
					},
				],
			},
		],
	};
}

test( "server views this build cannot read block saving and leave the offline copy alone", async ( context ) => {
	const lastGood             = config( "live", { ...view( "live", "notes" ), name: "Last good" } );
	const envelope             = JSON.stringify( { config: lastGood, revision: "r1" } );
	const { values, requests } = fakeBrowser(
		context,
		[ Response.json( { enabled: true, revision: "r2", config: newerViews() } ) ],
		new Map( [ [ serverCacheKey, envelope ] ] )
	);
	const loaded               = await loadViewConfig( [ dataset( "notes" ) ] );
	assert.deepEqual( loaded.config, lastGood );
	assert.deepEqual( loaded.store, { mode: "server", revision: "r1", hiddenViews: [], unreadable: true } );
	assert.equal( values.get( serverCacheKey ), envelope );
	await assert.rejects( saveViewConfig( lastGood, loaded.store ), ViewUpdateRequiredError );
	await assert.rejects( saveViewConfig( lastGood, resumeServerStore( loaded.store ) ), ViewUpdateRequiredError );
	assert.equal( requests.length, 1 );
} );

test( "an unreadable offline copy blocks saving and is never sent to an empty server", async ( context ) => {
	const envelope             = JSON.stringify( { config: newerViews(), revision: "r2" } );
	const { values, requests } = fakeBrowser(
		context,
		[ new TypeError( "Failed to fetch" ), Response.json( { enabled: true, revision: "", config: null } ) ],
		new Map( [ [ serverCacheKey, envelope ] ] )
	);
	for ( const state of [ "offline", "empty server" ] ) {
		const loaded = await loadViewConfig( [ dataset( "notes" ) ] );
		assert.equal( loaded.config, null, state );
		assert.equal( loaded.store.unreadable, true, state );
		await assert.rejects(
			saveViewConfig( config( "live", view( "live", "notes" ) ), loaded.store ),
			ViewUpdateRequiredError
		);
	}
	assert.equal( requests.length, 2 );
	assert.equal( values.get( serverCacheKey ), envelope );
	assert.throws( () => readViewConfigForImpact(), /could not be validated/i );
} );

test( "with server storage off, views this build cannot read are not replaced", async ( context ) => {
	const text       = JSON.stringify( newerViews() );
	const { values } = fakeBrowser( context, [ Response.json( { enabled: false } ) ], new Map( [ [ cacheKey, text ] ] ) );
	const loaded     = await loadViewConfig( [ dataset( "notes" ) ] );
	await assert.rejects(
		saveViewConfig( config( "live", view( "live", "notes" ) ), loaded.store ),
		ViewUpdateRequiredError
	);
	assert.equal( values.get( cacheKey ), text );
} );

test( "a save names the format this page reads and a refusal for it is not a conflict", async ( context ) => {
	const { requests } = fakeBrowser( context, [ Response.json( { updateRequired: true }, { status: 409 } ) ] );
	const store        = { mode: "server" as const, revision: "r1", hiddenViews: [] };
	await assert.rejects(
		saveViewConfig( config( "live", view( "live", "notes" ) ), store ),
		ViewUpdateRequiredError
	);
	assert.equal( new Headers( requests[ 0 ].headers ).get( "X-View-Format" ), "6" );
} );

test( "a draft check on views this build cannot read keeps the offline copy", async ( context ) => {
	const envelope   = JSON.stringify( { config: config( "live", view( "live", "notes" ) ), revision: "r1" } );
	const { values } = fakeBrowser(
		context,
		[ Response.json( { enabled: true, revision: "r2", config: newerViews() } ) ],
		new Map( [ [ serverCacheKey, envelope ] ] )
	);
	await assert.rejects(
		readDraftBase( () => true ),
		ViewUpdateRequiredError
	);
	assert.equal( values.get( serverCacheKey ), envelope );
} );
