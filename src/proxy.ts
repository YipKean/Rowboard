import { NextRequest, NextResponse } from "next/server";
export function proxy( request: NextRequest ) {
	const nonce         = btoa( crypto.randomUUID() );
	const development   = process.env.NODE_ENV === "development";
	const dashboardWasm = request.nextUrl.pathname === "/" ? " 'wasm-unsafe-eval'" : "";
	const policy        = `default-src 'self'; script-src 'self' 'nonce-${ nonce }' 'strict-dynamic'${ development ? " 'unsafe-eval'" : "" }${ dashboardWasm }; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`;
	const headers       = new Headers( request.headers );
	headers.set( "x-nonce", nonce );
	headers.set( "Content-Security-Policy", policy );
	const response      = NextResponse.next( { request: { headers } } );
	response.headers.set( "Content-Security-Policy", policy );
	response.headers.set( "Cache-Control", "no-store" );
	response.headers.set( "Referrer-Policy", "no-referrer" );
	response.headers.set( "X-Content-Type-Options", "nosniff" );
	return response;
}
// The proxy buffers request bodies up to 10 MB (proxyClientMaxBodySize) and truncates the rest,
// so dataset uploads (up to 16 MiB) skip it. Their route sets its own response headers.
export const config = { matcher: [ "/((?!_next/static|_next/image|favicon.ico|api/datasets).*)" ] };
