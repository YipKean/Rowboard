import "server-only";
import { WORKSPACE_SCOPE_HEADER } from "@/lib/session/workspaceScope";
import { demoAnswer } from "../demoAnswer";
import type { AccountRole } from "./accountDb.mjs";
import { SESSION_COOKIE } from "./sessionCookie";
import type { DocumentStorage } from "../documentStore";
import type { Workspace } from "../workspace";
import type { SessionUser } from "./sessions";

export type Authorization = { user: SessionUser } | { response: Response };

// A Map, so a role that is no role, such as "constructor", has no rank.
const ROLE_RANK = new Map<unknown, number>( [
	[ "viewer", 1 ],
	[ "editor", 2 ],
	[ "owner", 3 ],
] satisfies [AccountRole, number][] );

class DeniedError extends Error {
	constructor( readonly response: Response ) {
		super( "The session may not save." );
	}
}

function _denied( status: 401 | 403 | 500, error: string ) {
	const body =
		status === 500
			? { error }
			: { error, signedIn: status === 403, ...( status === 401 ? demoAnswer() : {} ) };
	return Response.json( body, { status, headers: { "Cache-Control": "no-store" } } );
}

// Read from the Cookie header, not next/headers, so route handlers can run in unit tests.
export function sessionToken( request: Request ) {
	for ( const part of request.headers.get( "cookie" )?.split( ";" ) ?? [] ) {
		const separator = part.indexOf( "=" );
		if ( part.slice( 0, separator ).trim() === SESSION_COOKIE ) {
			return part.slice( separator + 1 ).trim();
		}
	}
	return undefined;
}

/** Why this user may not do what `minimumRole` may, as the response to send, or null. */
function _refusal( user: SessionUser | null, minimumRole: AccountRole ) {
	if ( !user ) {
		return _denied( 401, "Sign in to use the workspace." );
	}
	const rank = ROLE_RANK.get( user.role ) ?? 0;
	return rank >= ROLE_RANK.get( minimumRole )!
		? null
		: _denied( 403, "Your role cannot save changes to the workspace." );
}

/** The signed-in user when their role reaches `minimumRole`, or the 401, 403 or 500 response to send. */
export async function authorize(
	workspace: Workspace,
	request: Request,
	minimumRole: AccountRole
): Promise<Authorization> {
	let user: SessionUser | null;
	try {
		user = await workspace.sessionUser( sessionToken( request ) );
	} catch ( error ) {
		console.error( "Session check failed.", error );
		return { response: _denied( 500, "The session could not be checked." ) };
	}
	const response = _refusal( user, minimumRole );
	return response ? { response } : { user: user! };
}

/** Dataset requests must identify the same account as the session cookie. */
export async function authorizeScoped(
	workspace: Workspace,
	request: Request,
	minimumRole: AccountRole
): Promise<Authorization> {
	const authorized = await authorize( workspace, request, minimumRole );
	if ( "user" in authorized && request.headers.get( WORKSPACE_SCOPE_HEADER ) !== authorized.user.scope ) {
		return { response: _denied( 403, "Workspace account changed." ) };
	}
	return authorized;
}

/**
 * Runs `work` on the workspace's documents and keeps what it wrote only while the session still reaches
 * `minimumRole` when it is stored. A save can wait for another one, and the session or role can end meanwhile.
 */
export async function saveAuthorized<Result>(
	workspace: Workspace,
	request: Request,
	minimumRole: AccountRole,
	work: ( documents: DocumentStorage ) => Promise<Result>
): Promise<{ result: Result } | { response: Response }> {
	// A second tab may switch accounts between a draft check and this request.
	const expectedScope = request.headers.get( WORKSPACE_SCOPE_HEADER );
	function check( user: SessionUser | null ) {
		const refusal = _refusal( user, minimumRole );
		if ( refusal ) {
			throw new DeniedError( refusal );
		}
		if ( expectedScope !== null && expectedScope !== user!.scope ) {
			throw new DeniedError( _denied( 403, "Workspace account changed." ) );
		}
	}
	try {
		return { result: await workspace.save( sessionToken( request ), check, work ) };
	} catch ( error ) {
		if ( error instanceof DeniedError ) {
			return { response: error.response };
		}
		throw error;
	}
}
