import assert from "node:assert/strict";
import { after, before, test, type TestContext } from "node:test";
import { tokenHash } from "@/server/accounts/sessions";
import { fileWorkspace, type Workspace } from "@/server/workspace";
import { workspaceDatabase } from "@/server/workspaceDatabase";
import { sessionOf, tempDataDir } from "../../support/serverSession";
import { testPostgres } from "../../support/testPostgres";

const shop     = { id: "shop", origin: "https://shop.example.com" };
const till     = { id: "till", origin: "https://till.example.com" };
const token    = "synthetic-read-token";
const password = "password1234";

type Rows  = Record<string, unknown>[];
/** A workspace, and its database for looking at what is stored. */
type Setup = {
	workspace: Workspace;
	query: ( sql: string ) => Promise<Rows>;
	/** SQL for the value that ties a token to `session`. */
	owner: ( session: string ) => string;
	ownerColumn: string;
};

const postgres = testPostgres();
before( () => postgres.workspace.sessionUser( "nobody" ) );
after( () => postgres.engine.close() );

async function sqliteSetup( context: TestContext ): Promise<Setup> {
	const dir = await tempDataDir( context );
	return {
		workspace: fileWorkspace( dir ),
		query: async ( sql ) => workspaceDatabase( dir ).prepare( sql ).all() as Rows,
		owner: ( session ) => `'${ tokenHash( session ) }'`,
		ownerColumn: "session_hash",
	};
}

async function postgresSetup(): Promise<Setup> {
	await postgres.engine.query( "DELETE FROM users" );
	return {
		workspace: postgres.workspace,
		query: async ( sql ) => ( await postgres.engine.query( sql ) ).rows as Rows,
		owner: ( session ) => `( SELECT id FROM sessions WHERE token_hash = '${ tokenHash( session ) }' )`,
		ownerColumn: "session_id",
	};
}

