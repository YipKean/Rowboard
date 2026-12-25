// Plain JavaScript on Node built-ins only, so scripts/createOwner.mjs can import it with
// `node` inside the runtime image. Keep accountDb.d.mts in sync with this file.
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { inTransaction } from "../workspaceDb.mjs";
export { DATABASE_FILE, openWorkspaceDb as openAccountDb } from "../workspaceDb.mjs";

const SCRYPT_N     = 16384;
const SCRYPT_R     = 8;
const SCRYPT_P     = 1;
const SCRYPT_SALT  = 16;
const SCRYPT_KEY   = 64;
// A stored N may rise later, up to 2^17 (128 MiB per check). A shorter key or salt is refused,
// because verification derives only as many bytes as the stored key holds.
const SCRYPT_MAX_N = 2 ** 17;

const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
const PASSWORD_MIN     = 10;
const PASSWORD_MAX     = 1024;

// The owner comes from createOwner and is never changed through the account routes.
const MANAGED_ROLES = [ "editor", "viewer" ];
const MANAGED       = "username = ? AND created_at = ? AND role IN ( 'editor', 'viewer' )";

/** What a refused change says. accountPg.mjs gives the same answers. */
export const REASONS = {
	missing: "No editor or viewer has that username.",
	noOwner: "No owner has that username.",
	ownerExists: "An owner already exists. Use --reset to change the owner's password.",
	taken: "That username is taken.",
};

export function checkUsername( value ) {
	const username = String( value ?? "" )
		.trim()
		.toLowerCase();
	if ( username.length < 3 || username.length > 64 ) {
		return { ok: false, reason: "The username must be 3 to 64 characters." };
	}
	if ( !USERNAME_PATTERN.test( username ) ) {
		return {
			ok: false,
			reason: "The username may use letters, digits, dots, dashes and underscores, and must start with a letter or digit.",
		};
	}
	return { ok: true, username };
}

export function checkPassword( value ) {
	if ( typeof value !== "string" || value.length < PASSWORD_MIN || value.length > PASSWORD_MAX ) {
		return { ok: false, reason: `The password must be ${ PASSWORD_MIN } to ${ PASSWORD_MAX } characters.` };
	}
	return { ok: true };
}

function _scrypt( password, salt, keyLength, n, r, p ) {
	const maxmem = 128 * n * r * 2 + 1024 * 1024;
	return new Promise( ( resolve, reject ) => {
		scrypt( password, salt, keyLength, { N: n, r, p, maxmem }, ( error, key ) => {
			if ( error ) {
				reject( error );
				return;
			}
			resolve( key );
		} );
	} );
}

/** `scrypt$N$r$p$<salt>$<key>` with base64 salt and key, so the cost can rise later. */
export async function hashPassword( password ) {
	const salt = randomBytes( SCRYPT_SALT );
	const key  = await _scrypt( password, salt, SCRYPT_KEY, SCRYPT_N, SCRYPT_R, SCRYPT_P );
	return [ "scrypt", SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString( "base64" ), key.toString( "base64" ) ].join(
		"$"
	);
}

function _parseHash( stored ) {
	const parts       = typeof stored === "string" ? stored.split( "$" ) : [];
	if ( parts.length !== 6 || parts[ 0 ] !== "scrypt" ) {
		return null;
	}
	const [ n, r, p ] = parts.slice( 1, 4 ).map( Number );
	const salt        = Buffer.from( parts[ 4 ], "base64" );
	const key         = Buffer.from( parts[ 5 ], "base64" );
	const paramsOk    =
		Number.isInteger( n ) &&
		n >= SCRYPT_N &&
		n <= SCRYPT_MAX_N &&
		( n & ( n - 1 ) ) === 0 &&
		r === SCRYPT_R &&
		p === SCRYPT_P;
	if ( !paramsOk || salt.length !== SCRYPT_SALT || key.length !== SCRYPT_KEY ) {
		return null;
	}
	return { n, r, p, salt, key };
}

/** False for a wrong password and for a stored hash that is not in the expected format. */
export async function verifyPassword( password, stored ) {
	const parsed = _parseHash( stored );
	if ( !parsed || typeof password !== "string" ) {
		return false;
	}
	const key    = await _scrypt( password, parsed.salt, parsed.key.length, parsed.n, parsed.r, parsed.p );
	return timingSafeEqual( key, parsed.key );
}

function _hasOwner( db ) {
	return db.prepare( "SELECT 1 AS found FROM users WHERE role = 'owner' LIMIT 1" ).get() !== undefined;
}

function _usernameTaken( db, username ) {
	return db.prepare( "SELECT 1 AS found FROM users WHERE username = ?" ).get( username ) !== undefined;
}

