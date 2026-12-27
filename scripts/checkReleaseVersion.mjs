import { readFile } from "node:fs/promises";

const manifest    = JSON.parse( await readFile( new URL( "../package.json", import.meta.url ), "utf8" ) );
const lock        = JSON.parse( await readFile( new URL( "../package-lock.json", import.meta.url ), "utf8" ) );
const tag         = process.argv[ 2 ];
const expectedTag = `v${ manifest.version }`;

if ( lock.version !== manifest.version || lock.packages?.[ "" ]?.version !== manifest.version ) {
	console.error( "The package version and both root lockfile versions must match." );
	process.exitCode = 1;
}

if ( tag !== undefined && tag !== expectedTag ) {
	console.error( `Release tag ${ tag } must match the build stamp ${ expectedTag }.` );
	process.exitCode = 1;
}
