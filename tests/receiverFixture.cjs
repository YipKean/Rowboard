// Synthetic HTTP contract fixture; no production receiver or database dependency.
const { createServer } = require( "node:http" );
const { randomUUID }   = require( "node:crypto" );
// A second fixture stands for another receiver, with its own port and read token.
const port             = Number( process.env.FIXTURE_PORT || 3100 );
const readToken        = process.env.FIXTURE_TOKEN || "browser-test";
const items            = [];
const receivedTokens   = new Set();
function insert( receiptId, receivedAt, payload ) {
	items.unshift( { receiptId, receivedAt, ...JSON.parse( payload ) } );
}
function seed() {
	items.length = 0;
	receivedTokens.clear();
	for ( let index = 0; index < 53; index++ ) {
		insert(
			randomUUID(),
			new Date( 1790500000000 + index * 60000 ).toISOString(),
			JSON.stringify( {
				packageName: index % 2 ? "com.test.chat" : "com.test.transport",
				appName: index % 2 ? "Test chat" : "Transport check",
				title: index === 52 ? "Synthetic notification <script>" : `Test receipt ${ index + 1 }`,
				text:
					index === 52
						? "<img src=x onerror=alert(1)>\nUnicode: 你好 · café\n" +
							"Long notification text. ".repeat( 40 )
						: "Synthetic transport receipt. No real financial data.",
				postedAt: index === 52 ? Number.MAX_SAFE_INTEGER : 1790500000000,
			} )
		);
	}
}
seed();
const server           = createServer( async ( req, res ) => {
	const url  = new URL( req.url, "http://127.0.0.1" );
	function send( status, body ) {
		res.writeHead( status, { "Content-Type": "application/json", "Cache-Control": "no-store" } );
		res.end( JSON.stringify( body ) );
	}
	if ( req.method === "POST" && url.pathname === "/__test/reset" ) {
		seed();
		return send( 200, { ok: true } );
	}
	if ( req.method === "POST" && url.pathname === "/__test/add" ) {
		const chunks = [];
		for await ( const chunk of req ) {
			chunks.push( chunk );
		}
		const body   = JSON.parse( Buffer.concat( chunks ).toString() || "{}" );
		insert(
			body.receiptId || randomUUID(),
			body.receivedAt || new Date().toISOString(),
			JSON.stringify( {
				packageName: body.packageName || "com.test.chat",
				appName: body.appName || "Test chat",
				title: body.title || "Added test receipt",
				text: body.text || "Synthetic added notification.",
				postedAt: body.postedAt || Date.now(),
				processed: body.processed,
				// Extra upstream keys, so tests can send fields the dashboard has never seen.
				...Object.fromEntries(
					Object.entries( body.extra || {} ).filter(
						( [ key ] ) => key !== "receiptId" && key !== "receivedAt"
					)
				),
			} )
		);
		return send( 201, { ok: true } );
	}
	if ( req.method === "POST" && url.pathname === "/__test/burst" ) {
		const chunks = [];
		for await ( const chunk of req ) {
			chunks.push( chunk );
		}
		const body   = JSON.parse( Buffer.concat( chunks ).toString() || "{}" );
		const count  = Math.max( 0, Math.min( 100, Number( body.count ) || 0 ) );
		for ( let index = 0; index < count; index++ ) {
			insert(
				randomUUID(),
				new Date( Date.now() + index ).toISOString(),
				JSON.stringify( {
					packageName: body.packageName || "com.test.chat",
					appName: body.appName || "Test chat",
					title: `${ body.title || "Burst receipt" } ${ index + 1 }`,
					text: "Synthetic burst notification.",
					postedAt: Date.now(),
				} )
			);
		}
		return send( 201, { count } );
	}
	if ( url.pathname === "/__test/tokens" ) {
		return send( 200, [ ...receivedTokens ] );
	}
	if ( url.pathname === "/health" ) {
		return send( 200, { ok: true } );
	}
	if ( !req.headers.authorization ) {
		return send( 401, { message: "Authentication required." } );
	}
	receivedTokens.add( req.headers.authorization );
	if ( req.headers.authorization !== `Bearer ${ readToken }` ) {
		return send( 403, { message: "Credential rejected." } );
	}
	if ( url.pathname === "/api/notification-apps" ) {
		return send( 200, {
			items: [
				{ packageName: "com.test.chat", appName: "Test chat" },
				{ packageName: "com.test.transport", appName: "Transport check" },
			],
		} );
	}
	if ( url.pathname === "/api/notifications" ) {
		const limit       = Number( url.searchParams.get( "limit" ) || 50 );
		const packageName = url.searchParams.get( "packageName" );
		const before      = url.searchParams.get( "before" );
		let rows          = items.filter( ( item ) => !packageName || item.packageName === packageName );
		if ( before ) {
			const cursor = JSON.parse( Buffer.from( before, "base64url" ).toString() );
			rows         = rows.filter(
				( item ) =>
					item.receivedAt < cursor[ 0 ] ||
					( item.receivedAt === cursor[ 0 ] && item.receiptId < cursor[ 1 ] )
			);
		}
		const page        = rows.slice( 0, limit );
		const last        = page.at( -1 );
		return send( 200, {
			items: page.map( ( item ) => ( { ...item, text: item.text.slice( 0, 240 ) } ) ),
			nextCursor:
				rows.length > limit
					? Buffer.from( JSON.stringify( [ last.receivedAt, last.receiptId ] ) ).toString( "base64url" )
					: null,
		} );
	}
	const item = items.find( ( item ) => url.pathname === `/api/notifications/${ item.receiptId }` );
	return item ? send( 200, item ) : send( 404, { message: "Not found." } );
} );
server.listen( port, "127.0.0.1" );
process.on( "SIGTERM", () => server.close() );
