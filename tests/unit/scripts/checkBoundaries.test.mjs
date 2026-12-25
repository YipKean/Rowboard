import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const checker = fileURLToPath( new URL( "../../../scripts/checkBoundaries.mjs", import.meta.url ) );

test( "pure models reject browser globals while allowing local bindings", async () => {
	const lint           = new ESLint();
	const source         = `
		export const browserState = () => [localStorage, globalThis.document, fetch];
		export const localValue = (window: string) => window;
	`;
	const [ model ]      = await lint.lintText( source, { filePath: "src/features/dashboard/model/example.ts" } );
	assert.equal( model.messages.filter( ( message ) => message.ruleId === "no-restricted-globals" ).length, 3 );
	const [ controller ] = await lint.lintText( source, {
		filePath: "src/features/dashboard/controllers/example.ts",
	} );
	assert.ok( !controller.messages.some( ( message ) => message.ruleId === "no-restricted-globals" ) );
} );

test( "allows prototype consumers and rejects new production prototype imports", ( context ) => {
	const directory = mkdtempSync( path.join( tmpdir(), "dashboard-boundaries-" ) );
	context.after( () => rmSync( directory, { recursive: true, force: true } ) );

	function write( relative, source ) {
		const file = path.join( directory, "src", relative );
		mkdirSync( path.dirname( file ), { recursive: true } );
		writeFileSync( file, source );
	}

	function check() {
		const result = spawnSync( process.execPath, [ checker ], { cwd: directory, encoding: "utf8" } );
		assert.ifError( result.error );
		return result;
	}

	write( "app/prototypes/demo/page.tsx", 'import "@/components/ui/dialog/Modal";' );
	write( "features/dashboard/Dashboard.tsx", 'import "@/components/review/reviewEditor.module.css";' );
	write( "app/page.tsx", 'import("@/components/ui/dialog/Modal");' );
	assert.equal( check().status, 0 );

	write( "app/page.tsx", 'export { default } from "./prototypes/demo/page";' );
	write( "app/dashboard/Another.tsx", 'import "@/app/prototypes/transaction-review/prototype.module.css";' );
	write( "app/loader.ts", "import(`@/app/./prototypes/demo/page`);" );
	write( "app/model.ts", 'type Entry = import("@/app/prototypes/demo/page").Entry;' );
	write( "app/dynamic.ts", "import(`./${route}/page`);" );
	write( "components/loader.js", 'require("@/app/prototypes/demo/page");' );
	write(
		"features/dashboard/model/sample.ts",
		'import "react"; export { read } from "../persistence/sample";'
	);
	const { status, stderr } = check();
	assert.equal( status, 1, stderr );
	assert.match( stderr, /app\/page\.tsx: forbidden import \.\/prototypes/ );
	assert.match( stderr, /app\/dashboard\/Another\.tsx: forbidden import/ );
	assert.match( stderr, /app\/loader\.ts: forbidden import/ );
	assert.match( stderr, /app\/model\.ts: forbidden import/ );
	assert.match( stderr, /app\/dynamic\.ts: module specifier must be a string literal/ );
	assert.match( stderr, /components\/loader\.js: forbidden import/ );
	assert.match( stderr, /features\/dashboard\/model\/sample\.ts: forbidden import react/ );
	assert.match(
		stderr,
		/features\/dashboard\/model\/sample\.ts: forbidden import \.\.\/persistence\/sample/
	);
} );

test( "server files need the server-only guard except the plain Node account module", ( context ) => {
	const directory = mkdtempSync( path.join( tmpdir(), "dashboard-boundaries-" ) );
	context.after( () => rmSync( directory, { recursive: true, force: true } ) );
	mkdirSync( path.join( directory, "src", "server", "accounts" ), { recursive: true } );
	writeFileSync( path.join( directory, "src", "server", "accounts", "accountDb.mjs" ), "export {};" );
	writeFileSync( path.join( directory, "src", "server", "guarded.ts" ), 'import "server-only";' );
	const allowed   = spawnSync( process.execPath, [ checker ], { cwd: directory, encoding: "utf8" } );
	assert.equal( allowed.status, 0, allowed.stderr );

	writeFileSync( path.join( directory, "src", "server", "accounts", "other.mjs" ), "export {};" );
	const refused = spawnSync( process.execPath, [ checker ], { cwd: directory, encoding: "utf8" } );
	assert.equal( refused.status, 1 );
	assert.match( refused.stderr, /server\/accounts\/other\.mjs: missing server-only guard/ );
} );

test( "test files where no test command looks fail", ( context ) => {
	const directory = mkdtempSync( path.join( tmpdir(), "dashboard-boundaries-" ) );
	context.after( () => rmSync( directory, { recursive: true, force: true } ) );
	mkdirSync( path.join( directory, "src" ) );
	mkdirSync( path.join( directory, "scripts" ) );
	mkdirSync( path.join( directory, "tests", "unit" ), { recursive: true } );
	writeFileSync( path.join( directory, "tests", "unit", "placed.test.ts" ), "" );
	const allowed   = spawnSync( process.execPath, [ checker ], { cwd: directory, encoding: "utf8" } );
	assert.equal( allowed.status, 0, allowed.stderr );

	writeFileSync( path.join( directory, "src", "stray.test.ts" ), "" );
	writeFileSync( path.join( directory, "scripts", "stray.spec.mjs" ), "" );
	writeFileSync( path.join( directory, "tests", "loose.test.ts" ), "" );
	writeFileSync( path.join( directory, "tests", "unit", "browser.spec.ts" ), "" );
	const refused = spawnSync( process.execPath, [ checker ], { cwd: directory, encoding: "utf8" } );
	assert.equal( refused.status, 1 );
	assert.match( refused.stderr, /tests\/loose\.test\.ts: test files belong in tests\/unit\// );
	assert.match( refused.stderr, /tests\/unit\/browser\.spec\.ts: test files belong in tests\/unit\// );
	assert.match( refused.stderr, /src\/stray\.test\.ts: test files belong in tests\// );
	assert.match( refused.stderr, /scripts\/stray\.spec\.mjs: test files belong in tests\// );
} );