/** Create the first owner. Refuses (with a reason) when an owner exists or the name is taken. */
export async function createOwner( db, username, password ) {
	const name = checkUsername( username );
	if ( !name.ok ) {
		return name;
	}
	const pass = checkPassword( password );
	if ( !pass.ok ) {
		return pass;
	}
	// Hash before taking the lock, then check and insert as one step, so two runs cannot both
	// find no owner.
	const hash = await hashPassword( password );
	const now  = new Date().toISOString();
	return inTransaction( db, () => {
		if ( _hasOwner( db ) ) {
			return { ok: false, reason: REASONS.ownerExists };
		}
		if ( _usernameTaken( db, name.username ) ) {
			return { ok: false, reason: REASONS.taken };
		}
		db.prepare(
			"INSERT INTO users ( username, password_hash, role, created_at, password_changed_at ) VALUES ( ?, ?, 'owner', ?, ? )"
		).run( name.username, hash, now, now );
		return { ok: true, username: name.username };
	} );
}

/** Set a new password for an existing owner and end all of that owner's sessions, atomically. */
export async function resetOwnerPassword( db, username, password ) {
	const name = checkUsername( username );
	if ( !name.ok ) {
		return name;
	}
	const pass = checkPassword( password );
	if ( !pass.ok ) {
		return pass;
	}
	const user = db.prepare( "SELECT id, role FROM users WHERE username = ?" ).get( name.username );
	if ( !user || user.role !== "owner" ) {
		return { ok: false, reason: REASONS.noOwner };
	}
	const hash = await hashPassword( password );
	inTransaction( db, () => {
		db.prepare( "UPDATE users SET password_hash = ?, password_changed_at = ? WHERE id = ?" ).run(
			hash,
			new Date().toISOString(),
			user.id
		);
		db.prepare( "DELETE FROM sessions WHERE user_id = ?" ).run( user.id );
	} );
	return { ok: true, username: name.username };
}

export function refused( error, reason ) {
	return { ok: false, error, reason };
}

export function checkManagedRole( value ) {
	if ( !MANAGED_ROLES.includes( value ) ) {
		return refused( "role", "The role must be editor or viewer." );
	}
	return null;
}

// Both usernames and SQLite row ids can be reused. Match the creation time in each write.
export function managedName( value ) {
	const name = checkUsername( value );
	return name.ok ? name.username : null;
}

/** Every account, oldest first, without password hashes. */
export function listAccounts( db ) {
	return db
		.prepare( "SELECT username, role, created_at FROM users ORDER BY id" )
		.all()
		.map( ( row ) => ( { username: row.username, role: row.role, createdAt: row.created_at } ) );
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
	return inTransaction( db, () => {
		if ( _usernameTaken( db, name.username ) ) {
			return refused( "taken", REASONS.taken );
		}
		db.prepare(
			"INSERT INTO users ( username, password_hash, role, created_at, password_changed_at ) VALUES ( ?, ?, ?, ?, ? )"
		).run( name.username, hash, role, now, now );
		return { ok: true, account: { username: name.username, role, createdAt: now } };
	} );
}

/** Switch an editor to viewer or back. The role is read on every request, so it applies at once. */
export function setAccountRole( db, username, role, createdAt ) {
	const name    = managedName( username );
	if ( !name ) {
		return refused( "missing", REASONS.missing );
	}
	const badRole = checkManagedRole( role );
	if ( badRole ) {
		return badRole;
	}
	const changed = db.prepare( `UPDATE users SET role = ? WHERE ${ MANAGED }` ).run( role, name, createdAt );
	return changed.changes === 0 ? refused( "missing", REASONS.missing ) : { ok: true };
}

/** Set a new password for an editor or viewer and end all of their sessions, atomically. */
export async function resetAccountPassword( db, username, password, createdAt ) {
	const name = managedName( username );
	if ( !name ) {
		return refused( "missing", REASONS.missing );
	}
	const pass = checkPassword( password );
	if ( !pass.ok ) {
		return refused( "password", pass.reason );
	}
	const hash = await hashPassword( password );
	return inTransaction( db, () => {
		const changed = db
			.prepare( `UPDATE users SET password_hash = ?, password_changed_at = ? WHERE ${ MANAGED }` )
			.run( hash, new Date().toISOString(), name, createdAt );
		if ( changed.changes === 0 ) {
			return refused( "missing", REASONS.missing );
		}
		db.prepare( "DELETE FROM sessions WHERE user_id = ( SELECT id FROM users WHERE username = ? )" ).run(
			name
		);
		return { ok: true };
	} );
}

/** Delete an editor or viewer. Their sessions go with the row (ON DELETE CASCADE). */
export function removeAccount( db, username, createdAt ) {
	const name    = managedName( username );
	if ( !name ) {
		return refused( "missing", REASONS.missing );
	}
	const removed = db.prepare( `DELETE FROM users WHERE ${ MANAGED }` ).run( name, createdAt );
	return removed.changes === 0 ? refused( "missing", REASONS.missing ) : { ok: true };
}
