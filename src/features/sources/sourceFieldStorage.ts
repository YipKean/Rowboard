import type { DiscoveredField } from "@/lib/datasets/fieldDiscovery";
import { adoptDocument } from "./sourceFieldSync";
import { checkedDatabase, deleteDatabase, workspaceStorage } from "@/lib/session/scopedStorage";
import { accountScopedName, scopedName } from "@/lib/session/workspaceScope";
import {
	documentFromMappings,
	parseFieldMappingDocument,
	type FieldMappingDocument,
} from "@/lib/datasets/fieldMappingDocument";

const CACHE_KEY  = "general-data-dashboard.source-fields.v1";
const REQUEST_MS = 8000;

// Thrown when the server wants a sign-in; the fields stay pending until there is one.
export class SourceFieldsSignedOutError extends Error {}

export type ServerSourceFields =
	{ enabled: false } | { enabled: true; document: FieldMappingDocument | null };

function legacyDocument(): FieldMappingDocument | null {
	try {
		const text = workspaceStorage.get( CACHE_KEY );
		return text ? parseFieldMappingDocument( JSON.parse( text ) ) : null;
	} catch {
		return null;
	}
}

// Read, merge and write in one IndexedDB transaction so two tabs cannot replace each other's additions.
export async function cacheSourceFields(
	incoming?: FieldMappingDocument,
	shared = false
): Promise<FieldMappingDocument | null> {
	try {
		const database = checkedDatabase(
			await new Promise<IDBDatabase>( ( resolve, reject ) => {
				const open           = indexedDB.open( scopedName( CACHE_KEY ), 1 );
				open.onupgradeneeded = () => open.result.createObjectStore( "mappings" );
				open.onsuccess       = () => resolve( open.result );
				open.onerror         = () => reject( open.error );
			} )
		);
		try {
			return await new Promise<FieldMappingDocument | null>( ( resolve, reject ) => {
				const tx                                = database.transaction( "mappings", "readwrite" );
				const store                             = tx.objectStore( "mappings" );
				const request                           = store.get( "workspace" );
				let merged: FieldMappingDocument | null = null;
				request.onsuccess                       = () => {
					const cached = parseFieldMappingDocument( request.result ) ?? legacyDocument();
					merged       = cached;
					if ( incoming ) {
						const first  = shared ? incoming : cached;
						const second = shared ? cached : incoming;
						merged       = documentFromMappings( adoptDocument( adoptDocument( new Map(), second ), first ) );
					}
					if ( merged && JSON.stringify( merged ) !== JSON.stringify( request.result ) ) {
						store.put( merged, "workspace" );
					}
				};
				tx.oncomplete                           = () => resolve( merged );
				tx.onabort                              = () => reject( tx.error );
			} );
		} finally {
			database.close();
		}
	} catch {
		return legacyDocument();
	}
}

// Throws when the server cannot be reached or answers with an error. A signed-out browser has no
// server copy, so it reads like server storage that is off: nothing is queued and nothing is retried.
export async function fetchSourceFields(): Promise<ServerSourceFields> {
	const response = await fetch( "/api/source-fields", {
		cache: "no-store",
		signal: AbortSignal.timeout( REQUEST_MS ),
	} );
	if ( response.status === 401 ) {
		return { enabled: false };
	}
	if ( !response.ok ) {
		throw new Error( "Source fields could not be read." );
	}
	const body     = await response.json();
	if ( body?.enabled === false ) {
		return { enabled: false };
	}
	return { enabled: true, document: parseFieldMappingDocument( body?.mappings ) };
}

// Adds fields and returns the server's copy, which includes other browsers' fields.
export async function postSourceFields(
	datasetId: string,
	fields: DiscoveredField[]
): Promise<FieldMappingDocument | null> {
	const response = await fetch( "/api/source-fields", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify( { datasetId, fields } ),
		signal: AbortSignal.timeout( REQUEST_MS ),
	} );
	if ( response.status === 401 ) {
		throw new SourceFieldsSignedOutError();
	}
	if ( !response.ok ) {
		throw new Error( "Source fields could not be saved." );
	}
	return parseFieldMappingDocument( ( await response.json() )?.mappings );
}

export function forgetAccountSourceFields( scope: string ) {
	return deleteDatabase( accountScopedName( CACHE_KEY, scope ) );
}
