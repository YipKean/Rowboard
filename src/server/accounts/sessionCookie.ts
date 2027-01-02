import "server-only";

export const SESSION_COOKIE = "dashboard_session";

// A proxy that ends HTTPS passes plain HTTP to Next, so its forwarded scheme counts too. A client
// that fakes the header only makes its own cookie Secure.
export function isHttps( request: Request ) {
	const forwarded = request.headers.get( "x-forwarded-proto" )?.split( "," )[ 0 ].trim().toLowerCase();
	return new URL( request.url ).protocol === "https:" || forwarded === "https";
}

/** The Set-Cookie value for a session token; an empty value with maxAge 0 clears it. */
export function sessionCookie( value: string, maxAge: number, request: Request ) {
	const secure = isHttps( request ) ? "; Secure" : "";
	return `${ SESSION_COOKIE }=${ value }; Path=/; Max-Age=${ maxAge }; HttpOnly; SameSite=Lax${ secure }`;
}
