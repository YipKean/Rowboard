// Shared by the plain Node owner CLI and the server. Keep workspaceDb.d.mts in sync.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const DATABASE_FILE = "dashboard.sqlite";

const MIGRATIONS = [
	`CREATE TABLE users (
		id                  INTEGER PRIMARY KEY,
		username            TEXT NOT NULL UNIQUE,
		password_hash       TEXT NOT NULL,
		role                TEXT NOT NULL CHECK ( role IN ( 'owner', 'editor', 'viewer' ) ),
		created_at          TEXT NOT NULL,
		password_changed_at TEXT NOT NULL
	);
	CREATE TABLE sessions (
		token_hash TEXT PRIMARY KEY,
		user_id    INTEGER NOT NULL REFERENCES users ( id ) ON DELETE CASCADE,
		created_at TEXT NOT NULL,
		expires_at TEXT NOT NULL
	);
	CREATE INDEX sessions_user_id ON sessions ( user_id );`,
	// Imported snapshots in the workspace; `snapshot` is the validated JSON text, `revision` its hash.
	`CREATE TABLE datasets (
		id         TEXT PRIMARY KEY,
		revision   TEXT NOT NULL,
		snapshot   TEXT NOT NULL,
		updated_at TEXT NOT NULL
	);`,
	// Read tokens a sign-in chose to remember, sealed by sourceTokenStore.ts. They go with their session.
	// NULL once the source refused the token.
	`CREATE TABLE source_tokens (
		session_hash TEXT NOT NULL REFERENCES sessions ( token_hash ) ON DELETE CASCADE,
		source_id    TEXT NOT NULL,
		sealed_token BLOB,
		PRIMARY KEY ( session_hash, source_id )
	);`,
];

// BEGIN IMMEDIATE takes the write lock first, so whatever `work` reads stays true until it commits.
export function inTransaction( db, work ) {
	db.exec( "BEGIN IMMEDIATE" );
	try {
		const result = work();
		db.exec( "COMMIT" );
		return result;
	} catch ( error ) {
		db.exec( "ROLLBACK" );
		throw error;
	}
}

// The version is read under the lock, so the server and the CLI opening a new volume together
// cannot both run the same migration.
function _migrate( db ) {
	inTransaction( db, () => {
		const current = db.prepare( "PRAGMA user_version" ).get().user_version;
		for ( let version = current; version < MIGRATIONS.length; version++ ) {
			db.exec( MIGRATIONS[ version ] );
			db.exec( `PRAGMA user_version = ${ version + 1 }` );
		}
	} );
}

/** Open (creating when needed) the workspace database in `dir`. Times are ISO 8601 strings. */
export function openWorkspaceDb( dir ) {
	mkdirSync( dir, { recursive: true } );
	const db = new DatabaseSync( path.join( dir, DATABASE_FILE ) );
	try {
		db.exec( "PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;" );
		_migrate( db );
	} catch ( error ) {
		db.close();
		throw error;
	}
	return db;
}
