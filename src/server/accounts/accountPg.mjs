// Accounts in PostgreSQL, with the rules and answers of accountDb.mjs. Plain JavaScript, so
// scripts/createOwner.mjs can import it with `node`. Keep accountPg.d.mts in sync with this file.
import { randomUUID } from "node:crypto";
import {
	checkManagedRole,
	checkPassword,
	checkUsername,
	hashPassword,
	managedName,
	REASONS,
	refused,
} from "./accountDb.mjs";

const INSERT  = `INSERT INTO users ( id, username, password_hash, role, created_at, password_changed_at )
	VALUES ( $1, $2, $3, $4, $5, $5 ) ON CONFLICT DO NOTHING RETURNING id`;
const MANAGED = "username = $1 AND created_at = $2 AND role IN ( 'editor', 'viewer' )";

/** The time a caller sent, or null when it is not one. PostgreSQL would fail on it. */
function _time( value ) {
	const time = new Date( value );
	return Number.isNaN( time.getTime() ) ? null : time.toISOString();
}

/** Create the first owner. Refuses (with a reason) when an owner exists or the name is taken. */
export async function createOwner( db, username, password ) {
	const name  = checkUsername( username );
	if ( !name.ok ) {
		return name;
	}
	const pass  = checkPassword( password );
	if ( !pass.ok ) {
		return pass;
	}
	const hash  = await hashPassword( password );
	const added = await db.query( INSERT, [
		randomUUID(),
		name.username,
		hash,
		"owner",
		new Date().toISOString(),
	] );
	if ( added.rows.length ) {
		return { ok: true, username: name.username };
	}
	const owner = await db.query( "SELECT 1 FROM users WHERE role = 'owner'" );
	return { ok: false, reason: owner.rows.length ? REASONS.ownerExists : REASONS.taken };
}

// The password first: a sign-in that checked the old one holds the row until its session is stored, and
// the delete, a statement of its own, then sees that session.
async function _replacePassword( db, where, values, hash ) {
	return db.transaction( async ( query ) => {
		const next    = values.length;
		const changed = await query(
			`UPDATE users SET password_hash = $${ next + 1 }, password_changed_at = $${ next + 2 }
			WHERE ${ where } RETURNING id`,
			[ ...values, hash, new Date().toISOString() ]
		);
		for ( const { id } of changed.rows ) {
			await query( "DELETE FROM sessions WHERE user_id = $1", [ id ] );
		}
		return changed.rows.length > 0;
	} );
}

/** Set a new password for an existing owner and end all of that owner's sessions, atomically. */
export async function resetOwnerPassword( db, username, password ) {
	const name    = checkUsername( username );
	if ( !name.ok ) {
		return name;
	}
	const pass    = checkPassword( password );
	if ( !pass.ok ) {
		return pass;
	}
	const hash    = await hashPassword( password );
	const changed = await _replacePassword( db, "username = $1 AND role = 'owner'", [ name.username ], hash );
	return changed ? { ok: true, username: name.username } : { ok: false, reason: REASONS.noOwner };
}

/** Every account, oldest first, without password hashes. */
export async function listAccounts( db ) {
	const { rows } = await db.query(
		"SELECT username, role, created_at FROM users ORDER BY created_at, username"
	);
	return rows.map( ( row ) => ( {
		username: row.username,
		role: row.role,
		createdAt: new Date( row.created_at ).toISOString(),
	} ) );
}

/** Create an editor or viewer account. Refuses (with an error code) bad input and a taken username. */
export async function createAccount( db, username, password, role ) {
	const name    = checkUsername( username );
	if ( !name.ok ) {
		return refused( "username", name.reason );
	}
	const pass    = checkPassword( password );
	if ( !pass.ok ) {
		return refused( "password", pass.reason );
	}
	const badRole = checkManagedRole( role );
	if ( badRole ) {
		return badRole;
	}
	const hash    = await hashPassword( password );
	const now     = new Date().toISOString();
	const added   = await db.query( INSERT, [ randomUUID(), name.username, hash, role, now ] );
	return added.rows.length
		? { ok: true, account: { username: name.username, role, createdAt: now } }
		: refused( "taken", REASONS.taken );
}

/** Switch an editor to viewer or back. The role is read on every request, so it applies at once. */
export async function setAccountRole( db, username, role, createdAt ) {
	const name    = managedName( username );
	const time    = _time( createdAt );
	if ( !name || !time ) {
		return refused( "missing", REASONS.missing );
	}
	const badRole = checkManagedRole( role );
	if ( badRole ) {
		return badRole;
	}
	const changed = await db.query( `UPDATE users SET role = $3 WHERE ${ MANAGED } RETURNING id`, [
		name,
		time,
		role,
	] );
	return changed.rows.length ? { ok: true } : refused( "missing", REASONS.missing );
}

/** Set a new password for an editor or viewer and end all of their sessions, atomically. */
export async function resetAccountPassword( db, username, password, createdAt ) {
	const name    = managedName( username );
	const time    = _time( createdAt );
	if ( !name || !time ) {
		return refused( "missing", REASONS.missing );
	}
	const pass    = checkPassword( password );
	if ( !pass.ok ) {
		return refused( "password", pass.reason );
	}
	const hash    = await hashPassword( password );
	const changed = await _replacePassword( db, MANAGED, [ name, time ], hash );
	return changed ? { ok: true } : refused( "missing", REASONS.missing );
}

/** Delete an editor or viewer. Their sessions go with the row (ON DELETE CASCADE). */
export async function removeAccount( db, username, createdAt ) {
	const name    = managedName( username );
	const time    = _time( createdAt );
	if ( !name || !time ) {
		return refused( "missing", REASONS.missing );
	}
	const removed = await db.query( `DELETE FROM users WHERE ${ MANAGED } RETURNING id`, [ name, time ] );
	return removed.rows.length ? { ok: true } : refused( "missing", REASONS.missing );
}
