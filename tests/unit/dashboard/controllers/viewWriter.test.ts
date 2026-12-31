import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
	createViewWriter,
	type ViewCapture,
	type ViewWriter,
} from "@/features/dashboard/controllers/viewWriter";
import {
	loadViewConfig,
	saveViewConfig,
	ViewResponseError,
	ViewUpdateRequiredError,
	ViewNetworkError,
} from "@/features/dashboard/persistence/viewConfigStorage";
import { canOpenView } from "@/features/dashboard/model/viewStructure";
import {
	defaultTableForDataset,
	tableItem,
	type DashboardConfig,
	type DashboardViewConfig,
} from "@/lib/dashboard/contracts";
import type { DatasetDefinition } from "@/lib/datasets/contracts";

const cacheKey = "general-data-dashboard.view-config.v1";

const dataset: DatasetDefinition = {
	id: "notes",
	label: "Notes",
	recordId: "id",
	fields: [ { id: "id", label: "Id", type: "text" } ],
	capabilities: { filters: {}, sorting: [], details: false, pagination: false, refresh: false },
};

function view( id: string, name = id ): DashboardViewConfig {
	return { id, name, items: [ tableItem( defaultTableForDataset( dataset, `${ id }-table`, "full" ) ) ] };
}

function hidden( id: string ): DashboardViewConfig {
	const table = tableItem( defaultTableForDataset( { ...dataset, id: "elsewhere" }, `${ id }-table`, "full" ) );
	return { id, name: id, items: [ table ] };
}

const canOpen = ( item: DashboardViewConfig ) => canOpenView( item, [ dataset ] );

function document( activeViewId: string, ...views: DashboardViewConfig[] ): DashboardConfig {
	return { version: 1, activeViewId, views };
}

function browser( context: TestContext, fetch: ( init: RequestInit ) => Promise<Response> ) {
	const values    = new Map<string, string>( [ [ "general-data-dashboard.workspace-scope.v1", "device" ] ] );
	const full      = { value: false };
	const originals = [ "localStorage", "fetch" ].map(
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
			setItem: ( key: string, value: string ) => {
				if ( full.value ) {
					throw new DOMException( "Full", "QuotaExceededError" );
				}
				values.set( key, value );
			},
			removeItem: ( key: string ) => values.delete( key ),
		},
	} );
	Object.defineProperty( globalThis, "fetch", {
		configurable: true,
		value: ( _url: string, init: RequestInit = {} ) => fetch( init ),
	} );
	return { values, full };
}

// A server holding one document. `before` runs ahead of a PUT, as another device would; `answer` can
// replace what the page gets back.
function server( context: TestContext, initial: DashboardConfig | null ) {
	const state = {
		config: initial,
		revision: 1,
		puts: [] as { baseRevision: string; config: DashboardConfig }[],
		before: null as ( () => void ) | null,
		answer: null as ( ( response: Response ) => Promise<Response> ) | null,
		other( config: DashboardConfig | null ) {
			state.config = config;
			state.revision++;
		},
	};
	const local = browser( context, async ( init ) => {
		const body    = JSON.parse( String( init.body ) );
		state.puts.push( body );
		state.before?.();
		const current = () => ( state.config ? String( state.revision ) : "" );
		let response: Response;
		if ( body.baseRevision !== current() ) {
			response = Response.json( { revision: current(), config: state.config }, { status: 409 } );
		} else {
			state.other( body.config );
			response = Response.json( { revision: current() } );
		}
		return state.answer ? state.answer( response ) : response;
	} );
	return { state, ...local };
}

// A writer that has read the server's document as it is now.
function writerFor( state: { config: DashboardConfig | null; revision: number } ) {
	const writer = createViewWriter();
	writer.know( {
		document: state.config,
		store: { mode: "server", revision: state.config ? String( state.revision ) : "", hiddenViews: [] },
	} );
	return writer;
}

function capture(
	writer: ViewWriter,
	item: DashboardViewConfig,
	base: DashboardViewConfig | null,
	more: Partial<ViewCapture> = {}
): ViewCapture {
	return {
		id: item.id,
		draft: item,
		view: item,
		base,
		standIns: [],
		spareId: "spare",
		mark: writer.mark( item.id ),
		...more,
	};
}

const save = ( writer: ViewWriter, item: ViewCapture ) => writer.save( item, canOpen, false );

