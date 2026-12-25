import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { networkInterfaces } from "node:os";
import { createInterface } from "node:readline";
import { parseArgs, stripVTControlCharacters } from "node:util";
import qrcode from "qrcode-terminal";

const args               = process.argv.slice( 2 );
const { values, tokens } = parseArgs( {
	args,
	options: {
		"phone-path": { type: "string", default: "/" },
		"qr-only": { type: "boolean" },
		port: { type: "string", short: "p" },
		hostname: { type: "string", short: "H" },
	},
	allowPositionals: true,
	strict: false,
	tokens: true,
} );

const phonePath = values[ "phone-path" ];
if ( !phonePath.startsWith( "/" ) || new URL( phonePath, "http://phone.local" ).origin !== "http://phone.local" ) {
	console.error( "--phone-path must be a local path, such as /prototypes/daily-review." );
	process.exit( 2 );
}

const phoneArgumentIndexes = new Set();
for ( const token of tokens ) {
	if ( token.kind === "option" && token.name === "phone-path" ) {
		phoneArgumentIndexes.add( token.index );
		if ( !token.inlineValue ) {
			phoneArgumentIndexes.add( token.index + 1 );
		}
	}
}
const nextArgs             = args.filter( ( _, index ) => !phoneArgumentIndexes.has( index ) );

function isPrivateAddress( address ) {
	const [ first, second ] = address.split( "." ).map( Number );
	return (
		first === 10 || ( first === 172 && second >= 16 && second <= 31 ) || ( first === 192 && second === 168 )
	);
}

function interfacePriority( name ) {
	if ( /virtual|vethernet|wsl|docker|vpn|tailscale|tun|tap|vmnet/i.test( name ) ) {
		return 2;
	}
	if ( /wi-?fi|wlan|wireless|^en0$/i.test( name ) ) {
		return 0;
	}
	return 1;
}

const addresses = Object.entries( networkInterfaces() )
	.flatMap( ( [ name, entries ] ) =>
		( entries ?? [] )
			.filter( ( entry ) => entry.family === "IPv4" && !entry.internal && isPrivateAddress( entry.address ) )
			.map( ( entry ) => ( { name, address: entry.address } ) )
	)
	.sort( ( left, right ) => interfacePriority( left.name ) - interfacePriority( right.name ) );

if ( values[ "qr-only" ] ) {
	const hostname = values.hostname ?? "0.0.0.0";
	const address  = [ "0.0.0.0", "::" ].includes( hostname )
		? addresses[ 0 ]
		: addresses.find( ( entry ) => entry.address === hostname );
	try {
		if ( !address ) {
			throw new Error( "No private IPv4 address is available for this hostname." );
		}
		const port           = values.port ?? process.env.PORT ?? "3001";
		const protocol       = values[ "experimental-https" ] ? "https:" : "http:";
		const existingUrl    = new URL( `${ protocol }//${ address.address }:${ port }` );
		const requestOptions = { signal: AbortSignal.timeout( 5_000 ) };
		const health         = await fetch( new URL( "/api/health", existingUrl ), requestOptions );
		if ( !health.ok ) {
			throw new Error( `The server health check returned HTTP ${ health.status }.` );
		}
		const page           = await fetch( new URL( phonePath, existingUrl ), { signal: AbortSignal.timeout( 15_000 ) } );
		if ( !page.ok ) {
			throw new Error( `The requested page returned HTTP ${ page.status }.` );
		}
		const html           = await page.text();
		const asset          = [ ...html.matchAll( /<script[^>]*\bsrc="([^"]+)"/g ) ]
			.map( ( match ) => match[ 1 ].replaceAll( "&amp;", "&" ) )
			.find( ( source ) => source.startsWith( "/_next/" ) );
		if ( asset ) {
			const script = await fetch( new URL( asset, existingUrl ), {
				headers: { Origin: existingUrl.origin },
				signal: AbortSignal.timeout( 5_000 ),
			} );
			if ( !script.ok ) {
				throw new Error(
					"The server rejects LAN assets. Restart it with npm run dev to allow the current IP."
				);
			}
		}
		printPhonePreview( existingUrl );
	} catch ( error ) {
		console.error( `Could not show the running server QR: ${ error.message }` );
		console.error( "Check the server port; for example, npm run dev:qr -- --port 3002." );
		process.exitCode = 1;
	}
	process.exit( process.exitCode ?? 0 );
}

