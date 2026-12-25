import "server-only";
import { createHash } from "node:crypto";

/** Where the workspace's documents are kept: files in fileStore.ts, or PostgreSQL in documentPg.ts. */
export type DocumentStorage = {
	/** The stored text, or "" when there is none. */
	read( name: string ): Promise<string>;
	/** Stores `text` in one step while the stored text still has `baseRevision`. False when it does not. */
	replace( name: string, baseRevision: string, text: string ): Promise<boolean>;
};

export type DocumentState = { revision: string; value: unknown };
export type DocumentWrite =
	| { ok: true; revision: string }
	| { ok: false; reason: "invalid" | "outdated" }
	| ( { ok: false; reason: "conflict" } & DocumentState );
export type DocumentStore = ReturnType<typeof createDocumentStore>;

export function revisionOf( text: string ) {
	return text ? createHash( "sha256" ).update( text ).digest( "hex" ).slice( 0, 16 ) : "";
}

function _state( text: string ): DocumentState {
	return { revision: revisionOf( text ), value: text ? JSON.parse( text ) : null };
}

/**
 * One JSON document, written whole against the revision the writer started from.
 * `replaceable` says whether a writer that reads `format` may replace the value stored now.
 */
export function createDocumentStore(
	name: string,
	serialize: ( raw: unknown ) => string,
	replaceable: ( current: unknown, format: number ) => boolean = () => true
) {
	async function read( storage: DocumentStorage ) {
		return _state( await storage.read( name ) );
	}

	// A writer that names no format counts as the oldest one.
	async function write(
		storage: DocumentStorage,
		baseRevision: string,
		raw: unknown,
		format = 1
	): Promise<DocumentWrite> {
		const text    = serialize( raw );
		if ( !text ) {
			return { ok: false, reason: "invalid" };
		}
		const current = await storage.read( name );
		if ( revisionOf( current ) !== baseRevision ) {
			return { ok: false, reason: "conflict", ..._state( current ) };
		}
		if ( current && !replaceable( JSON.parse( current ), format ) ) {
			return { ok: false, reason: "outdated" };
		}
		return ( await storage.replace( name, baseRevision, text ) )
			? { ok: true, revision: revisionOf( text ) }
			: { ok: false, reason: "conflict", ...( await read( storage ) ) };
	}

	return { read, write };
}
