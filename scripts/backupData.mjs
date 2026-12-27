// node scripts/backupData.mjs <new folder>
// node scripts/backupData.mjs --restore <backup folder>  (stop the server first)
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
	copyFile,
	cp,
	lstat,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rename,
	rm,
	rmdir,
	writeFile,
} from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { resolveDataDir } from "../src/server/dataDir.mjs";
import { DATABASE_FILE } from "../src/server/workspaceDb.mjs";

const stores    = [ DATABASE_FILE, "views.json", "review.json", "source-fields.json", "message-formats.json" ];
const sideFiles = [ "-wal", "-shm", "-journal" ].map( ( suffix ) => DATABASE_FILE + suffix );
const manifest  = "backup.json";

async function _dataFolder() {
	// Docker supplies DATA_DIR directly. A host invocation follows npm run dev by default.
	if ( process.env.DATA_DIR === undefined ) {
		const { default: env } = await import( "@next/env" );
		env.loadEnvConfig( process.cwd(), process.env.NODE_ENV !== "production" );
	}
	const dir = resolveDataDir( process.env.DATA_DIR, process.cwd() );
	if ( !dir ) {
		throw new Error( `DATA_DIR is ${ process.env.DATA_DIR.trim() }, so there are no files to back up here.` );
	}
	return path.resolve( dir );
}

async function _entries( dir ) {
	try {
		return await readdir( dir );
	} catch ( error ) {
		if ( error.code === "ENOENT" ) {
			return null;
		}
		throw error;
	}
}

function _copyDatabase( source, target ) {
	const db = new DatabaseSync( source, { readOnly: true } );
	try {
		// VACUUM includes committed writes that are still in the live WAL.
		db.prepare( "VACUUM INTO ?" ).run( target );
	} finally {
		db.close();
	}
}

function _checkDatabase( file, restoring ) {
	const db = new DatabaseSync( file );
	try {
		if ( db.prepare( "PRAGMA integrity_check" ).get().integrity_check !== "ok" ) {
			throw new Error( "The backup database failed its integrity check." );
		}
		db.prepare(
			"SELECT users.id, sessions.token_hash, datasets.revision FROM users, sessions, datasets LIMIT 0"
		);
		if ( restoring ) {
			// Never reactivate a session revoked since this snapshot.
			db.exec( "DELETE FROM sessions" );
		}
	} finally {
		db.close();
	}
}

async function _checksums( dir, files ) {
	const sums = {};
	for ( const name of files ) {
		const file   = path.join( dir, name );
		if ( !( await lstat( file ) ).isFile() ) {
			throw new Error( `Expected a regular file for ${ name }.` );
		}
		if ( name !== DATABASE_FILE ) {
			const value = JSON.parse( await readFile( file, "utf8" ) );
			if ( !value || typeof value !== "object" || Array.isArray( value ) ) {
				throw new Error( `Invalid dashboard data in ${ name }.` );
			}
		}
		const hash   = createHash( "sha256" );
		for await ( const chunk of createReadStream( file ) ) {
			hash.update( chunk );
		}
		sums[ name ] = hash.digest( "hex" );
	}
	return sums;
}

function _copied( source ) {
	const name = path.basename( source );
	return (
		name !== DATABASE_FILE &&
		!sideFiles.includes( name ) &&
		!name.endsWith( ".tmp" ) &&
		!name.startsWith( ".rollback-" ) &&
		!name.startsWith( ".restore-" )
	);
}

