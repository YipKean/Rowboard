import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, beforeEach, test, type TestContext } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { isReceiptPage } from "@/features/notifications/contracts";
import { FIRST_SOURCE_ID } from "@/lib/datasets/liveSources";
import { receiverRead } from "@/server/receiverClient";
import {
	builtInReceiver,
	readBuiltIn,
	receiveNotification,
	type BuiltInReceiver,
} from "@/server/notifications/builtInReceiver";
import { createNotificationStore } from "@/server/notifications/store";

const uploadToken = "u".repeat( 32 );
const readToken   = "r".repeat( 32 );
const database    = new PGlite();
const store       = createNotificationStore( ( text, values ) => database.query( text, values ) );
const first       = { id: FIRST_SOURCE_ID, uploadToken, readToken };
const shop        = { id: "shop", uploadToken: "s".repeat( 32 ), readToken: "p".repeat( 32 ) };
const receiver    = { sources: [ first, shop ], complete: true, store };

function upload( changes: Record<string, unknown> = {} ) {
	return {
		schemaVersion: 2,
		eventId: randomUUID(),
		deviceId: "test-device",
		packageName: "com.test.bank",
		appName: "Test Bank",
		title: "Payment",
		text: "You have paid RM12.50 to Test Shop",
		bigText: null,
		postedAt: 1_766_600_000_000,
		notificationKey: "test-key",
		...changes,
	};
}