const require = createRequire( import.meta.url );
const server  = spawn(
	process.execPath,
	[
		require.resolve( "next/dist/bin/next" ),
		"dev",
		...( values.port || process.env.PORT ? [] : [ "--port", "3001" ] ),
		...( values.hostname ? [] : [ "--hostname", "0.0.0.0" ] ),
		...nextArgs,
	],
	{
		stdio: [ "inherit", "pipe", "inherit" ],
		env: { ...process.env, DEV_LAN_ORIGINS: addresses.map( ( entry ) => entry.address ).join( "," ) },
	}
);

function printPhonePreview( localUrl ) {
	const hostname           = values.hostname ?? "0.0.0.0";
	const reachableAddresses = [ "0.0.0.0", "::" ].includes( hostname )
		? addresses
		: addresses.filter( ( entry ) => entry.address === hostname );
	if ( !reachableAddresses.length ) {
		console.log(
			"\nPhone QR unavailable: no private IPv4 address is reachable on the bound hostname. Connect to Wi-Fi and use --hostname 0.0.0.0.\n"
		);
		return;
	}

	const phoneUrls = reachableAddresses.map( ( entry ) => ( {
		...entry,
		url: new URL( phonePath, `${ localUrl.protocol }//${ entry.address }:${ localUrl.port }` ).href,
	} ) );
	const primary   = phoneUrls[ 0 ];
	console.log( `\nPhone preview (${ primary.name }): ${ primary.url }` );
	console.log( "Scan with your phone camera on the same Wi-Fi:\n" );
	try {
		qrcode.generate( primary.url, { small: true } );
	} catch ( error ) {
		console.error( `Could not render the QR code: ${ error.message }. Open the URL above.` );
	}
	for ( const alternative of phoneUrls.slice( 1 ) ) {
		console.log( `Other interface (${ alternative.name }): ${ alternative.url }` );
	}
	console.log();
}

let localUrl;
let printed          = false;
const serverLifetime = new AbortController();
async function printWhenServing() {
	try {
		// Next can log readiness before its config and dev-lock checks finish.
		const response = await fetch( new URL( "/api/health", localUrl ), {
			signal: AbortSignal.any( [ serverLifetime.signal, AbortSignal.timeout( 30_000 ) ] ),
		} );
		if ( response.ok && !serverLifetime.signal.aborted ) {
			printPhonePreview( localUrl );
		} else if ( !serverLifetime.signal.aborted ) {
			console.error( `Phone QR unavailable: the development health check returned ${ response.status }.` );
		}
	} catch {
		if ( !serverLifetime.signal.aborted ) {
			console.error(
				"Phone QR unavailable: the development server did not respond to its health check."
			);
		}
	}
}

server.stdout.on( "data", ( chunk ) => process.stdout.write( chunk ) );
const output = createInterface( { input: server.stdout } );
output.on( "line", ( rawLine ) => {
	const line       = stripVTControlCharacters( rawLine );
	const localMatch = line.match( /Local:\s+(https?:\/\/\S+)/ );
	if ( localMatch ) {
		localUrl = new URL( localMatch[ 1 ] );
	}
	if ( !printed && localUrl && /Ready in\b/.test( line ) ) {
		printed = true;
		void printWhenServing();
	}
} );

let stopSignal;
function stop( signal ) {
	if ( stopSignal ) {
		return;
	}
	stopSignal = signal;
	serverLifetime.abort();
	if ( process.platform === "win32" ) {
		// Next's CLI forks its server; stop that tree too on Windows.
		spawn( "taskkill", [ "/pid", String( server.pid ), "/T", "/F" ], { stdio: "ignore", windowsHide: true } );
	} else {
		server.kill( signal );
	}
}
process.once( "SIGINT", () => stop( "SIGINT" ) );
process.once( "SIGTERM", () => stop( "SIGTERM" ) );
server.once( "error", ( error ) => {
	console.error( `Could not start Next.js: ${ error.message }` );
	process.exitCode = 1;
} );
server.once( "exit", ( code ) => {
	serverLifetime.abort();
	process.exitCode = stopSignal ? ( stopSignal === "SIGINT" ? 130 : 143 ) : ( code ?? 1 );
} );
