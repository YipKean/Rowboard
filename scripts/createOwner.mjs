// Create the first owner, or with --reset set a new password for an existing owner.
//   node scripts/createOwner.mjs [--reset]
// On a terminal it prompts (the password is not echoed, asked twice). When stdin is piped it
// reads the username on the first line and the password on the second.
import { createInterface } from "node:readline/promises";
import { createOwner, openAccountDb, resetOwnerPassword } from "../src/server/accounts/accountDb.mjs";
import { resolveDataDir } from "../src/server/dataDir.mjs";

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
		process.stdout.write( prompt );
		process.stdin.setRawMode( true );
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

async function main() {
	const reset                  = process.argv.includes( "--reset" );
	const dir                    = resolveDataDir( process.env.DATA_DIR, process.cwd() );
	if ( !dir ) {
		_fail( "DATA_DIR is off, so there is no server storage for accounts. Set DATA_DIR to a folder." );
	}
	const { username, password } = process.stdin.isTTY ? await _readTerminal() : await _readPiped();
	let db;
	try {
		db = openAccountDb( dir );
	} catch ( error ) {
		_fail( `Could not open the account database in ${ dir }: ${ error.message }` );
	}
	const result                 = reset
		? await resetOwnerPassword( db, username, password )
		: await createOwner( db, username, password );
	db.close();
	if ( !result.ok ) {
		_fail( result.reason );
	}
	console.log( reset ? `Password reset for owner ${ result.username }.` : `Created owner ${ result.username }.` );
}

main().catch( ( error ) => _fail( `Failed: ${ error.message }` ) );
