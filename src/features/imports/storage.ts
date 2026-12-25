import { isImportedSnapshot } from "@/lib/datasets/importedSnapshot";
import { checkedDatabase } from "@/lib/session/scopedStorage";
import { assertScopeCurrent, pageWorkspaceScope } from "@/lib/session/workspaceScope";
import { ImportDataError, type ImportSnapshot } from "./model";

/**
 * A snapshot kept in this browser. `workspaceRevision` marks a copy of the workspace dataset at that
 * revision. An empty string reserves a create in progress or awaiting acknowledgement. Without a
 * revision the snapshot exists only here (and uploads when the owner signs in).
 */
export type StoredSnapshot = { snapshot: ImportSnapshot; workspaceRevision?: string };

// One store for the device. Imports kept only here belong to the device and survive sign-out. A
// workspace copy carries the account scope it was cached for, and other accounts never see it.
type Entry = {
	datasetId: string | [string, string];
	snapshot: ImportSnapshot;
	workspaceRevision?: string;
	scope?: string;
};

const databaseName = "general-data-dashboard.import-snapshots";
const storeName    = "snapshots";

function openStore() {
	return _openStore().then( checkedDatabase );
}

function _openStore() {
	return new Promise<IDBDatabase>( ( resolve, reject ) => {
		const request           = indexedDB.open( databaseName, 1 );
		request.onupgradeneeded = () => {
			if ( !request.result.objectStoreNames.contains( storeName ) ) {
				request.result.createObjectStore( storeName, { keyPath: "datasetId" } );
			}
		};
		request.onsuccess       = () => resolve( request.result );
		request.onerror         = () => reject( request.error );
		request.onblocked       = () => reject( new Error( "Snapshot store blocked" ) );
	} );
}

function _validEntry( value: unknown ): value is Entry {
	if ( !value || typeof value !== "object" ) {
		return false;
	}
	const entry     = value as Entry;
	const datasetId = Array.isArray( entry.datasetId ) ? entry.datasetId[ 1 ] : entry.datasetId;
	return (
		isImportedSnapshot( entry.snapshot ) &&
		datasetId === entry.snapshot.dataset.id &&
		( !Array.isArray( entry.datasetId ) ||
			( entry.datasetId.length === 2 && entry.datasetId[ 0 ] === entry.scope ) ) &&
		( entry.workspaceRevision === undefined || typeof entry.workspaceRevision === "string" ) &&
		( entry.scope === undefined || typeof entry.scope === "string" )
	);
}

// A workspace revision without a known account stays set aside, even when offline.
function _copyScope() {
	const scope = pageWorkspaceScope();
	if ( scope.kind === "account" ) {
		return scope.scope;
	}
	return null;
}

function _visible( entry: Entry ) {
	if ( entry.workspaceRevision === undefined ) {
		return entry.scope === undefined && typeof entry.datasetId === "string";
	}
	return typeof _copyScope() === "string" && entry.scope === _copyScope();
}

function _workspaceEntry( snapshot: ImportSnapshot, revision: string ): Entry {
	const scope = _copyScope();
	if ( typeof scope !== "string" ) {
		throw new ImportDataError( "snapshotChanged" );
	}
	return { datasetId: [ scope, snapshot.dataset.id ], snapshot, workspaceRevision: revision, scope };
}

function _stored( entry: Entry ): StoredSnapshot {
	return entry.workspaceRevision === undefined
		? { snapshot: entry.snapshot }
		: { snapshot: entry.snapshot, workspaceRevision: entry.workspaceRevision };
}

export function sameSnapshot( left: ImportSnapshot, right: ImportSnapshot ) {
	return JSON.stringify( left ) === JSON.stringify( right );
}

/**
 * Run `change` on the dataset's current entry inside one read/write transaction. It returns the entry to
 * write, or null to leave the store as it is. Rejects with `snapshotChanged` when `change` throws it.
 */
async function _update( datasetId: string, change: ( current: Entry | undefined ) => Entry | null ) {
	const database = await openStore();
	try {
		await new Promise<void>( ( resolve, reject ) => {
			const transaction      = database.transaction( storeName, "readwrite" );
			const store            = transaction.objectStore( storeName );
			const scope            = _copyScope();
			const key              = scope ? [ scope, datasetId ] : datasetId;
			const request          = store.get( key );
			let refusal: unknown   = null;
			const applyChange      = ( value: unknown ) => {
				const current = _validEntry( value ) && _visible( value ) ? value : undefined;
				try {
					assertScopeCurrent();
					const next = change( current );
					if ( next ) {
						// Move a legacy account copy or reserve a local create atomically. A download
						// with the same id as a device import must leave the device record alone.
						if (
							current?.datasetId === datasetId &&
							Array.isArray( next.datasetId ) &&
							( current.workspaceRevision !== undefined || next.workspaceRevision === "" )
						) {
							store.delete( datasetId );
						}
						store.put( next );
					}
				} catch ( error ) {
					refusal = error;
					transaction.abort();
				}
			};
			request.onsuccess      = () => {
				if ( request.result !== undefined || !scope ) {
					applyChange( request.result );
					return;
				}
				const legacy     = store.get( datasetId );
				legacy.onsuccess = () => applyChange( legacy.result );
				legacy.onerror   = () => transaction.abort();
			};
			request.onerror        = () => transaction.abort();
			transaction.oncomplete = () => resolve();
			transaction.onerror    = () => reject( refusal ?? transaction.error );
			transaction.onabort    = () =>
				reject( refusal ?? transaction.error ?? new Error( "Snapshot update aborted" ) );
		} );
	} finally {
		database.close();
	}
}

