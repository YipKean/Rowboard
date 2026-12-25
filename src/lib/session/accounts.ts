import type { AccountRole } from "./session";

export type ManagedRole    = Exclude<AccountRole, "owner">;
export type AccountSummary = { username: string; role: AccountRole; createdAt: string };

// signedOut and forbidden mean the session ended or is not the owner's; failed covers 5xx and
// answers this page cannot read; network means the server was not reached.
export type AccountProblem =
	| "signedOut"
	| "forbidden"
	| "off"
	| "username"
	| "password"
	| "role"
	| "taken"
	| "missing"
	| "failed"
	| "network";

export type AccountsRead  = { ok: true; accounts: AccountSummary[] } | { ok: false; problem: AccountProblem };
export type AccountChange = { ok: true } | { ok: false; problem: AccountProblem };

const endpoint   = "/api/accounts";
const REQUEST_MS = 8000;
const CODES      = [ "username", "password", "role", "taken", "missing" ];
const ROLES      = [ "owner", "editor", "viewer" ];

/** What a refused account request means for the page. */
export function accountProblem( status: number, body: unknown ): AccountProblem {
	if ( status === 401 ) {
		return "signedOut";
	}
	if ( status === 403 ) {
		return "forbidden";
	}
	const code = ( body as { code?: unknown } | null )?.code;
	if ( typeof code === "string" && CODES.includes( code ) ) {
		return code as AccountProblem;
	}
	return status === 404 ? "off" : "failed";
}

function _isAccount( value: unknown ): value is AccountSummary {
	const account = value as Partial<AccountSummary> | null;
	return (
		typeof account?.username === "string" &&
		typeof account.role === "string" &&
		ROLES.includes( account.role ) &&
		typeof account.createdAt === "string"
	);
}

/** The accounts in a GET /api/accounts body, or null when it is not that shape. */
export function parseAccounts( body: unknown ): AccountSummary[] | null {
	const accounts = ( body as { accounts?: unknown } | null )?.accounts;
	if ( !Array.isArray( accounts ) || !accounts.every( _isAccount ) ) {
		return null;
	}
	return accounts;
}

async function _send( path: string, method: string, body?: unknown ): Promise<Response | null> {
	try {
		return await fetch( path, {
			method,
			cache: "no-store",
			headers: body === undefined ? undefined : { "Content-Type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify( body ),
			signal: AbortSignal.timeout( REQUEST_MS ),
		} );
	} catch {
		return null;
	}
}

async function _json( response: Response ) {
	return response.json().catch( () => null );
}

async function _change( path: string, method: string, body?: unknown ): Promise<AccountChange> {
	const response = await _send( path, method, body );
	if ( !response ) {
		return { ok: false, problem: "network" };
	}
	if ( response.ok ) {
		return { ok: true };
	}
	return { ok: false, problem: accountProblem( response.status, await _json( response ) ) };
}

export async function fetchAccounts(): Promise<AccountsRead> {
	const response = await _send( endpoint, "GET" );
	if ( !response ) {
		return { ok: false, problem: "network" };
	}
	const body     = await _json( response );
	if ( !response.ok ) {
		return { ok: false, problem: accountProblem( response.status, body ) };
	}
	const accounts = parseAccounts( body );
	return accounts ? { ok: true, accounts } : { ok: false, problem: "failed" };
}

export function addAccount( username: string, password: string, role: ManagedRole ) {
	return _change( endpoint, "POST", { username, password, role } );
}

function _accountPath( { username, createdAt }: AccountSummary ) {
	return `${ endpoint }/${ encodeURIComponent( username ) }?createdAt=${ encodeURIComponent( createdAt ) }`;
}

export function changeRole( account: AccountSummary, role: ManagedRole ) {
	return _change( _accountPath( account ), "PATCH", { role } );
}

export function resetPassword( account: AccountSummary, password: string ) {
	return _change( _accountPath( account ), "PATCH", { password } );
}

export function removeAccount( account: AccountSummary ) {
	return _change( _accountPath( account ), "DELETE" );
}
