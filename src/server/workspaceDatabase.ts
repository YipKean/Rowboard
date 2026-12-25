import "server-only";
import type { DatabaseSync } from "node:sqlite";
import { openWorkspaceDb } from "./workspaceDb.mjs";

const databases = new Map<string, DatabaseSync>();

/** The cached workspace database connection for `dir`, opened (and migrated) on first use. */
export function workspaceDatabase( dir: string ) {
	let db = databases.get( dir );
	if ( !db ) {
		db = openWorkspaceDb( dir );
		databases.set( dir, db );
	}
	return db;
}

/** Close the cached connections. Tests call this before deleting a temporary data folder. */
export function closeWorkspaceDatabases() {
	for ( const db of databases.values() ) {
		db.close();
	}
	databases.clear();
}
