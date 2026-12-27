import "server-only";
import { randomUUID } from "node:crypto";
import type { Postgres, Query } from "../postgres.mjs";
import { checkUsername } from "./accountDb.mjs";
import { publicSession, tokenHash, type SessionStore, type UserRow } from "./sessions";

// Sign-ins in PostgreSQL. sessions.ts holds the rules and the SQLite counterpart.

function _user( row: Record<string, unknown> ) {
	return { ...row, created_at: new Date( row.created_at as Date ).toISOString() } as UserRow;
}

export function postgresSessions( db: Postgres ): SessionStore {
	return {
		async findUser( username ) {
			// PostgreSQL fails on some characters that no username can hold.
			if ( !checkUsername( username ).ok ) {
				return undefined;
			}
			const { rows } = await db.query(
				"SELECT id, username, role, password_hash, created_at FROM users WHERE username = $1",
				[ username ]
			);
			return rows[ 0 ] && _user( rows[ 0 ] );
		},

		async addSession( { token, user, now, expiresAt } ) {
			await db.query( "DELETE FROM sessions WHERE expires_at <= $1", [ now ] );
			// FOR SHARE makes a password reset wait until this session is stored, so the reset ends it too.
			const { rows } = await db.query(
				`INSERT INTO sessions ( id, token_hash, user_id, created_at, expires_at )
				SELECT $1, $2, id, $3, $4 FROM users WHERE id = $5 AND password_hash = $6 FOR SHARE RETURNING id`,
				[ randomUUID(), tokenHash( token ), now, expiresAt, user.id, user.password_hash ]
			);
			return rows.length > 0;
		},
	};
}

/** The user a session token belongs to, or null. An expired session counts as none. */
export async function postgresSessionUser( db: Postgres, token: string | undefined ) {
	if ( !token ) {
		return null;
	}
	const { rows } = await db.query(
		`SELECT users.id, users.username, users.role, users.created_at
		FROM sessions JOIN users ON users.id = sessions.user_id
		WHERE sessions.token_hash = $1 AND sessions.expires_at > $2`,
		[ tokenHash( token ), new Date().toISOString() ]
	);
	return rows[ 0 ] ? publicSession( _user( rows[ 0 ] ) ) : null;
}

/**
 * The same user inside a transaction, which then keeps the account and the session as they are until it
 * ends. Every change to an account locks its user before its sessions, so this does too.
 */
export async function lockedSessionUser( query: Query, token: string | undefined ) {
	if ( !token ) {
		return null;
	}
	const hash     = tokenHash( token );
	const { rows } = await query(
		`SELECT id, username, role, created_at FROM users
		WHERE id = ( SELECT user_id FROM sessions WHERE token_hash = $1 ) FOR SHARE`,
		[ hash ]
	);
	// A statement of its own, so it sees a session that ended while the first one waited.
	const session  = await query(
		"SELECT 1 FROM sessions WHERE token_hash = $1 AND expires_at > $2 FOR SHARE",
		[ hash, new Date().toISOString() ]
	);
	return rows[ 0 ] && session.rows.length ? publicSession( _user( rows[ 0 ] ) ) : null;
}

export async function postgresLogout( db: Postgres, token: string | undefined ) {
	if ( token ) {
		await db.query( "DELETE FROM sessions WHERE token_hash = $1", [ tokenHash( token ) ] );
	}
}