test( "a save of one view keeps another device's save of a different view", async ( context ) => {
	const { state } = server( context, document( "a", view( "a" ), view( "b" ), hidden( "h" ) ) );
	const writer    = writerFor( state );
	state.other( document( "b", view( "a" ), view( "b", "Theirs" ), hidden( "h" ), view( "c" ) ) );

	const result = await save( writer, capture( writer, view( "a", "Mine" ), view( "a" ) ) );

	assert.equal( result.kind, "saved" );
	assert.equal( state.puts.length, 2 );
	assert.deepEqual(
		state.config,
		document( "a", view( "a", "Mine" ), view( "b", "Theirs" ), hidden( "h" ), view( "c" ) )
	);
} );

// An offline publish writes on its own turn, and the page does not take its result over while a view is edited.
test( "a write the page did not take over is rebased on, never undone, by the next save", async ( context ) => {
	const { state } = server( context, document( "a", view( "a" ), view( "b" ) ) );
	const writer    = writerFor( state );
	const published = document( "a", view( "a" ), view( "b", "Published" ) );
	await writer.run( () => saveViewConfig( published, { mode: "server", revision: "1", hiddenViews: [] } ) );
	assert.equal( writer.known().document?.views[ 1 ].name, "b" );

	const result = await save( writer, capture( writer, view( "a", "Mine" ), view( "a" ) ) );

	assert.equal( result.kind, "saved" );
	assert.deepEqual( state.config, document( "a", view( "a", "Mine" ), view( "b", "Published" ) ) );
} );

test( "a save whose offline copy cannot be written is saved once, with a warning", async ( context ) => {
	const { state, full } = server( context, document( "a", view( "a" ) ) );
	const writer          = writerFor( state );
	full.value            = true;

	const result = await save( writer, capture( writer, view( "a", "Mine" ), view( "a" ) ) );

	assert.ok( result.kind === "saved" && result.views.store.cacheWarning );
	assert.equal( state.puts.length, 1 );
} );

test( "a view changed on both sides is not sent again, and the newer document comes back", async ( context ) => {
	const { state } = server( context, document( "a", view( "a" ) ) );
	const writer    = writerFor( state );
	state.other( document( "a", view( "a", "Theirs" ) ) );

	const result = await save( writer, capture( writer, view( "a", "Mine" ), view( "a" ) ) );

	assert.equal( result.kind, "conflict" );
	assert.equal( result.kind === "conflict" && result.reason, "changed" );
	assert.equal( state.puts.length, 1 );
	assert.equal( writer.known().document?.views[ 0 ].name, "Theirs" );
	assert.equal( state.config?.views[ 0 ].name, "Theirs" );
} );

test( "a removed server copy is a deletion of the base and is not rebuilt", async ( context ) => {
	const { state, values } = server( context, document( "a", view( "a" ), view( "b" ) ) );
	const writer            = writerFor( state );
	state.other( null );

	const result = await save( writer, capture( writer, view( "a", "Mine" ), view( "a" ) ) );

	assert.equal( result.kind === "conflict" && result.reason, "deleted" );
	assert.equal( state.config, null );
	assert.equal( state.puts.length, 1 );
	assert.equal( writer.known().document, null );
	assert.equal( values.has( "general-data-dashboard.view-config-server.v1" ), false );
} );

test( "three collisions in a row are retried, and the next one stops the save", async ( context ) => {
	const { state } = server( context, document( "a", view( "a" ), view( "b" ) ) );
	const writer    = writerFor( state );
	let others      = 0;
	state.before    = () => state.other( document( "a", view( "a" ), view( "b", `Theirs ${ ++others }` ) ) );

	const result = await save( writer, capture( writer, view( "a", "Mine" ), view( "a" ) ) );

	assert.equal( result.kind, "busy" );
	assert.equal( state.puts.length, 4 );
	assert.equal( state.config?.views[ 0 ].name, "a" );
	assert.equal( writer.known().document?.views[ 1 ].name, "Theirs 4" );
} );

