import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { workspaceDatabase } from "../workspaceDatabase";
import { verifyPassword, type AccountRole } from "./accountDb.mjs";
import { DIRECT_ADDRESS } from "./clientAddress";
import { loginLimits, type LoginLimits } from "./loginLimits";

// `scope` names this account's cached workspace data in a browser. It is not a secret, and an account
// deleted and created again gets a new one, because its id or creation time differs.
export type SessionUser  = { id: number | string; username: string; role: AccountRole; scope: string };
export type LoginResult  = { token: string; user: SessionUser; expiresAt: string };
/** Too many recent failures: the seconds to wait before trying again. */
export type LoginLimited = { limited: number };

export type UserRow      = {
	id: number | string;
	username: string;
	role: AccountRole;
	password_hash: string;
	created_at: string;
};
type NewSession          = { token: string; user: UserRow; now: string; expiresAt: string };
/** Where users and sessions are kept: SQLite below, or PostgreSQL in sessionsPg.ts. */
export type SessionStore = {
	findUser( username: string ): UserRow | undefined | Promise<UserRow | undefined>;
	/** Adds a session while the user's password is still the one just checked. False when it is not. */
	addSession( session: NewSession ): boolean | Promise<boolean>;
};

export const SESSION_DAYS    = 30;
export const SESSION_SECONDS = SESSION_DAYS * 24 * 60 * 60;

// Verified against when the username is unknown, so the response time does not reveal it.
const DUMMY_HASH = [
	"scrypt",
	16384,
	8,
	1,
	Buffer.alloc( 16, 1 ).toString( "base64" ),
	Buffer.alloc( 64, 2 ).toString( "base64" ),
].join( "$" );

export function tokenHash( token: string ) {
	return createHash( "sha256" ).update( token ).digest( "hex" );
}

export function cacheScope( id: number | string, createdAt: string ) {
	return createHash( "sha256" ).update( `${ id }:${ createdAt }` ).digest( "hex" ).slice( 0, 16 );
}

/**
 * The user and role for a username and password, null when they are wrong, or the wait when
 * `address` or the username has failed too often. Wrong name and wrong password look the same,
 * and so do their limits.
 */
export async function loginWith(
	store: SessionStore,
	limits: LoginLimits,
	username: unknown,
	password: unknown,
	address: string
): Promise<LoginResult | LoginLimited | null> {
	if ( typeof username !== "string" || typeof password !== "string" ) {
		return null;
	}
	const name    = username.trim().toLowerCase();
	const keys    = { username: name, address };
	const attempt = await limits.attempt( keys );
	if ( typeof attempt === "number" ) {
		return { limited: attempt };
	}
	try {
		const row     = await _verifiedUser( store, name, password );
		if ( !row ) {
			await attempt.finish( "failed" );
			await _warnIfLocked( limits, keys );
			return null;
		}
		const session = await _issueSession( store, row );
		if ( session ) {
			await attempt.finish( "succeeded" );
		}
		return session;
	} finally {
		// Neither an internal error nor a concurrent password reset is a bad password.
		// If already settled, finishing again is a no-op.
		await attempt.finish( "cancelled" );
	}
}

/** `loginWith` for the workspace database in the folder `dir`. */
export function login(
	dir: string,
	username: unknown,
	password: unknown,
	address = DIRECT_ADDRESS,
	limits: LoginLimits = loginLimits
) {
	return loginWith( _sqliteSessions( dir ), limits, username, password, address );
}

async function _verifiedUser( store: SessionStore, name: string, password: string ) {
	const row  = await store.findUser( name );
	const good = await verifyPassword( password, row?.password_hash ?? DUMMY_HASH );
	return row && good ? row : null;
}

async function _issueSession( store: SessionStore, user: UserRow ): Promise<LoginResult | null> {
	const now       = new Date();
	const expiresAt = new Date( now.getTime() + SESSION_SECONDS * 1000 ).toISOString();
	const token     = randomBytes( 32 ).toString( "base64url" );
	const added     = await store.addSession( { token, user, now: now.toISOString(), expiresAt } );
	return added ? { token, user: publicSession( user ), expiresAt } : null;
}

function _sqliteSessions( dir: string ): SessionStore {
	return {
		findUser( username ) {
			return workspaceDatabase( dir )
				.prepare( "SELECT id, username, role, password_hash, created_at FROM users WHERE username = ?" )
				.get( username ) as UserRow | undefined;
		},
		addSession( { token, user, now, expiresAt } ) {
			const db     = workspaceDatabase( dir );
			db.prepare( "DELETE FROM sessions WHERE expires_at <= ?" ).run( now );
			// Insert only while the verified hash is still current: a reset during the check has
			// already ended this user's sessions and must not be followed by a new one.
			const issued = db
				.prepare(
					"INSERT INTO sessions ( token_hash, user_id, created_at, expires_at ) " +
						"SELECT ?, id, ?, ? FROM users WHERE id = ? AND password_hash = ?"
				)
				.run( tokenHash( token ), now, expiresAt, user.id, user.password_hash );
			return issued.changes > 0;
		},
	};
}

export function publicSession( row: Omit<UserRow, "password_hash"> ): SessionUser {
	return { id: row.id, username: row.username, role: row.role, scope: cacheScope( row.id, row.created_at ) };
}

// Locked attempts return before they are counted, so a failure that finds these keys locked has
// usually just locked them.
async function _warnIfLocked( limits: LoginLimits, keys: { username: string; address: string } ) {
	const wait = await limits.wait( keys );
	if ( wait > 0 ) {
		console.warn(
			`Sign-in locked for ${ wait } s: username ${ JSON.stringify( keys.username.slice( 0, 64 ) ) }, address ${ keys.address }.`
		);
	}
}

/** The user a session token belongs to, or null. An expired session is deleted. */
export function sessionUser( dir: string, token: string | undefined ): SessionUser | null {
	if ( !token ) {
		return null;
	}
	const db  = workspaceDatabase( dir );
	const row = db
		.prepare(
			"SELECT users.id AS id, users.username AS username, users.role AS role, users.created_at AS created_at, " +
				"sessions.expires_at AS expires_at " +
				"FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ?"
		)
		.get( tokenHash( token ) ) as ( Omit<UserRow, "password_hash"> & { expires_at: string } ) | undefined;
	if ( !row ) {
		return null;
	}
	if ( row.expires_at <= new Date().toISOString() ) {
		db.prepare( "DELETE FROM sessions WHERE token_hash = ?" ).run( tokenHash( token ) );
		return null;
	}
	return publicSession( row );
}

export function logout( dir: string, token: string | undefined ) {
	if ( !token ) {
		return;
	}
	workspaceDatabase( dir ).prepare( "DELETE FROM sessions WHERE token_hash = ?" ).run( tokenHash( token ) );
}
