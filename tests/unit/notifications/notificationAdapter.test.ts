import assert from "node:assert/strict";
import { test } from "node:test";
import { assertPagedSession } from "../../support/sessionConformance";
import { createNotificationProvider } from "@/features/notifications/notificationAdapter";
import { REMEMBERED_TOKEN, type SourceCredential } from "@/lib/datasets/contracts";
import { activateFormats } from "@/lib/messageFormats/apply";
import { createFormatDesk } from "@/lib/messageFormats/recentMessages";
import { customFieldId } from "@/lib/messageFormats/wording";

const receipts      = createNotificationProvider().datasets.receipts;
const createSession = ( credential: string ) =>
	receipts.createSession( { sourceId: "receiver-fixture", credential } );

const item = {
	receiptId: "receipt-1",
	receivedAt: "2026-09-28T10:00:00.000Z",
	packageName: "com.example.demo",
	appName: "Demo app",
	title: "A title",
	text: "A message",
	postedAt: 1_758_000_000_000,
};

test( "the notification provider conforms to the paged dataset session contract", async ( context ) => {
	const continuation = "receiver-cursor+/=?";
	const older        = { ...item, receiptId: "receipt-2" };
	context.mock.method( globalThis, "fetch", async ( input: string ) => {
		const url    = new URL( input, "http://dashboard.test" );
		if ( url.pathname === "/api/notification-apps" ) {
			return Response.json( { items: [] } );
		}
		if ( url.pathname === "/api/notifications/receipt-1" ) {
			return Response.json( item );
		}
		if ( url.pathname === "/api/notifications/missing" ) {
			return new Response( null, { status: 404 } );
		}
		const before = url.searchParams.get( "before" );
		if ( before !== null ) {
			assert.equal( before, continuation );
			return Response.json( { items: [ older ], nextCursor: null } );
		}
		return Response.json( { items: [ item ], nextCursor: continuation } );
	} );
	await assertPagedSession( { ...receipts.definition, id: "notifications" }, () =>
		createSession( "memory-token" )
	);
} );

test( "every read names its own source, except the first one, which needs no name", async ( context ) => {
	const calls: { url: string; token: string }[] = [];
	context.mock.method( globalThis, "fetch", async ( url: string, options: RequestInit ) => {
		calls.push( { url, token: ( options.headers as Record<string, string> ).Authorization } );
		if ( url.includes( "notification-apps" ) ) {
			return Response.json( { items: [] } );
		}
		return Response.json( url.includes( "receipt-1" ) ? item : { items: [ item ], nextCursor: null } );
	} );
	const signal                                  = new AbortController().signal;
	for ( const [ sourceId, credential ] of [
		[ "shop", "token-shop" ],
		[ "configured-notification-receiver", "token-first" ],
	] ) {
		const session = receipts.createSession( { sourceId, credential } );
		await session.read( { limit: 5, cursor: null, filters: [] }, signal );
		await session.readDetail!( "receipt-1", signal );
	}
	assert.deepEqual( calls, [
		{ url: "/api/notifications?limit=5&source=shop", token: "Bearer token-shop" },
		{ url: "/api/notification-apps?source=shop", token: "Bearer token-shop" },
		{ url: "/api/notifications/receipt-1?source=shop", token: "Bearer token-shop" },
		{ url: "/api/notifications?limit=5", token: "Bearer token-first" },
		{ url: "/api/notification-apps", token: "Bearer token-first" },
		{ url: "/api/notifications/receipt-1", token: "Bearer token-first" },
	] );
} );

test( "notification adapter exposes a validated generic dataset and app choices", async () => {
	const original        = globalThis.fetch;
	const calls: string[] = [];
	globalThis.fetch      = async ( input ) => {
		const path = String( input );
		calls.push( path );
		if ( path.includes( "notification-apps" ) ) {
			return Response.json( { items: [ { packageName: "com.example.demo", appName: "Demo app" } ] } );
		}
		return Response.json( { items: [ item ], nextCursor: "older" } );
	};
	try {
		const page = await createSession( "memory-token" ).read(
			{
				limit: 50,
				cursor: null,
				filters: [ { fieldId: "packageName", operator: "equals", value: "com.example.demo" } ],
			},
			new AbortController().signal
		);
		assert.equal( page.records[ 0 ].receiptId, "receipt-1" );
		assert.deepEqual( page.options?.packageName, [ { value: "com.example.demo", label: "Demo app" } ] );
		assert.equal( calls.length, 2 );
		assert.ok( calls.some( ( path ) => path.includes( "packageName=com.example.demo" ) ) );
	} finally {
		globalThis.fetch = original;
	}
} );

