import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
const root       = path.resolve( "src" );
// Plain Node modules that scripts/createOwner.mjs imports inside the runtime image, where
// `server-only` is not installed. App imports go through server-only modules.
const PLAIN_NODE = new Set( [
	"server/accounts/accountDb.mjs",
	"server/accounts/accountDb.d.mts",
	"server/accounts/accountPg.mjs",
	"server/accounts/accountPg.d.mts",
	"server/workspaceDb.mjs",
	"server/workspaceDb.d.mts",
	"server/workspacePg.mjs",
	"server/workspacePg.d.mts",
	"server/postgres.mjs",
	"server/postgres.d.mts",
	"server/dataDir.mjs",
	"server/dataDir.d.mts",
] );

function isPrototype( relative ) {
	return relative === "app/prototypes" || relative?.startsWith( "app/prototypes/" );
}

let failures = 0;
function check( file ) {
	const relative = path.relative( root, file ).replaceAll( "\\", "/" );
	const feature  = relative.match( /^features\/([^/]+)\// )?.[ 1 ];
	const server   = relative.startsWith( "server/" ) || relative.includes( "/server/" );
	const source   = fs.readFileSync( file, "utf8" );
	const ast      = ts.createSourceFile( file, source, ts.ScriptTarget.Latest, true );
	function inspect( node ) {
		let specifier;
		if ( ts.isImportDeclaration( node ) || ts.isExportDeclaration( node ) ) {
			specifier = node.moduleSpecifier;
		} else if ( ts.isImportTypeNode( node ) && ts.isLiteralTypeNode( node.argument ) ) {
			specifier = node.argument.literal;
		} else if ( ts.isExternalModuleReference( node ) ) {
			specifier = node.expression;
		} else if (
			ts.isCallExpression( node ) &&
			( node.expression.kind === ts.SyntaxKind.ImportKeyword ||
				( ts.isIdentifier( node.expression ) && node.expression.text === "require" ) )
		) {
			specifier = node.arguments[ 0 ];
			if ( !specifier || !ts.isStringLiteralLike( specifier ) ) {
				console.error( `${ relative }: module specifier must be a string literal` );
				failures++;
			}
		}
		if ( specifier && ts.isStringLiteralLike( specifier ) ) {
			const name          = specifier.text;
			const target        = name.startsWith( "@/" )
				? path.posix.normalize( name.slice( 2 ) )
				: name.startsWith( "." )
					? path.relative( root, path.resolve( path.dirname( file ), name ) ).replaceAll( "\\", "/" )
					: null;
			const targetFeature = target?.match( /^features\/([^/]+)\// )?.[ 1 ];
			const targetServer  = target?.startsWith( "server/" ) || target?.includes( "/server/" );
			const api           = relative.startsWith( "app/api/" );
			const model         = relative.includes( "/model/" );
			const invalid       =
				target &&
				( target.startsWith( ".." ) ||
					( isPrototype( target ) && !isPrototype( relative ) ) ||
					( feature &&
						( target.startsWith( "app/" ) ||
							( targetFeature && targetFeature !== feature ) ||
							( !server && targetServer ) ) ) ||
					( /^(components|lib)\//.test( relative ) && /^(features|app|server)\//.test( target ) ) ||
					( relative.startsWith( "server/" ) && /^(features|app|components)\//.test( target ) ) ||
					( relative.startsWith( "app/" ) && !api && targetServer ) ||
					( api && targetFeature && !targetServer && !target.endsWith( "/contracts" ) ) ||
					( server && targetFeature && !targetServer && !target.endsWith( "/contracts" ) ) );
			const invalidModel  =
				model &&
				( /^(?:react|react-dom)(?:\/|$)/.test( name ) ||
					( !!target && /(?:^|\/)(?:controllers|persistence|components)\//.test( target ) ) );
			if ( invalid || invalidModel || ( name.startsWith( "node:" ) && !server ) ) {
				console.error( `${ relative }: forbidden import ${ name }` );
				failures++;
			}
		}
		ts.forEachChild( node, inspect );
	}
	inspect( ast );
	if ( server && !PLAIN_NODE.has( relative ) && !source.includes( 'import "server-only"' ) ) {
		console.error( `${ relative }: missing server-only guard` );
		failures++;
	}
}
function walk( directory ) {
	for ( const entry of fs.readdirSync( directory, { withFileTypes: true } ) ) {
		const file = path.join( directory, entry.name );
		if ( entry.isDirectory() ) {
			walk( file );
		} else if ( /\.(?:[cm]?[jt]s|[jt]sx)$/.test( file ) && !/\.test\.[^.]+$/.test( file ) ) {
			check( file );
		}
	}
}
walk( root );
// `npm test` runs tests/unit/**/*.test.* and Playwright runs tests/e2e/. A test file anywhere else would never run.
for ( const file of fs.globSync( "**/*.{test,spec}.*", {
	exclude: [ "tests/unit/**/*.test.*", "tests/e2e/**", "**/node_modules/**" ],
} ) ) {
	console.error( `${ file.replaceAll( "\\", "/" ) }: test files belong in tests/unit/ (*.test.*) or tests/e2e/` );
	failures++;
}
if ( failures ) {
	process.exitCode = 1;
} else {
	console.log( "Import boundaries passed." );
}
