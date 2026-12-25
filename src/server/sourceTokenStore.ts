import "server-only";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { tokenHash } from "./accounts/sessions";
import { workspaceDatabase } from "./workspaceDatabase";

export type TokenSource     = { id: string; origin: string };
/** `sealed` is the stored form, so a refusal only drops the token that was refused. */
export type RememberedToken = { token: string; sealed: Uint8Array };

/** A stored token. `sealed` is null once the source refused it. */
type StoredToken               = { sourceId: string; sealed: Uint8Array | null };
type Now<Result>               = Result | Promise<Result>;
/**
 * Where sealed tokens are kept: SQLite below, or PostgreSQL in sourceTokenPg.ts. `session` is the hash
 * the database knows a session by. Tokens go when their session does.
 */
export type SourceTokenStorage = {
	list( session: string ): Now<StoredToken[]>;
	/** Keeps a token, replacing an earlier one. False when the session has ended. */
	save( session: string, sourceId: string, sealed: Uint8Array ): Now<boolean>;
	/** Erases a token but keeps its row, while it is still the one in `sealed`. */
	refuse( session: string, sourceId: string, sealed: Uint8Array ): Now<void>;
	remove( session: string, sourceId: string ): Now<void>;
};

const CIPHER    = "aes-256-gcm";
const IV_BYTES  = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const KEY_USE   = "dashboard source token";

// The database holds only a hash of the session token, so the key cannot be made from the database
// or a backup of it. It exists while a request carries the cookie.
function _key( session: string ) {
	return Buffer.from( hkdfSync( "sha256", session, "", KEY_USE, KEY_BYTES ) );
}

// Ties the sealed token to its session, source and address: moved to another row, or read after the
// source's address changed, it does not open.
function _context( session: string, source: TokenSource ) {
	return Buffer.from( JSON.stringify( [ tokenHash( session ), source.id, source.origin ] ) );
}

function _seal( session: string, source: TokenSource, token: string ) {
	const iv     = randomBytes( IV_BYTES );
	const cipher = createCipheriv( CIPHER, _key( session ), iv, { authTagLength: TAG_BYTES } );
	cipher.setAAD( _context( session, source ) );
	const text   = Buffer.concat( [ cipher.update( token, "utf8" ), cipher.final() ] );
	return Buffer.concat( [ iv, cipher.getAuthTag(), text ] );
}

function _open( session: string, source: TokenSource, sealed: Uint8Array ) {
	try {
		const iv       = sealed.subarray( 0, IV_BYTES );
		const decipher = createDecipheriv( CIPHER, _key( session ), iv, { authTagLength: TAG_BYTES } );
		decipher.setAAD( _context( session, source ) );
		decipher.setAuthTag( sealed.subarray( IV_BYTES, IV_BYTES + TAG_BYTES ) );
		const text     = decipher.update( sealed.subarray( IV_BYTES + TAG_BYTES ) );
		return Buffer.concat( [ text, decipher.final() ] ).toString( "utf8" );
	} catch {
		return null;
	}
}

function _find( session: string, source: TokenSource, stored: StoredToken[] ) {
	const found      = stored.find( ( { sourceId } ) => sourceId === source.id );
	if ( !found ) {
		return null;
	}
	const { sealed } = found;
	if ( !sealed ) {
		return "refused";
	}
	const token      = _open( session, source, sealed );
	return token === null ? null : { token, sealed };
}

/** The read tokens a sign-in chose to remember. `session` is the token in its cookie. */
export function sourceTokens( storage: SourceTokenStorage ) {
	return {
		/** Keeps `token` for this session, replacing an earlier one. False when the session has ended. */
		remember: async ( session: string, source: TokenSource, token: string ) =>
			storage.save( tokenHash( session ), source.id, _seal( session, source, token ) ),

		/** The token this session keeps for `source`, "refused" once the source turned it down, or null. */
		async find( session: string, source: TokenSource ): Promise<RememberedToken | "refused" | null> {
			return _find( session, source, await storage.list( tokenHash( session ) ) );
		},

		/** Lists the configured sources with a usable or refused token for this sign-in. */
		async status( session: string, configuredSources: TokenSource[] ) {
			const stored            = await storage.list( tokenHash( session ) );
			const sources: string[] = [];
			const refused: string[] = [];
			for ( const source of configuredSources ) {
				const found = _find( session, source, stored );
				if ( found === "refused" ) {
					refused.push( source.id );
				} else if ( found ) {
					sources.push( source.id );
				}
			}
			return { sources, refused };
		},

		/**
		 * Erases a token its source turned down. The row stays, so every other read in progress also
		 * learns that it was refused. A token saved in the meantime is left alone.
		 */
		refuse: async ( session: string, sourceId: string, sealed: Uint8Array ) =>
			storage.refuse( tokenHash( session ), sourceId, sealed ),

		forget: async ( session: string, sourceId: string ) => storage.remove( tokenHash( session ), sourceId ),
	};
}

/** Sealed tokens in the workspace database in the folder `dir`. */
export function sqliteSourceTokens( dir: string ): SourceTokenStorage {
	return {
		list( session ) {
			const rows = workspaceDatabase( dir )
				.prepare( "SELECT source_id, sealed_token FROM source_tokens WHERE session_hash = ?" )
				.all( session ) as { source_id: string; sealed_token: Uint8Array | null }[];
			return rows.map( ( row ) => ( { sourceId: row.source_id, sealed: row.sealed_token } ) );
		},
		save( session, sourceId, sealed ) {
			// Reads the session in the same statement, so a sign-out just before leaves nothing behind.
			const saved = workspaceDatabase( dir )
				.prepare(
					"INSERT INTO source_tokens ( session_hash, source_id, sealed_token ) " +
						"SELECT token_hash, ?, ? FROM sessions WHERE token_hash = ? " +
						"ON CONFLICT ( session_hash, source_id ) DO UPDATE SET sealed_token = excluded.sealed_token"
				)
				.run( sourceId, sealed, session );
			return saved.changes > 0;
		},
		refuse( session, sourceId, sealed ) {
			workspaceDatabase( dir )
				.prepare(
					"UPDATE source_tokens SET sealed_token = NULL " +
						"WHERE session_hash = ? AND source_id = ? AND sealed_token = ?"
				)
				.run( session, sourceId, sealed );
		},
		remove( session, sourceId ) {
			workspaceDatabase( dir )
				.prepare( "DELETE FROM source_tokens WHERE session_hash = ? AND source_id = ?" )
				.run( session, sourceId );
		},
	};
}