for ( const [ name, setup ] of [
	[ "SQLite", sqliteSetup ],
	[ "PostgreSQL", postgresSetup ],
] as const ) {
	async function signedIn( context: TestContext ) {
		const parts            = await setup( context );
		const { workspace }    = parts;
		const created          = await workspace.accounts.create( "editor1", password, "editor" );
		assert.ok( created.ok );
		const signIn           = async () => sessionOf( await workspace.login( "editor1", password, "direct" ) ).token;
		const count            = async () =>
			Number( ( await parts.query( "SELECT count(*) AS total FROM source_tokens" ) )[ 0 ].total );
		const { sourceTokens } = workspace;
		const read             = async ( session: string, source = shop ) => {
			const found = await sourceTokens.find( session, source );
			return found && found !== "refused" ? found.token : found;
		};
		const createdAt        = created.account.createdAt;
		return { ...parts, sourceTokens, signIn, count, read, createdAt, session: await signIn() };
	}

	test( `${ name }: a token opens only for its own sign-in, source and address`, async ( context ) => {
		const { sourceTokens, session, signIn, read } = await signedIn( context );
		assert.equal( await sourceTokens.remember( session, shop, token ), true );
		assert.equal( await read( session ), token );

		assert.equal( await read( await signIn() ), null );
		assert.equal( await read( session, till ), null );
		const moved = { ...shop, origin: "https://other.example.com" };
		assert.equal( await read( session, moved ), null );
		assert.deepEqual( await sourceTokens.status( session, [ moved, till ] ), { sources: [], refused: [] } );
		// Changing the address back makes it usable again.
		assert.equal( await read( session ), token );
		assert.deepEqual( await sourceTokens.status( session, [ till, shop ] ), {
			sources: [ "shop" ],
			refused: [],
		} );
	} );

	test( `${ name }: the database does not reveal a token, and a moved row does not open`, async ( context ) => {
		const { sourceTokens, session, signIn, read, query, owner, ownerColumn } = await signedIn( context );
		await sourceTokens.remember( session, shop, token );
		const [ row ]                                                            = await query( "SELECT * FROM source_tokens" );
		const sealed                                                             = Buffer.from( row.sealed_token as Uint8Array );
		assert.equal( sealed.includes( token ), false );
		assert.equal( JSON.stringify( row ).includes( session ), false );

		const other = await signIn();
		await query( `UPDATE source_tokens SET ${ ownerColumn } = ${ owner( other ) }` );
		assert.equal( await read( other ), null );
		await query( `UPDATE source_tokens SET ${ ownerColumn } = ${ owner( session ) }, source_id = 'till'` );
		assert.equal( await read( session, { ...till, origin: shop.origin } ), null );
		await query( "UPDATE source_tokens SET source_id = 'shop'" );
		assert.equal( await read( session ), token );
	} );

	test( `${ name }: the same token is sealed differently each time, and a damaged one does not open`, async ( context ) => {
		const { sourceTokens, session, read, query } = await signedIn( context );
		const sealed                                 = async () => {
			await sourceTokens.remember( session, shop, token );
			const [ row ] = await query( "SELECT sealed_token FROM source_tokens" );
			return Buffer.from( row.sealed_token as Uint8Array );
		};
		const first                                  = await sealed();
		assert.notDeepEqual( first, await sealed() );
		first[ first.length - 1 ]                   ^= 1;
		for ( const damaged of [ first, Buffer.alloc( 0 ), Buffer.alloc( 20 ) ] ) {
			const hex = damaged.toString( "hex" );
			await query(
				`UPDATE source_tokens SET sealed_token = ${ name === "SQLite" ? `x'${ hex }'` : `'\\x${ hex }'` }`
			);
			assert.equal( await read( session ), null );
		}
	} );

	test( `${ name }: a refused token is erased, but not one saved in the meantime`, async ( context ) => {
		const { sourceTokens, session, read, query } = await signedIn( context );
		await sourceTokens.remember( session, shop, "old-token" );
		const old                                    = await sourceTokens.find( session, shop );
		assert.ok( old && old !== "refused" );
		await sourceTokens.remember( session, shop, token );
		await sourceTokens.refuse( session, shop.id, old.sealed );
		const current                                = await sourceTokens.find( session, shop );
		assert.ok( current && current !== "refused" );
		assert.equal( current.token, token );

		await sourceTokens.refuse( session, shop.id, current.sealed );
		assert.equal( await read( session ), "refused" );
		assert.deepEqual( await sourceTokens.status( session, [ shop ] ), { sources: [], refused: [ "shop" ] } );
		assert.equal( ( await query( "SELECT sealed_token FROM source_tokens" ) )[ 0 ].sealed_token, null );
		await sourceTokens.remember( session, shop, token );
		assert.equal( await read( session ), token );
	} );

	test( `${ name }: forgetting removes one source's token for one sign-in`, async ( context ) => {
		const { sourceTokens, session, signIn, read, count } = await signedIn( context );
		const other                                          = await signIn();
		await sourceTokens.remember( session, shop, token );
		await sourceTokens.remember( session, till, token );
		await sourceTokens.remember( other, shop, token );
		await sourceTokens.forget( session, shop.id );
		await sourceTokens.forget( session, shop.id );
		assert.equal( await read( session ), null );
		assert.equal( await read( session, till ), token );
		assert.equal( await read( other ), token );
		assert.equal( await count(), 2 );
	} );

	test( `${ name }: sign-out, expiry, a password reset and removing the account take the tokens along`, async ( context ) => {
		const { workspace, sourceTokens, signIn, count, query, createdAt } = await signedIn( context );
		const { accounts }                                                 = workspace;
		const ends: ( ( session: string ) => Promise<unknown> )[]          = [
			( session ) => workspace.logout( session ),
			async ( session ) => {
				await query( "UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z'" );
				assert.equal( await workspace.sessionUser( session ), null );
				// Any sign-in clears out the expired ones.
				await signIn();
			},
			() => accounts.resetPassword( "editor1", password, createdAt ),
			() => accounts.remove( "editor1", createdAt ),
		];
		for ( const end of ends ) {
			const session = await signIn();
			await sourceTokens.remember( session, shop, token );
			assert.equal( await count(), 1 );
			await end( session );
			assert.equal( await count(), 0 );
			assert.equal( await sourceTokens.remember( session, shop, token ), false );
			assert.equal( await count(), 0 );
		}
	} );
}
