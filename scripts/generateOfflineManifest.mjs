import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

const root       = process.cwd();
const staticRoot = path.join( root, ".next", "static" );
const buildId    = ( await readFile( path.join( root, ".next", "BUILD_ID" ), "utf8" ) ).trim();
const assets     = [];

async function collectAssets( directory ) {
	for ( const entry of await readdir( directory, { withFileTypes: true } ) ) {
		const filePath = path.join( directory, entry.name );
		if ( entry.isDirectory() ) {
			await collectAssets( filePath );
			continue;
		}

		if ( !/\.(?:js|css|wasm|woff2)$/i.test( entry.name ) ) {
			continue;
		}

		const relativePath = path.relative( staticRoot, filePath ).split( path.sep ).join( "/" );
		assets.push( `/_next/static/${ relativePath }` );
	}
}

await collectAssets( staticRoot );
assets.sort();
if ( !assets.some( ( asset ) => asset.endsWith( ".wasm" ) ) ) {
	throw new Error( "The production build did not emit the SQLite WASM asset." );
}

const workerTemplate = await readFile( path.join( root, "scripts", "service-worker.template.js" ), "utf8" );
const worker         = workerTemplate
	.replaceAll( "__BUILD_ID__", JSON.stringify( buildId ) )
	.replace( "__ASSETS__", JSON.stringify( assets ) );
await mkdir( path.join( root, "public" ), { recursive: true } );
await writeFile( path.join( root, "public", "service-worker.js" ), worker, "utf8" );
