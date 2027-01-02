import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { addGroup } from "@/lib/messageFormats/changes";
import { loadFormats, saveFormats } from "@/features/messageFormats/formatStorage";
import { isDemoVisitor } from "@/lib/session/session";

const localKey = "general-data-dashboard.message-formats.v1@signed-out";

type Answer = () => Promise<Response>;

// The page keeps the first scope it reads, so this file is one browser without an account, on a server
// that has accounts. An account whose session ended is in formatStorage.test.ts.
function fakeBrowser( context: TestContext, first: Answer ) {
	const values            = new Map( [ [ "general-data-dashboard.workspace-scope.v1", "signed-out" ] ] );
	const before            = Object.getOwnPropertyDescriptor( globalThis, "localStorage" );
	Object.defineProperty( globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: ( key: string ) => values.get( key ) ?? null,
			setItem: ( key: string, value: string ) => void values.set( key, value ),
			removeItem: ( key: string ) => void values.delete( key ),
		},
	} );
	context.after( () => before && Object.defineProperty( globalThis, "localStorage", before ) );
	const methods: string[] = [];
	const server            = { answer: first };
	context.mock.method( globalThis, "fetch", async ( _url: string, options: RequestInit ) => {
		methods.push( options.method ?? "GET" );
		return server.answer();
	} );
	return { values, methods, server };
}

const refused =
	( extra: object ): Answer =>
	async () =>
		Response.json( { signedIn: false, ...extra }, { status: 401 } );
const names   = ( loaded: Awaited<ReturnType<typeof loadFormats>> ) =>
	loaded.document.groups.map( ( { name } ) => name );

test( "a demo visitor's formats are saved in this browser and never sent", async ( context ) => {
	const { values, methods } = fakeBrowser( context, refused( { demo: true } ) );
	const loaded              = await loadFormats();
	assert.deepEqual( [ loaded.place, loaded.readOnly, loaded.demo ], [ "browser", null, true ] );
	const saved               = await saveFormats( loaded, addGroup( "a", "Shops" ) );
	assert.ok( saved.ok );
	assert.deepEqual(
		[ saved.loaded.place, saved.loaded.demo, names( saved.loaded ) ],
		[ "browser", true, [ "Shops" ] ]
	);
	assert.ok( values.has( localKey ) );
	assert.deepEqual( names( await loadFormats() ), [ "Shops" ] );
	assert.deepEqual( new Set( methods ), new Set( [ "GET" ] ) );
} );

test( "without the demo the same browser still has to sign in", async ( context ) => {
	for ( const extra of [ {}, { demo: false }, { demo: "true" } ] ) {
		const { values } = fakeBrowser( context, refused( extra ) );
		const loaded     = await loadFormats();
		assert.deepEqual( [ loaded.place, loaded.readOnly, loaded.demo ], [ "server", "signedOut", undefined ] );
		assert.equal( values.has( localKey ), false );
	}
	const { server } = fakeBrowser( context, async () => new Response( "no JSON", { status: 401 } ) );
	assert.equal( ( await loadFormats() ).readOnly, "signedOut" );
	server.answer    = async () => Promise.reject( new TypeError( "offline" ) );
	assert.deepEqual( ( ( { place, readOnly } ) => [ place, readOnly ] )( await loadFormats() ), [
		"server",
		"offline",
	] );
} );

test( "a demo visitor's formats keep reading offline, and wait for the server to change", async ( context ) => {
	const { server } = fakeBrowser( context, refused( { demo: true } ) );
	await saveFormats( await loadFormats(), addGroup( "a", "Shops" ) );
	server.answer    = async () => Promise.reject( new TypeError( "offline" ) );
	const loaded     = await loadFormats();
	assert.deepEqual( [ names( loaded ), loaded.readOnly ], [ [ "Shops" ], "offline" ] );
	// The demo was switched off since.
	server.answer    = refused( {} );
	assert.equal( ( await loadFormats() ).readOnly, "signedOut" );
} );

test( "only a visitor without an account on a demo counts as one", ( context ) => {
	fakeBrowser( context, refused( {} ) );
	assert.equal( isDemoVisitor( { status: "signedOut", demo: true } ), true );
	assert.equal( isDemoVisitor( { status: "signedOut" } ), false );
	assert.equal( isDemoVisitor( { status: "loading" } ), false );
	assert.equal( isDemoVisitor( { status: "unavailable" } ), false );
	for ( const role of [ "owner", "editor", "viewer" ] as const ) {
		assert.equal(
			isDemoVisitor( { status: "signedIn", username: "kim", role, scope: "0123456789abcdef" } ),
			false
		);
	}
} );