function send(
	body: unknown,
	headers: Record<string, string> = {},
	target: BuiltInReceiver | null = receiver
) {
	return receiveNotification(
		new Request( "http://localhost/api/webhook", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${ uploadToken }`,
				"Content-Type": "application/json; charset=utf-8",
				...headers,
			},
			body: typeof body === "string" ? body : JSON.stringify( body ),
		} ),
		target
	);
}

function read( path: string, token = readToken, sourceId: string | null = null ) {
	return readBuiltIn( sourceId, path, `Bearer ${ token }`, receiver );
}

function asShop( body: unknown ) {
	return send( body, { Authorization: `Bearer ${ shop.uploadToken }` } );
}

// Runs with these settings only, and puts the old ones back.
function useSettings( context: TestContext, settings: Record<string, string> ) {
	const names    = [ "WEBHOOK_BEARER_TOKEN", "DASHBOARD_BEARER_TOKEN", "DATABASE_URL", "LIVE_SOURCES" ];
	const original = names.map( ( name ) => [ name, process.env[ name ] ] as const );
	names.forEach( ( name ) => ( process.env[ name ] = settings[ name ] ?? "" ) );
	context.after( () =>
		original.forEach( ( [ name, value ] ) => {
			if ( value === undefined ) {
				delete process.env[ name ];
			} else {
				process.env[ name ] = value;
			}
		} )
	);
}

async function count() {
	const { rows } = await database.query<{ total: number }>(
		"SELECT count( * )::int AS total FROM notification_events"
	);
	return rows[ 0 ].total;
}

beforeEach( async () => {
	await store.apps( FIRST_SOURCE_ID );
	await database.query( "DELETE FROM notification_events" );
} );
after( () => database.close() );

test( "an upload is stored once and read back without the device details", async () => {
	const body                     = upload( { bigText: "Longer text", title: "Paid\0" } );
	const saved                    = await send( body );
	assert.equal( saved.status, 200 );
	const { receiptId, duplicate } = await saved.json();
	assert.equal( duplicate, false );

	const repeat = await send( body );
	assert.deepEqual( await repeat.json(), { ok: true, receiptId, duplicate: true } );
	assert.equal( ( await send( { ...body, text: "Changed" } ) ).status, 409 );
	assert.equal( await count(), 1 );

	const item     = await ( await read( `/api/notifications/${ receiptId }` ) ).json();
	assert.deepEqual( item, {
		receiptId,
		receivedAt: item.receivedAt,
		packageName: "com.test.bank",
		appName: "Test Bank",
		title: "Paid",
		text: "You have paid RM12.50 to Test Shop",
		postedAt: 1_766_600_000_000,
		processed: {
			state: "completed",
			kind: "transaction",
			amount: "12.50",
			currency: "MYR",
			direction: "debit",
			merchant: "Test Shop",
		},
		_rowboard: { bigText: "Longer text", rule: "tng.paid" },
	} );
	const { rows } = await database.query( "SELECT * FROM notification_events" );
	assert.doesNotMatch( JSON.stringify( rows ), /test-device|test-key/ );
} );

test( "the same event arriving twice at once is stored once", async () => {
	const body    = upload();
	const replies = await Promise.all( [ send( body ), send( body ), send( body ) ] );
	const results = await Promise.all( replies.map( ( reply ) => reply.json() ) );
	assert.equal( new Set( results.map( ( result ) => result.receiptId ) ).size, 1 );
	assert.equal( results.filter( ( result ) => !result.duplicate ).length, 1 );
	assert.equal( await count(), 1 );
} );

test( "two phones on one address keep their notifications apart", async () => {
	const body   = upload();
	const mine   = await ( await send( body ) ).json();
	// The same event from another phone is that phone's own record, not a repeat or a conflict.
	const theirs = await ( await asShop( { ...body, title: "Till", packageName: "com.shop.till" } ) ).json();
	assert.equal( theirs.duplicate, false );
	assert.notEqual( theirs.receiptId, mine.receiptId );
	assert.equal( ( await asShop( { ...body, title: "Till", packageName: "com.shop.till" } ) ).status, 200 );
	assert.equal( ( await asShop( { ...body, title: "Changed" } ) ).status, 409 );
	assert.equal( await count(), 2 );

	const own: unknown[][] = [
		[ null, readToken, mine.receiptId, theirs.receiptId, "com.test.bank" ],
		[ "shop", shop.readToken, theirs.receiptId, mine.receiptId, "com.shop.till" ],
	];
	for ( const [ sourceId, token, ownId, otherId, packageName ] of own as [string | null, ...string[]][] ) {
		const list = await ( await read( "/api/notifications", token, sourceId ) ).json();
		assert.deepEqual(
			list.items.map( ( item: { receiptId: string } ) => item.receiptId ),
			[ ownId ]
		);
		const apps = await ( await read( "/api/notification-apps", token, sourceId ) ).json();
		assert.deepEqual(
			apps.items.map( ( app: { packageName: string } ) => app.packageName ),
			[ packageName ]
		);
		assert.equal( ( await read( `/api/notifications/${ ownId }`, token, sourceId ) ).status, 200 );
		assert.equal( ( await read( `/api/notifications/${ otherId }`, token, sourceId ) ).status, 404 );
	}
} );

test( "another source's token is refused on every read, and read tokens cannot upload", async () => {
	const { receiptId } = await ( await asShop( upload() ) ).json();
	for ( const path of [ "/api/notifications", "/api/notification-apps", `/api/notifications/${ receiptId }` ] ) {
		assert.equal( ( await read( path, shop.readToken, null ) ).status, 403, path );
		assert.equal( ( await read( path, readToken, "shop" ) ).status, 403, path );
		assert.equal( ( await read( path, shop.uploadToken, "shop" ) ).status, 403, path );
		assert.equal( ( await read( path, shop.readToken, "unknown" ) ).status, 403, path );
	}
	assert.equal( ( await send( upload(), { Authorization: `Bearer ${ shop.readToken }` } ) ).status, 403 );
	assert.equal( await count(), 1 );
} );

test( "a source keeps its records when its tokens are replaced", async () => {
	await asShop( upload( { title: "Before" } ) );
	const replaced = { id: "shop", uploadToken: "n".repeat( 32 ), readToken: "m".repeat( 32 ) };
	const target   = { ...receiver, sources: [ first, replaced ] };
	assert.equal( ( await send( upload(), { Authorization: `Bearer ${ shop.uploadToken }` }, target ) ).status, 403 );
	const page     = await readBuiltIn( "shop", "/api/notifications", `Bearer ${ replaced.readToken }`, target );
	assert.deepEqual(
		( await page.json() ).items.map( ( item: { title: string } ) => item.title ),
		[ "Before" ]
	);
} );

test( "a phone keeps its message while an entry with a mistake is left out", async () => {
	const target  = { ...receiver, sources: [ first ], complete: false };
	const headers = { Authorization: `Bearer ${ shop.uploadToken }` };
	assert.equal( ( await send( upload(), headers, target ) ).status, 503 );
	assert.equal( ( await send( upload(), { Authorization: "" }, target ) ).status, 401 );
	assert.equal( ( await send( upload(), {}, target ) ).status, 200 );
	assert.equal( await count(), 1 );
} );

test( "uploads without the upload token are refused and store nothing", async () => {
	assert.equal( ( await send( upload(), { Authorization: "" } ) ).status, 401 );
	assert.equal( ( await send( upload(), { Authorization: "Bearer wrong" } ) ).status, 403 );
	assert.equal( ( await send( upload(), { Authorization: `Bearer ${ readToken }` } ) ).status, 403 );
	assert.equal( await count(), 0 );
} );

test( "bodies the phone app would not send are refused", async () => {
	for ( const body of [
		null,
		[],
		upload( { schemaVersion: 1 } ),
		upload( { eventId: "not-a-uuid" } ),
		upload( { packageName: "" } ),
		upload( { postedAt: -1 } ),
		upload( { postedAt: "1" } ),
		upload( { text: "a".repeat( 65_537 ) } ),
		upload( { deviceId: 5 } ),
		upload( { extra: true } ),
	] ) {
		assert.equal( ( await send( body ) ).status, 400, JSON.stringify( body )?.slice( 0, 80 ) );
	}
	assert.equal( ( await send( "{" ) ).status, 400 );
	assert.equal( ( await send( upload(), { "Content-Type": "text/plain" } ) ).status, 415 );
	assert.equal( ( await send( "x".repeat( 1024 * 1024 + 1 ) ) ).status, 413 );
	assert.equal( await count(), 0 );
} );

test( "codes, sign-ins and approvals are refused; ordinary payments are not", async () => {
	for ( const text of [
		"Your OTP is 123456",
		"Kod pengesahan anda 123456",
		"New login detected on your account",
		"Please tap to confirm this transfer",
		"Secure2u request",
		"O\u200bTP 123456",
	] ) {
		assert.equal( ( await send( upload( { text } ) ) ).status, 422, text );
	}
	assert.equal( ( await send( upload( { text: "Payment of RM5 at Stackotp Cafe" } ) ) ).status, 200 );
	assert.equal( await count(), 1 );
} );

test( "the list pages newest first without gaps, and filters by app", async () => {
	for ( let index = 0; index < 5; index++ ) {
		const other = index % 2 ? { packageName: "com.test.chat", appName: "Test Chat" } : {};
		await send( upload( { title: `Item ${ index }`, text: "a".repeat( 300 ), ...other } ) );
	}
	// All in one millisecond, so only the receipt ID can order them.
	await database.query(
		"UPDATE notification_events SET received_at = '2026-01-02T03:04:05.006Z' WHERE title <> 'Item 4'"
	);

	const seen: string[]    = [];
	let next: string | null = "";
	while ( next !== null ) {
		const page = await ( await read( `/api/notifications?limit=2${ next && `&before=${ next }` }` ) ).json();
		assert.ok( isReceiptPage( page ) );
		seen.push( ...page.items.map( ( item ) => String( item.title ) ) );
		assert.equal( String( page.items[ 0 ].text ).length, 240 );
		next       = page.nextCursor;
	}
	assert.equal( seen[ 0 ], "Item 4" );
	assert.deepEqual( seen.toSorted(), [ "Item 0", "Item 1", "Item 2", "Item 3", "Item 4" ] );

	const chat = await ( await read( "/api/notifications?packageName=com.test.chat" ) ).json();
	assert.deepEqual( chat.items.length, 2 );
	assert.deepEqual( await ( await read( "/api/notification-apps" ) ).json(), {
		items: [
			{ packageName: "com.test.bank", appName: "Test Bank" },
			{ packageName: "com.test.chat", appName: "Test Chat" },
		],
	} );
} );

test( "the rules setting changes notifications that are already stored", async ( context ) => {
	const original = process.env.NOTIFICATION_RULES;
	const logged   = context.mock.method( console, "error", () => {} );
	const amounts  = async ( setting: string ) => {
		process.env.NOTIFICATION_RULES = setting;
		const { items }                = await ( await read( "/api/notifications" ) ).json();
		for ( const item of items ) {
			const detail = await ( await read( `/api/notifications/${ item.receiptId }` ) ).json();
			assert.deepEqual( detail.processed, item.processed );
		}
		return items.map( ( item: { processed?: { amount: string | null } } ) => item.processed?.amount );
	};
	await send( upload( { bigText: "You have paid RM7.00 to A Shop With A Longer Name" } ) );
	// Both can arrive in one millisecond, which would leave their order to the receipt ID.
	await database.query( "UPDATE notification_events SET received_at = '2026-01-02T03:04:05.006Z'" );
	await send( upload( { text: `You've transferred RM 25.00 to Some Body.\n${ "a".repeat( 300 ) }` } ) );
	try {
		assert.deepEqual( await amounts( "" ), [ "25.00", "7.00" ] );
		assert.deepEqual( await amounts( "off" ), [ undefined, undefined ] );
		assert.deepEqual( await amounts( "TNG" ), [ null, "7.00" ] );
		assert.deepEqual( await amounts( "tng, mae" ), [ "25.00", "7.00" ] );
		assert.equal( logged.mock.callCount(), 0 );
		assert.deepEqual( await amounts( "mae,tgn" ), [ "25.00", null ] );
		assert.match( String( logged.mock.calls[ 0 ].arguments[ 0 ] ), /unknown names: tgn\./ );
		assert.deepEqual( await amounts( "false" ), [ undefined, undefined ] );
	} finally {
		if ( original === undefined ) {
			delete process.env.NOTIFICATION_RULES;
		} else {
			process.env.NOTIFICATION_RULES = original;
		}
	}
} );

test( "reads need the read token and a well-formed request", async () => {
	assert.equal( ( await read( "/api/notifications", "wrong" ) ).status, 403 );
	assert.equal( ( await read( "/api/notifications", uploadToken ) ).status, 403 );
	assert.equal( ( await read( "/api/notifications?before=nonsense" ) ).status, 400 );
	assert.equal( ( await read( `/api/notifications/${ randomUUID() }` ) ).status, 404 );
	assert.equal( ( await read( "/api/notifications/------------------------------------" ) ).status, 404 );
} );

test( "a failing database asks the phone to retry, says nothing private, and recovers", async ( context ) => {
	const logged = context.mock.method( console, "error", () => {} );
	let broken   = true;
	const flaky  = createNotificationStore( ( text, values ) =>
		broken
			? Promise.reject( Object.assign( new Error( "private row text" ), { code: "57P01" } ) )
			: database.query( text, values )
	);
	const reply  = await send( upload(), {}, { ...receiver, store: flaky } );
	assert.equal( reply.status, 503 );
	assert.doesNotMatch( await reply.text(), /private/ );
	assert.doesNotMatch( JSON.stringify( logged.mock.calls.map( ( call ) => call.arguments ) ), /private/ );
	broken       = false;
	assert.equal( ( await send( upload(), {}, { ...receiver, store: flaky } ) ).status, 200 );
} );

const unreachable = "postgres://127.0.0.1:1/none";

function entry( changes: Record<string, unknown> = {} ) {
	const { id, uploadToken: sends, readToken: reads } = shop;
	return JSON.stringify( [ { id, label: "Shop phone", uploadToken: sends, readToken: reads, ...changes } ] );
}

test( "the receiver is the first source, and sources with an address are read there", async ( context ) => {
	useSettings( context, {
		WEBHOOK_BEARER_TOKEN: uploadToken,
		DASHBOARD_BEARER_TOKEN: readToken,
		DATABASE_URL: unreachable,
		LIVE_SOURCES: JSON.stringify( [ { id: "till", label: "Till", url: "https://till.example.com" } ] ),
	} );
	const upstream = context.mock.method( globalThis, "fetch", async () => Response.json( { items: [] } ) );
	const ask      = ( sourceId: string | null, token: string ) =>
		receiverRead( sourceId, "/api/notifications", `Bearer ${ token }`, AbortSignal.timeout( 1000 ) );

	// The wrong token is refused here, without asking any address.
	assert.equal( ( await ask( null, "till-token" ) )?.status, 403 );
	assert.equal( upstream.mock.callCount(), 0 );
	assert.equal( ( await ask( "till", "till-token" ) )?.status, 200 );
	assert.deepEqual(
		upstream.mock.calls.map( ( call ) => String( ( call.arguments as unknown[] )[ 0 ] ) ),
		[ "https://till.example.com/api/notifications" ]
	);
	assert.equal( await ask( "unknown", readToken ), null );
} );

test( "a listed source with tokens is kept here, with or without the first one", async ( context ) => {
	const upstream = context.mock.method( globalThis, "fetch", async () => Response.json( { items: [] } ) );
	const ask      = ( sourceId: string | null, token: string ) =>
		receiverRead( sourceId, "/api/notifications", `Bearer ${ token }`, AbortSignal.timeout( 1000 ) );
	const settings = { DATABASE_URL: unreachable, LIVE_SOURCES: entry() };
	useSettings( context, {
		...settings,
		WEBHOOK_BEARER_TOKEN: uploadToken,
		DASHBOARD_BEARER_TOKEN: readToken,
	} );
	const both     = builtInReceiver();
	assert.ok( both && both !== "misconfigured" );
	assert.deepEqual( both.sources, [ first, shop ] );
	assert.equal( ( await ask( "shop", readToken ) )?.status, 403 );
	assert.equal( ( await ask( null, shop.readToken ) )?.status, 403 );
	assert.equal( upstream.mock.callCount(), 0 );

	process.env.WEBHOOK_BEARER_TOKEN = "";
	const alone                      = builtInReceiver();
	assert.ok( alone && alone !== "misconfigured" );
	assert.deepEqual( alone.sources, [ shop ] );
	assert.equal( ( await ask( null, "any" ) )?.status, 200 );
	assert.equal( upstream.mock.callCount(), 1 );
} );

test( "settings turn the receiver on, and unsafe ones close it", async ( context ) => {
	const logged = context.mock.method( console, "error", () => {} );
	context.mock.method( console, "warn", () => {} );
	const safe   = {
		WEBHOOK_BEARER_TOKEN: uploadToken,
		DASHBOARD_BEARER_TOKEN: readToken,
		DATABASE_URL: unreachable,
	};
	useSettings( context, { ...safe, WEBHOOK_BEARER_TOKEN: "" } );
	assert.equal( builtInReceiver(), null );
	assert.equal( ( await send( upload(), {}, null ) ).status, 404 );
	for ( const change of [
		{ DASHBOARD_BEARER_TOKEN: "" },
		{ DATABASE_URL: "" },
		{ DASHBOARD_BEARER_TOKEN: uploadToken },
		{ WEBHOOK_BEARER_TOKEN: "short" },
		{ LIVE_SOURCES: entry( { uploadToken } ) },
		{ LIVE_SOURCES: entry( { uploadToken: readToken } ) },
		{ LIVE_SOURCES: entry( { readToken } ) },
		{ LIVE_SOURCES: entry( { readToken: shop.uploadToken } ) },
		{ LIVE_SOURCES: entry( { readToken: "short" } ) },
	] ) {
		Object.assign( process.env, safe, { LIVE_SOURCES: "" }, change );
		assert.equal( builtInReceiver(), "misconfigured", JSON.stringify( Object.keys( change ) ) );
		assert.equal(
			( await receiveNotification( new Request( "http://localhost" ), "misconfigured" ) ).status,
			503
		);
		const reply = await receiverRead(
			null,
			"/api/notifications",
			`Bearer ${ readToken }`,
			AbortSignal.timeout( 1000 )
		);
		assert.equal( reply?.status, 503 );
	}
	assert.match( String( ( logged.mock.calls[ 0 ].arguments as unknown[] )[ 0 ] ), /closed.*DATABASE_URL/ );
	Object.assign( process.env, safe, { LIVE_SOURCES: "" } );
	assert.equal( typeof builtInReceiver(), "object" );
	// A list nobody can read may hold the only source, so its phone must not be told "not found".
	Object.assign( process.env, { WEBHOOK_BEARER_TOKEN: "", LIVE_SOURCES: "[{" } );
	assert.equal( builtInReceiver(), "misconfigured" );
} );

test( "the list sends the wording it cuts off, and only then", async () => {
	const long  = `You earned 7 points at ${ "Kopi ".repeat( 60 ) }Corner`;
	await send( upload( { text: long } ) );
	await send( upload( { text: "Short", bigText: "Short" } ) );
	const items = ( await ( await read( "/api/notifications" ) ).json() ).items as Record<string, unknown>[];
	const cut   = items.find( ( item ) => item.text !== "Short" )!;
	assert.equal( ( cut.text as string ).length, 240 );
	assert.deepEqual( cut._rowboard, { text: long } );
	assert.ok( !( "_rowboard" in items.find( ( item ) => item.text === "Short" )! ) );
	const whole = await ( await read( `/api/notifications/${ cut.receiptId }` ) ).json();
	assert.equal( whole.text, long );
	assert.ok( !( "_rowboard" in whole ) );
} );
