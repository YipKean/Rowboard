import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { ESLint } from "eslint";
import prettier from "prettier";

const write = process.argv.includes( "--write" );
const check = process.argv.includes( "--check" );
if ( write === check ) {
	console.error( "Use --write or --check." );
	process.exit( 2 );
}

const options        = JSON.parse( await readFile( ".prettierrc.json", "utf8" ) );
const extensions     = new Set( [ ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".css", ".json" ] );
const codeExtensions = new Set( [ ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs" ] );
const files          = [
	".prettierrc.json",
	"eslint.config.mjs",
	"next.config.ts",
	"playwright.config.ts",
	"package.json",
	"tsconfig.json",
];

async function collect( directory ) {
	for ( const entry of await readdir( directory, { withFileTypes: true } ) ) {
		const file = path.join( directory, entry.name );
		if ( entry.isDirectory() ) {
			await collect( file );
		} else if ( extensions.has( path.extname( file ) ) ) {
			files.push( file );
		}
	}
}

for ( const directory of [ "src", "scripts", "tests" ] ) {
	await collect( directory );
}

const eslint = new ESLint( { fix: true } );

async function applyLintFixes( text, file ) {
	if ( !codeExtensions.has( path.extname( file ) ) ) {
		return text;
	}
	const [ result ] = await eslint.lintText( text, { filePath: file } );
	return result.output ?? text;
}

let changed = 0;
for ( const file of files.sort() ) {
	const source    = await readFile( file, "utf8" );
	// ESLint adds missing braces before Prettier lays them out,
	// then restores the spacing that Prettier removes.
	const pretty    = await prettier.format( await applyLintFixes( source, file ), { ...options, filepath: file } );
	const formatted = await applyLintFixes( pretty, file );
	const current   = check ? source.replaceAll( "\r\n", "\n" ) : source;
	if ( formatted !== current ) {
		changed++;
		if ( write ) {
			await writeFile( file, formatted );
		} else {
			console.error( `${ file } is not formatted.` );
		}
	}
}

if ( check && changed ) {
	process.exitCode = 1;
} else {
	console.log( write ? `Formatted ${ changed } file(s).` : "All managed files use project formatting." );
}