test( "a lost answer is acknowledged from the latest document without writing again", async ( context ) => {
	const { state } = server( context, document( "a", view( "a" ) ) );
	const writer    = writerFor( state );
	const mine      = view( "a", "Mine" );
	state.answer    = () => Promise.reject( new TypeError( "Failed to fetch" ) );
	await assert.rejects( save( writer, capture( writer, mine, view( "a" ) ) ), ViewNetworkError );
	state.answer    = null;
	const revision  = state.revision;

	const result = await save( writer, capture( writer, mine, view( "a" ) ) );

	assert.equal( result.kind, "saved" );
	assert.equal( state.puts.length, 2 );
	assert.equal( state.revision, revision );
} );

test( "an edit after a lost answer is not a conflict with this page's own save", async ( context ) => {
	const { state } = server( context, document( "a", view( "a" ) ) );
	const writer    = writerFor( state );
	state.answer    = () => Promise.reject( new TypeError( "Failed to fetch" ) );
	await assert.rejects( save( writer, capture( writer, view( "a", "Mine" ), view( "a" ) ) ), ViewNetworkError );
	state.answer    = null;

	const result = await save( writer, capture( writer, view( "a", "Mine, more" ), view( "a" ) ) );

	assert.equal( result.kind, "saved" );
	assert.equal( state.config?.views[ 0 ].name, "Mine, more" );
} );

test( "a conflict answer this build cannot read is an error, never a retry", async ( context ) => {
	for ( const [ body, expected ] of [
		[ { revision: "2" }, ViewResponseError ],
		[ { config: null }, ViewResponseError ],
		[ { revision: "2", config: { version: 99 } }, ViewUpdateRequiredError ],
		[ { error: "Newer dashboard needed.", updateRequired: true }, ViewUpdateRequiredError ],
	] as const ) {
		const { state } = server( context, document( "a", view( "a" ) ) );
		const writer    = writerFor( state );
		state.answer    = async () => Response.json( body, { status: 409 } );
		await assert.rejects( save( writer, capture( writer, view( "a", "Mine" ), view( "a" ) ) ), expected );
		assert.equal( state.puts.length, 1 );
	}
} );

test( "a stopped writer sends nothing more", async ( context ) => {
	const { state } = server( context, document( "a", view( "a" ) ) );
	const writer    = writerFor( state );
	writer.stop();
	await assert.rejects(
		save( writer, capture( writer, view( "a", "Mine" ), view( "a" ) ) ),
		ViewUpdateRequiredError
	);
	assert.equal( state.puts.length, 0 );
} );

test( "writes wait their turn, and a later one starts from what this page last wrote", async ( context ) => {
	const { state } = server( context, document( "a", view( "a" ) ) );
	const writer    = writerFor( state );
	const first     = save( writer, capture( writer, view( "a", "One" ), view( "a" ) ) );
	const second    = save( writer, capture( writer, view( "a", "Two" ), view( "a" ) ) );
	assert.equal( writer.busy(), true );

	const results = await Promise.all( [ first, second ] );

	assert.deepEqual(
		results.map( ( result ) => result.kind ),
		[ "saved", "saved" ]
	);
	assert.equal( state.puts.length, 2 );
	assert.equal( state.config?.views[ 0 ].name, "Two" );
	await new Promise( ( resolve ) => setImmediate( resolve ) );
	assert.equal( writer.busy(), false );
} );

test( "a delete asked for while a view was saving removes what that save wrote", async ( context ) => {
	const { state } = server( context, document( "a", view( "a" ), view( "b" ) ) );
	const writer    = writerFor( state );
	const saving    = save( writer, capture( writer, view( "a", "Mine" ), view( "a" ) ) );
	const removing  = writer.remove( { id: "a", seen: view( "a" ), mark: writer.mark( "a" ) }, canOpen, false );

	await saving;
	assert.equal( ( await removing ).kind, "deleted" );
	assert.deepEqual( state.config, document( "b", view( "b" ) ) );
} );

test( "a save queued before a delete of its view does not bring the view back", async ( context ) => {
	const { state } = server( context, document( "a", view( "a" ), view( "b" ) ) );
	const writer    = writerFor( state );
	const removing  = writer.remove( { id: "a", seen: view( "a" ), mark: writer.mark( "a" ) }, canOpen, false );
	const saving    = save( writer, capture( writer, view( "a", "Mine" ), view( "a" ) ) );

	await removing;
	assert.equal( ( await saving ).kind, "gone" );
	assert.deepEqual( state.config, document( "b", view( "b" ) ) );
} );

