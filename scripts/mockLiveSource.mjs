// Mock live source for trying the dashboard without a real one: a compatible
// HTTP API backed by a local SQLite file, plus a dashboard (`next start`) pointed at it with its own
// DATA_DIR, so mock fields never reach the real workspace's source-fields.json.
// Usage: npm run build (once), then `node scripts/mockLiveSource.mjs [--reset]`.
import { spawn } from "node:child_process";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const root          = path.resolve( import.meta.dirname, ".." );
const token         = process.env.MOCK_RECEIVER_TOKEN || "mock-read-token";
const receiverPort  = Number( process.env.MOCK_RECEIVER_PORT || 3200 );
const dashboardPort = Number( process.env.MOCK_DASHBOARD_PORT || 3003 );
const dataDir       = path.join( root, "data", "mock-live-source" );

const apps = [
	{ packageName: "com.mock.bank", appName: "Mock Bank" },
	{ packageName: "com.mock.wallet", appName: "Mock Wallet" },
	{ packageName: "com.mock.chat", appName: "Mock Chat" },
];

const merchants = [ "Kedai Kopi Ah Seng", "Grocer Lane", "Metro Transit", "Corner Pharmacy", "Noodle House" ];

function _message( app, direction, amount, merchant ) {
	if ( app.packageName === "com.mock.chat" ) {
		return "Mock chat message. No financial data.";
	}
	if ( direction === "credit" ) {
		return `Received RM ${ amount } from ${ merchant }.`;
	}
	return `Paid RM ${ amount } to ${ merchant }.`;
}

function _receipt( index, receivedAt ) {
	const app       = apps[ index % 3 ];
	const merchant  = merchants[ index % merchants.length ];
	const amount    = ( ( ( index * 7.35 ) % 90 ) + 3 ).toFixed( 2 );
	const direction = index % 5 === 0 ? "credit" : "debit";
	const item      = {
		receiptId: randomUUID(),
		receivedAt,
		packageName: app.packageName,
		appName: app.appName,
		title: app.packageName === "com.mock.chat" ? `Message ${ index + 1 }` : "Payment notice",
		text: _message( app, direction, amount, merchant ),
		postedAt: Date.parse( receivedAt ) - 2000,
	};
	if ( app.packageName === "com.mock.chat" ) {
		return item;
	}
	const processed = {
		state: "completed",
		kind: "transaction",
		amount,
		currency: "MYR",
		direction,
		merchant,
	};
	// Older receipts carry a balance; newer ones add a reference and tags, so discovery shows
	// fields arriving on later pages and after Load older.
	if ( index < 40 ) {
		processed.balanceAfter = Number( ( 1500 - index * 11.2 ).toFixed( 2 ) );
	} else {
		processed.reference = String( index * 37 ).padStart( 6, "0" );
		item.tags           = [ "mock", direction ];
	}
	if ( index === 58 ) {
		return {
			...item,
			processed: {
				state: "pending",
				kind: null,
				amount: null,
				currency: null,
				direction: null,
				merchant: null,
			},
		};
	}
	if ( index === 57 ) {
		processed.amount = "12,50"; // Malformed on purpose: shows under Other source values.
	}
	return { ...item, processed };
}

function _open( reset ) {
	mkdirSync( dataDir, { recursive: true } );
	const db = new DatabaseSync( path.join( dataDir, "receipts.sqlite" ) );
	if ( reset ) {
		db.exec( "DROP TABLE IF EXISTS receipts" );
	}
	db.exec( `CREATE TABLE IF NOT EXISTS receipts (
		receipt_id TEXT PRIMARY KEY,
		received_at TEXT NOT NULL,
		package_name TEXT NOT NULL,
		item TEXT NOT NULL
	)` );
	if ( db.prepare( "SELECT COUNT(*) AS count FROM receipts" ).get().count === 0 ) {
		const start = Date.now() - 60 * 3600_000;
		for ( let index = 0; index < 60; index++ ) {
			_insert( db, _receipt( index, new Date( start + index * 3600_000 ).toISOString() ) );
		}
	}
	return db;
}

function _insert( db, item ) {
	db.prepare( "INSERT INTO receipts VALUES (?, ?, ?, ?)" ).run(
		item.receiptId,
		item.receivedAt,
		item.packageName,
		JSON.stringify( item )
	);
}

function _authorized( header ) {
	const expected = Buffer.from( `Bearer ${ token }` );
	const actual   = Buffer.from( header || "" );
	return actual.length === expected.length && timingSafeEqual( actual, expected );
}