test( "notification adapter passes the source's classification through as plain fields", async () => {
	const original   = globalThis.fetch;
	const processed  = {
		state: "completed",
		kind: "transaction",
		amount: "12.50",
		currency: "MYR",
		direction: "debit",
		merchant: "Example shop",
	};
	globalThis.fetch = async ( input ) =>
		String( input ).includes( "notification-apps" )
			? Response.json( { items: [] } )
			: Response.json( {
					items: [
						{ ...item, processed },
						{ ...item, receiptId: "receipt-2" },
					],
					nextCursor: null,
				} );
	try {
		const page = await createSession( "memory-token" ).read(
			{ limit: 50, cursor: null, filters: [] },
			new AbortController().signal
		);
		const pick = ( index: number ) => {
			const { amount, processedAmount, direction, merchant, currency } = page.records[ index ];
			return { amount, processedAmount, direction, merchant, currency };
		};
		assert.deepEqual( pick( 0 ), {
			amount: "MYR 12.50",
			processedAmount: 12.5,
			direction: "debit",
			merchant: "Example shop",
			currency: "MYR",
		} );
		assert.deepEqual( pick( 1 ), {
			amount: null,
			processedAmount: null,
			direction: null,
			merchant: null,
			currency: null,
		} );
	} finally {
		globalThis.fetch = original;
	}
} );

test( "notification adapter rejects source records without an identity at the client boundary", async () => {
	const original   = globalThis.fetch;
	globalThis.fetch = async ( input ) =>
		String( input ).includes( "notification-apps" )
			? Response.json( { items: [] } )
			: Response.json( { items: [ { ...item, receiptId: null } ], nextCursor: null } );
	try {
		await assert.rejects(
			createSession( "memory-token" ).read(
				{ limit: 50, cursor: null, filters: [] },
				new AbortController().signal
			),
			{ code: "invalid-response", message: /source returned invalid data/ }
		);
	} finally {
		globalThis.fetch = original;
	}
} );

async function readRecords( items: unknown[] ) {
	const original   = globalThis.fetch;
	globalThis.fetch = async ( input ) =>
		String( input ).includes( "notification-apps" )
			? Response.json( { items: [] } )
			: Response.json( { items, nextCursor: null } );
	try {
		const page = await createSession( "memory-token" ).read(
			{ limit: 50, cursor: null, filters: [] },
			new AbortController().signal
		);
		return page.records;
	} finally {
		globalThis.fetch = original;
	}
}

const completed = {
	state: "completed",
	kind: "transaction",
	currency: "MYR",
	direction: "debit",
	merchant: "Shop",
};

test( "the legacy amount fields keep their values for decimal, pending and missing amounts", async () => {
	const records = await readRecords( [
		{ ...item, receiptId: "r1", processed: { ...completed, amount: "10.00" } },
		{ ...item, receiptId: "r2", processed: { ...completed, amount: "18.90" } },
		{ ...item, receiptId: "r3", processed: { ...completed, state: "pending", kind: null, amount: null } },
	] );
	assert.deepEqual(
		records.map( ( record ) => [ record.amount, record.processedAmount ] ),
		[
			[ "MYR 10.00", 10 ],
			[ "MYR 18.90", 18.9 ],
			[ "Pending", null ],
		]
	);
	assert.deepEqual( records[ 0 ].receivedAt, item.receivedAt );
	assert.equal( records[ 0 ].postedAt, item.postedAt );
} );

test( "fields outside the legacy mapping are discovered under their path ids", async () => {
	const [ record ] = await readRecords( [
		{
			...item,
			amount: 7,
			extra: { "a.b": 1 },
			processed: { ...completed, amount: "1.00", reference: "00123" },
		},
	] );
	assert.equal( record[ "@processed/reference" ], "00123" );
	assert.equal( record[ "@processed/state" ], "completed" );
	assert.equal( record[ "@processed/kind" ], "transaction" );
	assert.equal( record[ "@extra/a.b" ], 1 );
	assert.equal( record[ "@amount" ], 7 );
	assert.equal( record.amount, "MYR 1.00" );
	assert.equal( "@processed/amount" in record, false );
	assert.equal( "@receiptId" in record, false );
} );

test( "a malformed optional value leaves the row, empties the typed cell and keeps the raw value", async () => {
	const [ record ] = await readRecords( [
		{ ...item, postedAt: "soon", processed: { ...completed, amount: "abc" } },
	] );
	assert.equal( record.receiptId, "receipt-1" );
	assert.equal( record.processedAmount, null );
	assert.equal( record.amount, null );
	assert.equal( record.postedAt, null );
	assert.deepEqual( record[ "@" ], { "@postedAt": "soon", "@processed/amount": "abc" } );
} );

