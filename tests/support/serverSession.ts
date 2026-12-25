import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { SESSION_COOKIE } from "../../src/server/accounts/sessionCookie";
import { closeWorkspaceDatabases } from "../../src/server/workspaceDatabase";
import { login } from "../../src/server/accounts/sessions";
import { addAccount, testAccounts, type TestRole } from "./accounts";

type Cleanup = { after( fn: () => void | Promise<void> ): void };

/** The session in a login result. Throws when the login was refused or limited. */
export function sessionOf( result: Awaited<ReturnType<typeof login>> ) {
	if ( !result || "limited" in result ) {
		throw new Error( "The test login failed." );
	}
	return result;
}

/** The Cookie header value for a fresh session of `role` in `dir`. Unit tests only: it loads server-only code. */
export async function cookieFor( dir: string, role: TestRole ) {
	await addAccount( dir, role );
	const { username, password } = testAccounts[ role ];
	const session                = sessionOf( await login( dir, username, password ) );
	return `${ SESSION_COOKIE }=${ session.token }`;
}

/** A temporary data folder that DATA_DIR points at until the test ends. Cleanup closes its account database first. */
export async function tempDataDir( context: Cleanup ) {
	const dir            = await mkdtemp( path.join( tmpdir(), "access-" ) );
	const original       = process.env.DATA_DIR;
	process.env.DATA_DIR = dir;
	context.after( async () => {
		closeWorkspaceDatabases();
		if ( original === undefined ) {
			delete process.env.DATA_DIR;
		} else {
			process.env.DATA_DIR = original;
		}
		await rm( dir, { recursive: true, force: true } );
	} );
	return dir;
}
