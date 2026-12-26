import { isImportedSnapshot } from "@/lib/datasets/importedSnapshot";
import { checkedDatabase } from "@/lib/session/scopedStorage";
import { assertScopeCurrent, pageWorkspaceScope } from "@/lib/session/workspaceScope";
import { ImportDataError, type ImportSnapshot } from "./model";

/**
 * A snapshot kept in this browser. `workspaceRevision` marks a copy of the workspace dataset at that
 * revision. An empty string reserves a create in progress or awaiting acknowledgement. Without a
 * revision the snapshot exists only here. `device` marks one that belongs to the browser instead of the
 * signed-in account: everyone who uses the browser sees it, and it never uploads.
 */
export type StoredSnapshot = {
	snapshot: ImportSnapshot;
	workspaceRevision?: string;
	device?: boolean;
	uploadApproved?: true;
};

// One store for the browser. The key says whose an entry is:
//   id                      an import made without an account, or before imports belonged to accounts
//   [ scope, id ]           an account's copy of a workspace dataset; signing out removes it
//   [ "local:" + scope, id ] an account's import kept only here; signing out hides it until the next sign-in
// Versions that know only the first two neither show the third nor delete it at sign-out, because its
// `scope` is not an account's.
type Entry = {
	datasetId: string | [string, string];
	snapshot: ImportSnapshot;
	workspaceRevision?: string;
	uploadApproved?: true;
	scope?: string;
};

const databaseName = "general-data-dashboard.import-snapshots";
const storeName    = "snapshots";
const LOCAL_PREFIX = "local:";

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

// Entries of an account stay set aside while the account is unknown, even when offline.
function _accountScope() {
	const scope = pageWorkspaceScope();
	return scope.kind === "account" ? scope.scope : null;
}

function _isDevice( entry: Entry ) {
	return entry.workspaceRevision === undefined && entry.scope === undefined;
}

function _visible( entry: Entry ) {
	if ( _isDevice( entry ) ) {
		return typeof entry.datasetId === "string";
	}
	const account = _accountScope();
	return (
		account !== null &&
		entry.scope === ( entry.workspaceRevision === undefined ? LOCAL_PREFIX + account : account )
	);
}

/** Where this page looks for a dataset: a workspace copy wins over the account's import, then the browser's. */
function _keys( datasetId: string ): Entry["datasetId"][] {
	const account = _accountScope();
	return account === null
		? [ datasetId ]
		: [ [ account, datasetId ], [ LOCAL_PREFIX + account, datasetId ], datasetId ];
}

function _localEntry( snapshot: ImportSnapshot, account: string | null, uploadApproved: boolean ): Entry {
	const datasetId = snapshot.dataset.id;
	if ( account === null ) {
		return { datasetId, snapshot };
	}
	const scope     = LOCAL_PREFIX + account;
	return {
		datasetId: [ scope, datasetId ],
		snapshot,
		scope,
		...( uploadApproved && { uploadApproved: true } ),
	};
}

function _workspaceEntry( snapshot: ImportSnapshot, revision: string, uploadApproved: boolean ): Entry {
	const scope = _accountScope();
	if ( scope === null ) {
		throw new ImportDataError( "snapshotChanged" );
	}
	return {
		datasetId: [ scope, snapshot.dataset.id ],
		snapshot,
		workspaceRevision: revision,
		scope,
		...( revision === "" && uploadApproved && { uploadApproved: true } ),
	};
}

function _stored( entry: Entry ): StoredSnapshot {
	const { snapshot, workspaceRevision } = entry;
	if ( _isDevice( entry ) ) {
		return { snapshot, device: true };
	}
	return {
		snapshot,
		...( workspaceRevision !== undefined && { workspaceRevision } ),
		...( entry.uploadApproved === true && { uploadApproved: true } ),
	};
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
			const keys             = _keys( datasetId );
			let refusal: unknown   = null;
			const applyChange      = ( value: unknown ) => {
				const current = _validEntry( value ) && _visible( value ) ? value : undefined;
				try {
					assertScopeCurrent();
					const next = change( current );
					if ( next ) {
						// The account's entry moves when its key changes, for example once its upload is
						// reserved. A download with the same id as a device import leaves that one alone.
						if (
							current &&
							!_isDevice( current ) &&
							indexedDB.cmp( current.datasetId, next.datasetId ) !== 0
						) {
							store.delete( current.datasetId );
						}
						store.put( next );
					}
				} catch ( error ) {
					refusal = error;
					transaction.abort();
				}
			};
			const read             = ( index: number ) => {
				const request     = store.get( keys[ index ] );
				request.onsuccess = () => {
					if ( request.result === undefined && index + 1 < keys.length ) {
						read( index + 1 );
					} else {
						applyChange( request.result );
					}
				};
				request.onerror   = () => transaction.abort();
			};
			read( 0 );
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
		assertScopeCurrent();
		const visible = entries.flatMap( ( entry ) => {
			if ( !_validEntry( entry ) ) {
				throw new ImportDataError( "readFailed" );
			}
			return _visible( entry ) ? [ _stored( entry ) ] : [];
		} );
		const byId    = new Map<string, StoredSnapshot>();
		for ( const item of visible ) {
			// The same order as _keys.
			const current = byId.get( item.snapshot.dataset.id );
			if ( !current || current.device || item.workspaceRevision !== undefined ) {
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

/** Keep a new import in this browser: for the signed-in account, or for the browser when there is none. */
export async function addImportedSnapshot(
	snapshot: ImportSnapshot,
	uploadApproved: boolean
): Promise<StoredSnapshot> {
	if ( !isImportedSnapshot( snapshot ) ) {
		throw new ImportDataError( "invalidRows" );
	}
	const entry    = _localEntry( snapshot, _accountScope(), uploadApproved );
	const database = await openStore();
	try {
		await new Promise<void>( ( resolve, reject ) => {
			const transaction      = database.transaction( storeName, "readwrite" );
			transaction.objectStore( storeName ).add( entry );
			transaction.oncomplete = () => resolve();
			transaction.onerror    = () => reject( transaction.error );
			transaction.onabort    = () => reject( transaction.error );
		} );
	} finally {
		database.close();
	}
	return _stored( entry );
}

/** Replace a snapshot kept only in this browser, if it is still `expected`. It stays whose it was. */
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
		return { ...current, snapshot };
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
		if (
			current?.workspaceRevision !== expected?.workspaceRevision ||
			current?.uploadApproved !== expected?.uploadApproved
		) {
			return null;
		}
		if ( current && expected && !sameSnapshot( current.snapshot, expected.snapshot ) ) {
			return null;
		}
		written = true;
		return _workspaceEntry( snapshot, revision, current?.uploadApproved === true );
	} );
	return written;
}

/** A legacy reservation with no workspace copy or recorded approval becomes a local import. */
export async function keepUnapprovedImportHere( snapshot: ImportSnapshot ) {
	await _update( snapshot.dataset.id, ( current ) => {
		if (
			current?.workspaceRevision !== "" ||
			current.uploadApproved ||
			!sameSnapshot( current.snapshot, snapshot )
		) {
			return null;
		}
		return _localEntry( current.snapshot, _accountScope(), false );
	} );
}

/**
 * Drops the workspace copies cached for `scope`. A create still reserved for it goes back to being the
 * account's import kept only here, because its upload may never have arrived.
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
						store.put( _localEntry( entry.snapshot, scope, entry.uploadApproved === true ) );
					}
					store.delete( entry.datasetId );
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
