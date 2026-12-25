import "server-only";
import type { AccountRole } from "./accountDb.mjs";
import { SESSION_COOKIE } from "./sessionCookie";
import type { Workspace } from "../workspace";
import type { SessionUser } from "./sessions";

export type Authorization = { user: SessionUser } | { response: Response };

const ROLE_RANK: Record<AccountRole, number> = { viewer: 1, editor: 2, owner: 3 };

function _denied( status: 401 | 403 | 500, error: string ) {
	const body = status === 500 ? { error } : { error, signedIn: status === 403 };
	return Response.json( body, { status, headers: { "Cache-Control": "no-store" } } );
}

// Read from the Cookie header, not next/headers, so route handlers can run in unit tests.
function _sessionToken( request: Request ) {
	for ( const part of request.headers.get( "cookie" )?.split( ";" ) ?? [] ) {
		const separator = part.indexOf( "=" );
		if ( part.slice( 0, separator ).trim() === SESSION_COOKIE ) {
			return part.slice( separator + 1 ).trim();
		}
	}
	return undefined;
}

/** The signed-in user when their role reaches `minimumRole`, or the 401, 403 or 500 response to send. */
export async function authorize(
	workspace: Workspace,
	request: Request,
	minimumRole: AccountRole
): Promise<Authorization> {
	let user: SessionUser | null;
	try {
		user = await workspace.sessionUser( _sessionToken( request ) );
	} catch ( error ) {
		console.error( "Session check failed.", error );
		return { response: _denied( 500, "The session could not be checked." ) };
	}
	if ( !user ) {
		return { response: _denied( 401, "Sign in to use the workspace." ) };
	}
	if ( ROLE_RANK[ user.role ] < ROLE_RANK[ minimumRole ] ) {
		return { response: _denied( 403, "Your role cannot save changes to the workspace." ) };
	}
	return { user };
}
