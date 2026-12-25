// Create the first owner, or with --reset set a new password for an existing owner.
//   node scripts/createOwner.mjs [--reset] [--database]
// --database (or DATA_DIR=database) uses the PostgreSQL database at DATABASE_URL, and asks for that
// address without showing it when it is not set.
// On a terminal it prompts (the password is not echoed, asked twice). When stdin is piped it
// reads the username on the first line and the password on the second.
import { createInterface } from "node:readline/promises";
import { createOwner, openAccountDb, resetOwnerPassword } from "../src/server/accounts/accountDb.mjs";
import { keepsInDatabase, resolveDataDir } from "../src/server/dataDir.mjs";

// A hosted database that sleeps when unused can take a while to wake up.
const CONNECT_MILLIS = 30_000;

function _fail( message ) {
	console.error( message );
	process.exit( 1 );
}

async function _readPiped() {
	const chunks = [];
	for await ( const chunk of process.stdin ) {
		chunks.push( chunk );
	}
	const lines  = Buffer.concat( chunks ).toString( "utf8" ).split( /\r?\n/ );
	return { username: lines[ 0 ] ?? "", password: lines[ 1 ] ?? "" };
}

function _readSecret( prompt ) {
	return new Promise( ( resolve ) => {
		let secret = "";
		// Before the prompt: what arrives while the terminal still echoes would be shown.
		process.stdin.setRawMode( true );
		process.stdout.write( prompt );
		process.stdin.resume();
		process.stdin.setEncoding( "utf8" );
		function onData( text ) {
			for ( const character of text ) {
				if ( character === "\u0003" ) {
					process.stdout.write( "\n" );
					process.exit( 1 );
				}
				if ( character === "\r" || character === "\n" ) {
					process.stdin.setRawMode( false );
					process.stdin.pause();
					process.stdin.off( "data", onData );
					process.stdout.write( "\n" );
					resolve( secret );
					return;
				}
				secret =
					character === "\u007f" || character === "\b" ? secret.slice( 0, -1 ) : secret + character;
			}
		}
		process.stdin.on( "data", onData );
	} );
}

async function _readTerminal() {
	const lines    = createInterface( { input: process.stdin, output: process.stdout } );
	const username = await lines.question( "Owner username: " );
	lines.close();
	const password = await _readSecret( "Password: " );
	const again    = await _readSecret( "Password again: " );
	if ( password !== again ) {
		_fail( "The passwords do not match." );
	}
	return { username, password };
}

function _openFolder() {
	const dir = resolveDataDir( process.env.DATA_DIR, process.cwd() );
	if ( !dir ) {
		_fail( "DATA_DIR is off, so there is no server storage for accounts. Set DATA_DIR to a folder." );
	}
	async function save( username, password, reset ) {
		let db;
		try {
			db = openAccountDb( dir );
		} catch ( error ) {
			_fail( `Could not open the account database in ${ dir }: ${ error.message }` );
		}
		const change = reset ? resetOwnerPassword : createOwner;
		return change( db, username, password ).finally( () => db.close() );
	}
	return { save, place: dir };
}

async function _openPostgres() {
	const set                                             = process.env.DATABASE_URL?.trim();
	const url                                             =
		set ||
		( process.stdin.isTTY && ( await _readSecret( "Database address (DATABASE_URL, not shown): " ) ).trim() );
	if ( !url ) {
		_fail( "Set DATABASE_URL to the connection string of the PostgreSQL database." );
	}
	// Loaded only here, so the folder mode needs nothing but Node.
	const [ accounts, { openPostgres }, { workspacePg } ] = await Promise.all( [
		import( "../src/server/accounts/accountPg.mjs" ),
		import( "../src/server/postgres.mjs" ),
		import( "../src/server/workspacePg.mjs" ),
	] );
	async function save( username, password, reset ) {
		console.log( "Connecting to the database..." );
		const connection = openPostgres( url, CONNECT_MILLIS );
		const change     = reset ? accounts.resetOwnerPassword : accounts.createOwner;
		return change( workspacePg( connection ), username, password ).finally( () => connection.close() );
	}
	return { save, place: "the PostgreSQL database" };
}

async function main() {
	const reset                  = process.argv.includes( "--reset" );
	const inDatabase             = process.argv.includes( "--database" ) || keepsInDatabase( process.env.DATA_DIR );
	const { save, place }        = inDatabase ? await _openPostgres() : _openFolder();
	const { username, password } = process.stdin.isTTY ? await _readTerminal() : await _readPiped();
	const result                 = await save( username, password, reset );
	if ( !result.ok ) {
		_fail( result.reason );
	}
	// Names the place: an owner created in a folder by mistake cannot sign in to a hosted dashboard.
	console.log( `${ reset ? "Password reset for" : "Created" } owner ${ result.username } in ${ place }.` );
}

main().catch( ( error ) => _fail( `Failed: ${ error.message }` ) );
