import {
	beginCleanup,
	forgetSignOut,
	isCacheScope,
	leavingAccount,
	pageWorkspaceScope,
	rememberAccountScope,
	withAccountEditLock,
} from "./workspaceScope";

export type AccountRole = "owner" | "editor" | "viewer";

// `demo` is set when the server runs with DEMO=true. It only comes with an answer to somebody without an account.
// `unavailable` means the server could not be reached, so nothing is known about the account.
export type SessionState =
	| { status: "loading" }
	| { status: "unavailable" }
	| { status: "off"; demo?: true }
	| { status: "signedOut"; demo?: true }
	| { status: "signedIn"; username: string; role: AccountRole; scope: string };

// `limited` holds the seconds the server asked the browser to wait.
export type SignInResult = "ok" | "invalid" | "off" | "failed" | "network" | { limited: number };

const ROLES: readonly string[] = [ "owner", "editor", "viewer" ];
const endpoint                 = "/api/session";
const REQUEST_MS               = 8000;

/** The session a GET /api/session body describes. */
export function parseSession( body: unknown ): SessionState {
	const value = body as { enabled?: unknown; user?: unknown; demo?: unknown } | null;
	const demo  = value?.demo === true ? { demo: true as const } : {};
	if ( value?.enabled === false ) {
		return { status: "off", ...demo };
	}
	if ( value?.enabled !== true ) {
		return { status: "unavailable" };
	}
	if ( !value.user ) {
		return { status: "signedOut", ...demo };
	}
	const user  = _user( value.user );
	return user ? { status: "signedIn", ...user } : { status: "unavailable" };
}

/**
 * True on a demo for somebody without an account, whose changes stay in this browser. False while this page
 * still holds an account's copy, for example after its session ended.
 */
export function isDemoVisitor( session: SessionState ) {
	return (
		( session.status === "off" || session.status === "signedOut" ) &&
		session.demo === true &&
		holdsNoAccount()
	);
}

/** True while this page works with the copy of somebody without an account. */
export function holdsNoAccount() {
	return [ "device", "signedOut" ].includes( pageWorkspaceScope().kind );
}

function _user( value: unknown ) {
	const user = value as { username?: unknown; role?: unknown; scope?: unknown };
	if ( typeof user.username !== "string" || typeof user.role !== "string" || !ROLES.includes( user.role ) ) {
		return null;
	}
	return isCacheScope( user.scope )
		? { username: user.username, role: user.role as AccountRole, scope: user.scope }
		: null;
}

/** The path to open after signing in: a same-origin path, or `/`. */
export function safeNextPath( value: string | string[] | null | undefined ): string {
	if ( typeof value !== "string" || !value.startsWith( "/" ) ) {
		return "/";
	}
	if ( value.startsWith( "//" ) || value.startsWith( "/\\" ) || _hasControlCharacter( value ) ) {
		return "/";
	}
	return value;
}

// Browsers drop tabs and line breaks inside a URL, so "/\t/host" would become "//host".
function _hasControlCharacter( value: string ) {
	return [ ...value ].some( ( character ) => character.charCodeAt( 0 ) < 32 );
}

export async function fetchSession(): Promise<SessionState> {
	try {
		const response = await fetch( endpoint, {
			cache: "no-store",
			signal: AbortSignal.timeout( REQUEST_MS ),
		} );
		return response.ok ? parseSession( await response.json() ) : { status: "unavailable" };
	} catch {
		return { status: "unavailable" };
	}
}

export async function signIn( username: string, password: string ): Promise<SignInResult> {
	try {
		const response = await fetch( endpoint, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify( { username, password } ),
			signal: AbortSignal.timeout( REQUEST_MS ),
		} );
		if ( response.ok ) {
			const body = await response.json().catch( () => null );
			return _rememberScope( body ) ? "ok" : "failed";
		}
		if ( response.status === 401 ) {
			return "invalid";
		}
		if ( response.status === 429 ) {
			return { limited: _retryAfterSeconds( response ) };
		}
		return response.status === 404 ? "off" : "failed";
	} catch {
		return "network";
	}
}

// The dashboard opens on this account's copy, never on whatever the browser held before.
function _rememberScope( body: unknown ) {
	const user = _user( ( body as { user?: unknown } | null )?.user ?? {} );
	return user ? rememberAccountScope( user.scope ) : false;
}

function _retryAfterSeconds( response: Response ) {
	const seconds = Number( response.headers.get( "Retry-After" ) );
	return Number.isFinite( seconds ) && seconds > 0 ? seconds : 60;
}

/** A lost response leaves the server outcome unknown. */
export async function signOut( scope?: string ): Promise<boolean | null> {
	try {
		const response = await fetch( endpoint, {
			method: "DELETE",
			headers: scope ? { "X-Workspace-Scope": scope } : {},
			signal: AbortSignal.timeout( REQUEST_MS ),
		} );
		return response.ok;
	} catch {
		return null;
	}
}

export class SignOutUnconfirmed extends Error {}

// Only an explicit sign-out creates this record. Ordinary expiry and offline
// reopening continue to use the account cache without a session check.
export async function resumeSignOut( retry: boolean ) {
	const pending = leavingAccount();
	if ( !pending ) {
		return;
	}
	await withAccountEditLock( pending.scope, async () => {
		const current = leavingAccount();
		if ( !current ) {
			return;
		}
		if ( current.scope !== pending.scope ) {
			throw new SignOutUnconfirmed();
		}
		const session = await fetchSession();
		if ( session.status === "signedIn" && session.scope === current.scope ) {
			// Never replay a DELETE automatically on reload.
			if ( !retry || !( await signOut( current.scope ) ) ) {
				throw new SignOutUnconfirmed();
			}
		} else if ( session.status !== "signedOut" && session.status !== "signedIn" ) {
			throw new SignOutUnconfirmed();
		}
		beginCleanup( current.scope, current.approved );
		forgetSignOut( current.scope );
	} );
}