function _cursor( row ) {
	return Buffer.from( JSON.stringify( [ row.received_at, row.receipt_id ] ) ).toString( "base64url" );
}

function _list( db, params ) {
	const limit  = Math.min( 100, Math.max( 1, Number( params.get( "limit" ) ) || 50 ) );
	const where  = [];
	const values = [];
	if ( params.get( "packageName" ) ) {
		where.push( "package_name = ?" );
		values.push( params.get( "packageName" ) );
	}
	if ( params.get( "before" ) ) {
		const [ receivedAt, receiptId ] = JSON.parse( Buffer.from( params.get( "before" ), "base64url" ).toString() );
		where.push( "(received_at, receipt_id) < (?, ?)" );
		values.push( receivedAt, receiptId );
	}
	const sql    = `SELECT * FROM receipts ${ where.length ? `WHERE ${ where.join( " AND " ) }` : "" }
		ORDER BY received_at DESC, receipt_id DESC LIMIT ?`;
	const rows   = db.prepare( sql ).all( ...values, limit + 1 );
	const page   = rows.slice( 0, limit );
	return {
		items: page.map( ( row ) => JSON.parse( row.item ) ),
		nextCursor: rows.length > limit ? _cursor( page[ page.length - 1 ] ) : null,
	};
}

async function _body( req ) {
	const chunks = [];
	for await ( const chunk of req ) {
		chunks.push( chunk );
	}
	return JSON.parse( Buffer.concat( chunks ).toString() || "{}" );
}

function _serve( db ) {
	return createServer( async ( req, res ) => {
		const url  = new URL( req.url, "http://127.0.0.1" );
		const send = ( status, body ) => {
			res.writeHead( status, { "Content-Type": "application/json", "Cache-Control": "no-store" } );
			res.end( JSON.stringify( body ) );
		};
		try {
			if ( url.pathname === "/health" ) {
				return send( 200, { ok: true } );
			}
			if ( !_authorized( req.headers.authorization ) ) {
				return send( 401, { error: "unauthorized" } );
			}
			// Adds one receipt now; `extra` keys merge into it, to watch a new field appear.
			if ( req.method === "POST" && url.pathname === "/api/mock/receipts" ) {
				const { extra, ...processed } = await _body( req );
				const item                    = { ..._receipt( 1, new Date().toISOString() ), ...extra };
				item.processed                = { ...item.processed, ...processed };
				_insert( db, item );
				return send( 201, item );
			}
			if ( req.method !== "GET" ) {
				return send( 405, { error: "method" } );
			}
			if ( url.pathname === "/api/notifications" ) {
				return send( 200, _list( db, url.searchParams ) );
			}
			if ( url.pathname === "/api/notification-apps" ) {
				return send( 200, { items: apps } );
			}
			const detail = url.pathname.match( /^\/api\/notifications\/([a-f0-9-]{36})$/ );
			if ( detail ) {
				const row = db.prepare( "SELECT item FROM receipts WHERE receipt_id = ?" ).get( detail[ 1 ] );
				return row ? send( 200, JSON.parse( row.item ) ) : send( 404, { error: "not found" } );
			}
			return send( 404, { error: "not found" } );
		} catch {
			return send( 400, { error: "bad request" } );
		}
	} );
}

function _startDashboard() {
	if ( !existsSync( path.join( root, ".next", "BUILD_ID" ) ) ) {
		console.error( "No production build. Run `npm run build` first." );
		process.exit( 1 );
	}
	return spawn( "npx", [ "next", "start", "-p", String( dashboardPort ) ], {
		cwd: root,
		stdio: "inherit",
		shell: process.platform === "win32",
		env: {
			...process.env,
			RECEIVER_URL: `http://127.0.0.1:${ receiverPort }`,
			DATA_DIR: path.join( dataDir, "dashboard-data" ),
		},
	} );
}

const db        = _open( process.argv.includes( "--reset" ) );
_serve( db ).listen( receiverPort, "127.0.0.1", () => {
	console.log( `Mock receiver (SQLite) on http://127.0.0.1:${ receiverPort }` );
	console.log( `Dashboard for it on http://localhost:${ dashboardPort }` );
} );
const dashboard = _startDashboard();
dashboard.on( "exit", ( code ) => process.exit( code ?? 0 ) );
process.on( "SIGINT", () => dashboard.kill() );
