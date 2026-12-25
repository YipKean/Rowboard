// Plain JavaScript on Node built-ins only, shared by the file stores and scripts/createOwner.mjs,
// which runs with `node` inside the runtime image. Keep dataDir.d.mts in sync with this file.
import path from "node:path";

/** Whether DATA_DIR says to keep the workspace in the PostgreSQL database at DATABASE_URL. */
export function keepsInDatabase( value ) {
	return value?.trim() === "database";
}

/** The data folder: the trimmed DATA_DIR, `<cwd>/data` when unset, or null when it is `off` or `database`. */
export function resolveDataDir( value, cwd ) {
	const dir = value?.trim() || path.join( cwd, "data" );
	return dir === "off" || keepsInDatabase( dir ) ? null : dir;
}
