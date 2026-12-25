import "server-only";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveDataDir } from "./dataDir.mjs";
import { revisionOf, type DocumentStorage } from "./documentStore";

// `DATA_DIR=off` keeps saved data in each browser only, for hosts without a writable disk.
export function dataDir() {
	return resolveDataDir( process.env.DATA_DIR, process.cwd() );
}

// Windows refuses to replace a file that another process holds open without delete
// sharing (a sync client or virus scanner reading the last write), so retry briefly.
const LOCKED_CODES = new Set( [ "EPERM", "EBUSY", "EACCES" ] );
const RENAME_TRIES = 6;

export async function replaceFile(
	from: string,
	to: string,
	move: ( from: string, to: string ) => Promise<void> = rename
) {
	for ( let attempt = 1; ; attempt++ ) {
		try {
			await move( from, to );
			return;
		} catch ( error ) {
			if ( attempt >= RENAME_TRIES || !LOCKED_CODES.has( ( error as NodeJS.ErrnoException ).code ?? "" ) ) {
				throw error;
			}
			await new Promise( ( resolve ) => setTimeout( resolve, 20 * 2 ** attempt ) );
		}
	}
}

async function _read( file: string ) {
	try {
		return await readFile( file, "utf8" );
	} catch ( error ) {
		if ( ( error as NodeJS.ErrnoException ).code === "ENOENT" ) {
			return "";
		}
		throw error;
	}
}

async function _replace( file: string, baseRevision: string, text: string, check: () => void ) {
	if ( revisionOf( await _read( file ) ) !== baseRevision ) {
		return false;
	}
	await mkdir( path.dirname( file ), { recursive: true } );
	await writeFile( `${ file }.tmp`, text, "utf8" );
	check();
	await replaceFile( `${ file }.tmp`, file );
	return true;
}

// Writes wait for each other, so the check and the write act as one step.
let queue: Promise<unknown> = Promise.resolve();

/** One JSON file per document in the data directory. A write stops when `check` throws just before it is stored. */
export function fileDocuments( dir: string, check: () => void = () => {} ): DocumentStorage {
	const file = ( name: string ) => path.join( dir, `${ name }.json` );
	return {
		read: ( name ) => _read( file( name ) ),
		replace( name, baseRevision, text ) {
			const run = queue.then( () => _replace( file( name ), baseRevision, text, check ) );
			queue     = run.catch( () => undefined );
			return run;
		},
	};
}