test( "a receipt without a usable id still fails the read", async () => {
	for ( const receiptId of [ "", undefined, 5 ] ) {
		await assert.rejects( readRecords( [ { ...item, receiptId } ] ), {
			code: "invalid-response",
			message: /source returned invalid data/,
		} );
	}
} );

test( "only a remembered read tells a missing token from a refused one", async ( context ) => {
	const read = async ( credential: SourceCredential, status: number, code: string ) => {
		const sent: RequestInit[] = [];
		context.mock.method( globalThis, "fetch", async ( _url: string, options: RequestInit ) => {
			sent.push( options );
			return Response.json( { code }, { status } );
		} );
		const session             = receipts.createSession( { sourceId: "shop", credential } );
		const signal              = new AbortController().signal;
		const failure             = await session.read( { limit: 1, cursor: null, filters: [] }, signal ).then(
			() => null,
			( error ) => error.code
		);
		return { failure, authorized: sent.some( ( options ) => "Authorization" in ( options.headers ?? {} ) ) };
	};
	assert.deepEqual( await read( REMEMBERED_TOKEN, 401, "unauthorized" ), {
		failure: "authentication-required",
		authorized: false,
	} );
	assert.equal( ( await read( REMEMBERED_TOKEN, 401, "receiver_401" ) ).failure, "authentication-rejected" );
	assert.equal( ( await read( REMEMBERED_TOKEN, 403, "receiver_403" ) ).failure, "authentication-rejected" );
	assert.equal( ( await read( REMEMBERED_TOKEN, 503, "unavailable" ) ).failure, "unavailable" );
	assert.deepEqual( await read( "typed-token", 401, "unauthorized" ), {
		failure: "authentication-rejected",
		authorized: true,
	} );
} );

const typed = activateFormats( {
	version: 1,
	builtInOff: [ "tng" ],
	fields: { points: { type: "number" } },
	groups: [
		{
			id: "g1",
			name: "Shops",
			formats: [
				{
					id: "f1",
					wording: "Paid RM{amount} at {merchant}, {points} points",
					from: { sourceId: null, packageName: null },
					direction: "debit",
					currency: null,
					merchant: null,
				},
			],
		},
	],
} );

test( "records are read with the formats on the desk, in the list and the detail", async ( context ) => {
	const whole   = "Paid RM18.90 at Kopi Corner, 19 points";
	const cutOff  = { ...item, text: "Paid RM18.90 at Kopi…", _rowboard: { text: whole } };
	const ruled   = {
		...item,
		receiptId: "receipt-2",
		processed: {
			state: "completed",
			kind: "transaction",
			amount: "5.00",
			currency: "MYR",
			direction: "debit",
			merchant: "Shop",
		},
		_rowboard: { rule: "tng.paid" },
	};
	context.mock.method( globalThis, "fetch", async ( url: string ) => {
		if ( url.includes( "notification-apps" ) ) {
			return Response.json( { items: [ { packageName: item.packageName, appName: item.appName } ] } );
		}
		return Response.json(
			url.includes( "receipt-1" ) ? cutOff : { items: [ cutOff, ruled ], nextCursor: null }
		);
	} );
	const desk    = createFormatDesk();
	const session = createNotificationProvider( desk ).datasets.receipts.createSession( {
		sourceId: "shop",
		credential: "token",
	} );
	const read    = async () => {
		const request = { limit: 25, cursor: null, filters: [] };
		return ( await session.read( request, new AbortController().signal ) ).records;
	};

	const before = await read();
	assert.deepEqual(
		before.map( ( { amount } ) => amount ),
		[ null, "MYR 5.00" ]
	);

	desk.use( typed );
	const after  = await read();
	assert.deepEqual(
		after.map( ( { amount } ) => amount ),
		[ "MYR 18.90", null ]
	);
	assert.equal( after[ 0 ].merchant, "Kopi Corner" );
	assert.equal( after[ 0 ][ customFieldId( "points" ) ], 19 );
	const detail = await session.readDetail!( "receipt-1", new AbortController().signal );
	assert.equal( detail[ customFieldId( "points" ) ], 19 );
	assert.ok( [ ...before, ...after, detail ].every( ( record ) => !JSON.stringify( record ).includes( "_rowboard" ) ) );

	const recent = desk.recent();
	assert.deepEqual(
		recent.messages.map( ( { id, text, rule } ) => [ id, text, rule ] ),
		[
			[ "receipt-1", whole, null ],
			[ "receipt-2", item.text, "tng.paid" ],
		]
	);
	assert.deepEqual( recent.apps, [ { packageName: item.packageName, appName: item.appName } ] );
} );
