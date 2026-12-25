import { hashPassword, openAccountDb } from "../../src/server/accounts/accountDb.mjs";

// One account per role, inserted directly so every spec starts with them, whatever /accounts did before.
export const testAccounts = {
	owner: { username: "owner1", password: "password1234" },
	editor: { username: "editor1", password: "password1234" },
	viewer: { username: "viewer1", password: "password1234" },
} as const;

export type TestRole = keyof typeof testAccounts;

/** Creates the account for `role` in `dir`, or resets its password and role when it exists. */
export async function addAccount( dir: string, role: TestRole ) {
	const { username, password } = testAccounts[ role ];
	const hash                   = await hashPassword( password );
	const now                    = new Date().toISOString();
	const db                     = openAccountDb( dir );
	try {
		db.prepare(
			"INSERT INTO users ( username, password_hash, role, created_at, password_changed_at ) " +
				"VALUES ( ?, ?, ?, ?, ? ) ON CONFLICT ( username ) DO UPDATE SET " +
				"password_hash = excluded.password_hash, role = excluded.role, password_changed_at = excluded.password_changed_at"
		).run( username, hash, role, now, now );
	} finally {
		db.close();
	}
}

/** Removes every account but the three test accounts, and restores their passwords and roles. */
export async function restoreAccounts( dir: string ) {
	const db = openAccountDb( dir );
	try {
		const keep = Object.values( testAccounts ).map( ( account ) => account.username );
		db.prepare( `DELETE FROM users WHERE username NOT IN ( ${ keep.map( () => "?" ).join( ", " ) } )` ).run(
			...keep
		);
	} finally {
		db.close();
	}
	for ( const role of Object.keys( testAccounts ) as TestRole[] ) {
		await addAccount( dir, role );
	}
}
