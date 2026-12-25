import { cookies } from "next/headers";
import { clientAddress } from "@/server/accounts/clientAddress";
import { SESSION_COOKIE, sessionCookie } from "@/server/accounts/sessionCookie";
import { login, logout, SESSION_SECONDS, sessionUser, type SessionUser } from "@/server/accounts/sessions";
import { dataDir } from "@/server/fileStore";
import { jsonResponse, readJsonBody } from "@/server/http";

const MAX_BODY_BYTES = 4 * 1024;

export async function GET() {
	const dir = dataDir();
	if ( !dir ) {
		return jsonResponse( { enabled: false } );
	}
	try {
		const token = ( await cookies() ).get( SESSION_COOKIE )?.value;
		const user  = sessionUser( dir, token );
		return jsonResponse( { enabled: true, user: user && _publicUser( user ) } );
	} catch ( error ) {
		console.error( "Session read failed.", error );
		return jsonResponse( { error: "The session could not be read." }, 500 );
	}
}

export async function POST( request: Request ) {
	const dir                    = dataDir();
	if ( !dir ) {
		return jsonResponse( { error: "Server storage is off." }, 404 );
	}
	const parsed                 = await readJsonBody( request, MAX_BODY_BYTES, "Login" );
	if ( "response" in parsed ) {
		return parsed.response;
	}
	const { username, password } = parsed.body ?? {};
	if ( typeof username !== "string" || typeof password !== "string" ) {
		return jsonResponse( { error: "Send a username and password." }, 400 );
	}
	try {
		const session  = await login( dir, username, password, clientAddress( request ) );
		if ( !session ) {
			return jsonResponse( { error: "Wrong username or password." }, 401 );
		}
		if ( "limited" in session ) {
			return _limitedResponse( session.limited );
		}
		const response = jsonResponse( { user: _publicUser( session.user ) } );
		response.headers.append( "Set-Cookie", sessionCookie( session.token, SESSION_SECONDS, request ) );
		return response;
	} catch ( error ) {
		console.error( "Login failed.", error );
		return jsonResponse( { error: "Login could not be completed." }, 500 );
	}
}

function _publicUser( user: SessionUser ) {
	return { username: user.username, role: user.role, scope: user.scope };
}

function _limitedResponse( seconds: number ) {
	const minutes  = Math.ceil( seconds / 60 );
	const response = jsonResponse(
		{
			error: `Too many sign-in attempts. Try again in ${ minutes } minute${ minutes === 1 ? "" : "s" }.`,
			retryAfter: seconds,
		},
		429
	);
	response.headers.set( "Retry-After", String( seconds ) );
	return response;
}

export async function DELETE( request: Request ) {
	const dir = dataDir();
	if ( !dir ) {
		return jsonResponse( { error: "Server storage is off." }, 404 );
	}
	try {
		const token    = ( await cookies() ).get( SESSION_COOKIE )?.value;
		const expected = request.headers.get( "X-Workspace-Scope" );
		const user     = expected ? sessionUser( dir, token ) : null;
		if ( user && user.scope !== expected ) {
			return jsonResponse( { error: "Workspace account changed." }, 403 );
		}
		logout( dir, token );
		const response = jsonResponse( { ok: true } );
		response.headers.append( "Set-Cookie", sessionCookie( "", 0, request ) );
		return response;
	} catch ( error ) {
		console.error( "Logout failed.", error );
		return jsonResponse( { error: "Logout could not be completed." }, 500 );
	}
}