test( "delete redoes itself on a newer document, and refuses a view that changed", async ( context ) => {
	const { state } = server( context, document( "a", view( "a" ), view( "b" ) ) );
	const writer    = writerFor( state );
	const seen      = { id: "a", seen: view( "a" ) };
	state.other( document( "a", view( "a" ), view( "b", "Theirs" ) ) );
	assert.equal( ( await writer.remove( seen, canOpen, false ) ).kind, "deleted" );
	assert.deepEqual( state.config, document( "b", view( "b", "Theirs" ) ) );

	state.other( document( "b", view( "b", "Theirs" ), view( "c" ) ) );
	assert.equal( ( await writer.remove( { id: "b", seen: view( "b" ) }, canOpen, false ) ).kind, "changed" );
	assert.equal( state.config?.views.length, 2 );
} );

test( "delete keeps the only view a newer document has", async ( context ) => {
	const { state } = server( context, document( "a", view( "a" ), view( "b" ) ) );
	const writer    = writerFor( state );
	state.other( document( "a", view( "a" ) ) );
	assert.equal( ( await writer.remove( { id: "a", seen: view( "a" ) }, canOpen, false ) ).kind, "last" );
	assert.deepEqual( state.config, document( "a", view( "a" ) ) );
} );

test( "a view saved over a hidden view's id takes another one", async ( context ) => {
	const { state } = server( context, document( "a", hidden( "a" ) ) );
	const writer    = writerFor( state );
	const result    = await save( writer, capture( writer, view( "a", "Mine" ), null ) );
	assert.equal( result.kind === "saved" && result.view.id, "spare" );
	assert.deepEqual( state.config, document( "spare", hidden( "a" ), { ...view( "a", "Mine" ), id: "spare" } ) );
} );

// Two tabs with server storage off share this browser's copy.
async function localTabs( context: TestContext ) {
	const local = browser( context, async () => Response.json( { enabled: false } ) );
	local.values.set( cacheKey, JSON.stringify( document( "a", view( "a" ), view( "b" ) ) ) );
	const tabs  = [];
	for ( let tab = 0; tab < 2; tab++ ) {
		const loaded = await loadViewConfig( [ dataset ] );
		const writer = createViewWriter();
		writer.know( { document: loaded.document, store: loaded.store } );
		tabs.push( writer );
	}
	const names = () =>
		( JSON.parse( local.values.get( cacheKey )! ) as DashboardConfig ).views.map( ( item ) => item.name );
	return { ...local, tabs, names };
}

test( "without a server, two tabs saving different views both keep theirs", async ( context ) => {
	const {
		tabs: [ first, second ],
		names,
	} = await localTabs( context );
	const results = await Promise.all( [
		save( first, capture( first, view( "a", "First" ), view( "a" ) ) ),
		save( second, capture( second, view( "b", "Second" ), view( "b" ) ) ),
	] );
	assert.deepEqual(
		results.map( ( result ) => result.kind ),
		[ "saved", "saved" ]
	);
	assert.deepEqual( names(), [ "First", "Second" ] );
} );

test( "without a server, a view another tab changed conflicts", async ( context ) => {
	const {
		tabs: [ first, second ],
		names,
	} = await localTabs( context );
	await save( first, capture( first, view( "a", "First" ), view( "a" ) ) );
	const result = await save( second, capture( second, view( "a", "Second" ), view( "a" ) ) );
	assert.equal( result.kind === "conflict" && result.reason, "changed" );
	assert.deepEqual( names(), [ "First", "b" ] );
} );

test( "without a server, a write the browser refuses is a failure", async ( context ) => {
	const {
		tabs: [ first ],
		full,
		names,
	} = await localTabs( context );
	full.value = true;
	await assert.rejects( save( first, capture( first, view( "a", "First" ), view( "a" ) ) ), /Full/ );
	assert.deepEqual( names(), [ "a", "b" ] );
} );

test( "without a server, saved views this build cannot read stop the save", async ( context ) => {
	const {
		tabs: [ first ],
		values,
	} = await localTabs( context );
	values.set( cacheKey, '{"version":99}' );
	await assert.rejects( save( first, capture( first, view( "a", "First" ), view( "a" ) ) ), ViewUpdateRequiredError );
	assert.equal( values.get( cacheKey ), '{"version":99}' );
} );
