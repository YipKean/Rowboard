import { NextRequest, NextResponse } from "next/server";
import { isDemoServer } from "@/lib/demo/demoMode";
import {
	goesToWelcome,
	showsWelcome,
	welcomeCookie,
	WELCOME_COOKIE,
	WELCOME_PATH,
} from "@/lib/welcome/welcomeVisit";
import { isHttps, SESSION_COOKIE } from "@/server/accounts/sessionCookie";

/** Only a public demo has the welcome page. Anywhere else it is answered like an address that doesn't exist. */
function _hidesWelcome( { nextUrl: { pathname } }: NextRequest ) {
	return ( pathname === WELCOME_PATH || pathname.startsWith( `${ WELCOME_PATH }/` ) ) && !isDemoServer();
}

/** Whether someone who asked for the dashboard sees the welcome page of a public demo first. */
function _startsAtWelcome( request: NextRequest ) {
	return (
		request.nextUrl.pathname === "/" &&
		isDemoServer() &&
		goesToWelcome( {
			headers: request.headers,
			signedIn: request.cookies.has( SESSION_COOKIE ),
			shown: request.cookies.get( WELCOME_COOKIE )?.value,
		} )
	);
}

/** Whether to remember, for another year, that this browser was shown the welcome page. */
function _remembersWelcome( request: NextRequest ) {
	const { pathname } = request.nextUrl;
	return (
		isDemoServer() &&
		( ( pathname === WELCOME_PATH && showsWelcome( request.headers ) ) ||
			( pathname === "/" && request.cookies.has( WELCOME_COOKIE ) ) )
	);
}

export function proxy( request: NextRequest ) {
	if ( _startsAtWelcome( request ) ) {
		return NextResponse.redirect( new URL( WELCOME_PATH, request.url ), {
			status: 307,
			headers: { "Cache-Control": "no-store" },
		} );
	}
	const nonce         = btoa( crypto.randomUUID() );
	const development   = process.env.NODE_ENV === "development";
	const dashboardWasm = request.nextUrl.pathname === "/" ? " 'wasm-unsafe-eval'" : "";
	const policy        = `default-src 'self'; script-src 'self' 'nonce-${ nonce }' 'strict-dynamic'${ development ? " 'unsafe-eval'" : "" }${ dashboardWasm }; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`;
	const headers       = new Headers( request.headers );
	headers.set( "x-nonce", nonce );
	headers.set( "Content-Security-Policy", policy );
	const response      = _hidesWelcome( request )
		? NextResponse.rewrite( new URL( "/not-found", request.url ), { request: { headers } } )
		: NextResponse.next( { request: { headers } } );
	response.headers.set( "Content-Security-Policy", policy );
	response.headers.set( "Cache-Control", "no-store" );
	response.headers.set( "Referrer-Policy", "no-referrer" );
	response.headers.set( "X-Content-Type-Options", "nosniff" );
	if ( _remembersWelcome( request ) ) {
		response.headers.append( "Set-Cookie", welcomeCookie( isHttps( request ) ) );
	}
	return response;
}
// The proxy buffers request bodies up to 10 MB (proxyClientMaxBodySize) and truncates the rest,
// so dataset uploads (up to 16 MiB) skip it. Their route sets its own response headers.
export const config = { matcher: [ "/((?!_next/static|_next/image|favicon.ico|api/datasets).*)" ] };
