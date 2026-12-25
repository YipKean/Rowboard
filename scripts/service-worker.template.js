const BUILD_ID    = __BUILD_ID__;
const ASSETS      = __ASSETS__;
const CACHE_NAME  = `general-data-dashboard-${ BUILD_ID }`;
const ASSET_PATHS = new Set( ASSETS );

self.addEventListener( "install", ( event ) => {
	event.waitUntil( installOfflineBundle() );
} );

self.addEventListener( "activate", ( event ) => {
	event.waitUntil( activateCurrentBuild() );
} );

self.addEventListener( "fetch", ( event ) => {
	const request = event.request;
	if ( request.method !== "GET" || request.headers.has( "authorization" ) ) {
		return;
	}

	const url = new URL( request.url );
	if ( url.origin !== self.location.origin || url.search ) {
		return;
	}

	if ( request.mode === "navigate" && url.pathname === "/" ) {
		event.respondWith( networkFirstRoot( request ) );
		return;
	}

	if ( ASSET_PATHS.has( url.pathname ) ) {
		event.respondWith( cacheFirstAsset( request ) );
	}
} );

async function installOfflineBundle() {
	try {
		const rootResponse = await fetch( "/", { cache: "no-store", credentials: "omit" } );
		if ( !isCanonicalRoot( rootResponse ) ) {
			throw new Error( "Dashboard root cannot be cached for offline use." );
		}

		const cache         = await caches.open( CACHE_NAME );
		const assetRequests = ASSETS.map( ( asset ) => new Request( asset, { credentials: "omit" } ) );
		await cache.addAll( assetRequests );
		await cache.put( "/", rootResponse );
	} catch ( error ) {
		await caches.delete( CACHE_NAME );
		throw error;
	}
}

async function activateCurrentBuild() {
	const cacheNames = await caches.keys();
	await Promise.all(
		cacheNames
			.filter( ( name ) => name.startsWith( "general-data-dashboard-" ) && name !== CACHE_NAME )
			.map( ( name ) => caches.delete( name ) )
	);
	await self.clients.claim();
}

async function networkFirstRoot( request ) {
	try {
		return await fetch( request, { cache: "no-store" } );
	} catch {
		const cache = await caches.open( CACHE_NAME );
		return ( await cache.match( "/" ) ) ?? Response.error();
	}
}

async function cacheFirstAsset( request ) {
	const cache  = await caches.open( CACHE_NAME );
	const cached = await cache.match( request );
	if ( cached ) {
		return cached;
	}
	return fetch( request );
}

function isCanonicalRoot( response ) {
	return (
		response.status === 200 &&
		response.type === "basic" &&
		response.url === new URL( "/", self.location.origin ).href &&
		response.headers.get( "content-type" )?.toLowerCase().startsWith( "text/html" ) === true &&
		!response.headers.has( "set-cookie" )
	);
}
