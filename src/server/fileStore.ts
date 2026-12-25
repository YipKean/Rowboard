import "server-only";
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveDataDir } from "./dataDir.mjs";

export type FileStoreState = { revision: string; value: unknown };
export type FileStoreWrite =
	| { ok: true; revision: string }
	| { ok: false; reason: "invalid" | "outdated" }
	| ( { ok: false; reason: "conflict" } & FileStoreState );
export type FileStore      = ReturnType<typeof createFileStore>;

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

function _revision( text: string ) {
	return text ? createHash( "sha256" ).update( text ).digest( "hex" ).slice( 0, 16 ) : "";
}

/**
 * One JSON file in the data directory, written whole against the revision the writer started from.
 * `replaceable` says whether a writer that reads `format` may replace the value stored now.
 */
export function createFileStore(
	fileName: string,
	serialize: ( raw: unknown ) => string,
	replaceable: ( current: unknown, format: number ) => boolean = () => true
) {
	let queue: Promise<unknown> = Promise.resolve();
	const file                  = ( dir: string ) => path.join( dir, fileName );

	async function readText( dir: string ) {
		try {
			return await readFile( file( dir ), "utf8" );
		} catch ( error ) {
			if ( ( error as NodeJS.ErrnoException ).code === "ENOENT" ) {
				return "";
			}
			throw error;
		}
	}

	async function read( dir: string ): Promise<FileStoreState> {
		const text = await readText( dir );
		return { revision: _revision( text ), value: text ? JSON.parse( text ) : null };
	}

	async function _write(
		dir: string,
		baseRevision: string,
		raw: unknown,
		format: number
	): Promise<FileStoreWrite> {
		const text    = serialize( raw );
		if ( !text ) {
			return { ok: false, reason: "invalid" };
		}
		const current = await readText( dir );
		if ( _revision( current ) !== baseRevision ) {
			return {
				ok: false,
				reason: "conflict",
				revision: _revision( current ),
				value: current ? JSON.parse( current ) : null,
			};
		}
		if ( current && !replaceable( JSON.parse( current ), format ) ) {
			return { ok: false, reason: "outdated" };
		}
		await mkdir( dir, { recursive: true } );
		await writeFile( `${ file( dir ) }.tmp`, text, "utf8" );
		await replaceFile( `${ file( dir ) }.tmp`, file( dir ) );
		return { ok: true, revision: _revision( text ) };
	}

	// Writes are serialized so the checks and the write act as one step. A writer that names no format
	// counts as the oldest one.
	function write( dir: string, baseRevision: string, raw: unknown, format = 1 ): Promise<FileStoreWrite> {
		const run = queue.then( () => _write( dir, baseRevision, raw, format ) );
		queue     = run.catch( () => undefined );
		return run;
	}

	return { read, write };
}