async function _backup( dir, destination ) {
	const entries  = await _entries( dir );
	if ( !entries ) {
		throw new Error( `There is no data folder at ${ dir }.` );
	}
	if ( !stores.some( ( name ) => entries.includes( name ) ) ) {
		throw new Error( `No dashboard data to back up in ${ dir }.` );
	}
	const existing = await _entries( destination );
	if ( existing?.length ) {
		throw new Error( `${ destination } is not empty. Choose a new folder.` );
	}
	await mkdir( path.dirname( destination ), { recursive: true } );
	const stage    = await mkdtemp( destination + ".tmp-" );
	try {
		await cp( dir, stage, { recursive: true, filter: ( item ) => item === dir || _copied( item ) } );
		if ( entries.includes( DATABASE_FILE ) ) {
			const database = path.join( stage, DATABASE_FILE );
			_copyDatabase( path.join( dir, DATABASE_FILE ), database );
			_checkDatabase( database, false );
		}
		const copied = await readdir( stage );
		const files  = stores.filter( ( name ) => copied.includes( name ) );
		if ( !files.length || stores.some( ( name ) => entries.includes( name ) && !files.includes( name ) ) ) {
			throw new Error( "Dashboard data disappeared during backup." );
		}
		const sums   = await _checksums( stage, files );
		await writeFile( path.join( stage, manifest ), JSON.stringify( sums ), { flag: "wx" } );
		if ( existing ) {
			// Windows cannot rename a directory over an empty one. rmdir refuses a non-empty target.
			await rmdir( destination );
		}
		await rename( stage, destination );
	} catch ( error ) {
		await rm( stage, { recursive: true, force: true } );
		throw error;
	}
	console.log( `Backed up ${ dir } to ${ destination }.` );
}

// The data directory itself can be a Docker mount. Move only the dashboard files within it.
async function _install( dir, stage, files ) {
	const entries  = await readdir( dir );
	const previous = [ ...stores, ...sideFiles ].filter( ( name ) => entries.includes( name ) );
	if ( previous.includes( DATABASE_FILE ) && !files.includes( DATABASE_FILE ) ) {
		throw new Error( "Cannot replace an existing database with a JSON-only backup." );
	}
	const rollback = previous.length ? await mkdtemp( path.join( dir, ".rollback-" ) ) : null;
	const moved    = [];
	async function move( name, from, to ) {
		const source = path.join( from, name );
		const target = path.join( to, name );
		await rename( source, target );
		moved.push( { source, target } );
	}
	try {
		for ( const name of previous ) {
			await move( name, dir, rollback );
		}
		for ( const name of files ) {
			await move( name, stage, dir );
		}
	} catch ( error ) {
		for ( const { source, target } of moved.reverse() ) {
			await rename( target, source );
		}
		throw error;
	}
	if ( rollback ) {
		console.log( `Previous files retained at ${ rollback }.` );
	}
}

async function _restore( dir, backup ) {
	const expected = JSON.parse( await readFile( path.join( backup, manifest ), "utf8" ) );
	const entries  = await readdir( backup );
	const files    = stores.filter( ( name ) => entries.includes( name ) );
	if ( !files.length ) {
		throw new Error( "Missing dashboard files in the backup manifest." );
	}
	await mkdir( dir, { recursive: true } );
	const stage    = await mkdtemp( path.join( dir, ".restore-" ) );
	try {
		for ( const name of files ) {
			await copyFile( path.join( backup, name ), path.join( stage, name ) );
		}
		if ( !isDeepStrictEqual( expected, await _checksums( stage, files ) ) ) {
			throw new Error( "Backup checksum mismatch." );
		}
		if ( files.includes( DATABASE_FILE ) ) {
			_checkDatabase( path.join( stage, DATABASE_FILE ), true );
		}
		await _install( dir, stage, files );
	} finally {
		await rm( stage, { recursive: true, force: true } );
	}
	console.log( `Restored ${ backup } to ${ dir }. Sign in again.` );
}

async function main() {
	const args     = process.argv.slice( 2 );
	const restore  = args[ 0 ] === "--restore";
	const target   = args[ restore ? 1 : 0 ];
	if ( !target || target.startsWith( "--" ) || args.length !== ( restore ? 2 : 1 ) ) {
		throw new Error( "Usage: node scripts/backupData.mjs [--restore] <folder>" );
	}
	const data     = await _dataFolder();
	const backup   = path.resolve( target );
	const relative = path.relative( data, backup );
	if ( !relative || ( relative.split( path.sep )[ 0 ] !== ".." && !path.isAbsolute( relative ) ) ) {
		throw new Error( `The backup must be outside the data folder ${ data }.` );
	}
	if ( restore ) {
		await _restore( data, backup );
	} else {
		await _backup( data, backup );
	}
}

main().catch( ( error ) => {
	console.error( `Failed: ${ error.message }` );
	process.exitCode = 1;
} );