export async function readImportedSnapshots(): Promise<StoredSnapshot[]> {
	const database = await openStore();
	try {
		const entries = await new Promise<unknown[]>( ( resolve, reject ) => {
			const transaction = database.transaction( storeName, "readonly" );
			const request     = transaction.objectStore( storeName ).getAll();
			request.onsuccess = () => resolve( request.result as unknown[] );
			request.onerror   = () => reject( request.error );
		} );
		const visible = entries.flatMap( ( entry ) => {
			if ( !_validEntry( entry ) ) {
				throw new ImportDataError( "readFailed" );
			}
			return _visible( entry ) ? [ _stored( entry ) ] : [];
		} );
		const byId    = new Map<string, StoredSnapshot>();
		for ( const item of visible ) {
			const current = byId.get( item.snapshot.dataset.id );
			if ( !current || item.workspaceRevision !== undefined ) {
				byId.set( item.snapshot.dataset.id, item );
			}
		}
		return [ ...byId.values() ];
	} finally {
		database.close();
	}
}

export async function readImportedSnapshot( datasetId: string ): Promise<StoredSnapshot | null> {
	let found: Entry | undefined;
	await _update( datasetId, ( current ) => {
		found = current;
		return null;
	} );
	return found ? _stored( found ) : null;
}

export async function addImportedSnapshot( snapshot: ImportSnapshot ) {
	if ( !isImportedSnapshot( snapshot ) ) {
		throw new ImportDataError( "invalidRows" );
	}
	const database = await openStore();
	try {
		await new Promise<void>( ( resolve, reject ) => {
			const transaction      = database.transaction( storeName, "readwrite" );
			transaction.objectStore( storeName ).add( { datasetId: snapshot.dataset.id, snapshot } );
			transaction.oncomplete = () => resolve();
			transaction.onerror    = () => reject( transaction.error );
			transaction.onabort    = () => reject( transaction.error );
		} );
	} finally {
		database.close();
	}
}

/** Replace a snapshot kept only in this browser, if it is still `expected`. */
export async function replaceImportedSnapshot( expected: ImportSnapshot, snapshot: ImportSnapshot ) {
	if (
		!isImportedSnapshot( expected ) ||
		!isImportedSnapshot( snapshot ) ||
		expected.dataset.id !== snapshot.dataset.id
	) {
		throw new ImportDataError( "invalidRows" );
	}
	await _update( snapshot.dataset.id, ( current ) => {
		if (
			!current ||
			current.workspaceRevision !== undefined ||
			!sameSnapshot( current.snapshot, expected )
		) {
			throw new ImportDataError( "snapshotChanged" );
		}
		return { datasetId: snapshot.dataset.id, snapshot };
	} );
}

/** A late response must never roll back another tab's write. */
export async function storeWorkspaceSnapshot(
	snapshot: ImportSnapshot,
	revision: string,
	expected: StoredSnapshot | undefined
) {
	if ( !isImportedSnapshot( snapshot ) ) {
		throw new ImportDataError( "invalidRows" );
	}
	let written = false;
	await _update( snapshot.dataset.id, ( current ) => {
		if ( ( current === undefined ) !== ( expected === undefined ) ) {
			return null;
		}
		if ( current?.workspaceRevision !== expected?.workspaceRevision ) {
			return null;
		}
		if ( current && expected && !sameSnapshot( current.snapshot, expected.snapshot ) ) {
			return null;
		}
		written = true;
		return _workspaceEntry( snapshot, revision );
	} );
	return written;
}

/**
 * Drops the workspace copies cached for `scope`. A create still reserved for it goes back to being an
 * import kept only on this device, because its upload may never have arrived.
 */
export async function forgetWorkspaceCopies( scope: string ) {
	const database = await _openStore();
	try {
		await new Promise<void>( ( resolve, reject ) => {
			const transaction      = database.transaction( storeName, "readwrite" );
			const store            = transaction.objectStore( storeName );
			const request          = store.getAll();
			request.onsuccess      = () => {
				for ( const entry of request.result as unknown[] ) {
					if ( !_validEntry( entry ) || entry.scope !== scope ) {
						continue;
					}
					if ( entry.workspaceRevision === "" ) {
						store.delete( entry.datasetId );
						const local     = store.get( entry.snapshot.dataset.id );
						local.onsuccess = () => {
							if ( local.result === undefined ) {
								store.put( { datasetId: entry.snapshot.dataset.id, snapshot: entry.snapshot } );
							}
						};
					} else {
						store.delete( entry.datasetId );
					}
				}
			};
			transaction.oncomplete = () => resolve();
			transaction.onerror    = () => reject( transaction.error );
			transaction.onabort    = () => reject( transaction.error ?? new Error( "Snapshot cleanup aborted" ) );
		} );
	} finally {
		database.close();
	}
}
