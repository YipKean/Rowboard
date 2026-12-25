import {
	applySavedPage,
	isSavedDataset,
	retentionHours,
	unexpiredRecords,
	type SavedDataset,
	type SavedPage,
} from "./liveRecordCache";
import { checkedDatabase, deleteDatabase } from "@/lib/session/scopedStorage";
import { accountScopedName, scopedName } from "@/lib/session/workspaceScope";

// Records are kept per account scope; the retention hours are a setting of this device.
const DATABASE      = "general-data-dashboard.live-records.v1";
const STORE         = "datasets";
const RETENTION_KEY = "general-data-dashboard.live-record-hours.v1";

function _open() {
	return new Promise<IDBDatabase>( ( resolve, reject ) => {
		const request           = indexedDB.open( scopedName( DATABASE ), 1 );
		request.onupgradeneeded = () => request.result.createObjectStore( STORE, { keyPath: "datasetId" } );
		request.onsuccess       = () => resolve( request.result );
		request.onerror         = () => reject( request.error );
		request.onblocked       = () => reject( new Error( "Saved live records are blocked by another tab." ) );
	} );
}

// Runs `change` over every saved dataset in one transaction, so two tables saving at once cannot drop each other's records.
async function _update( change: ( entries: SavedDataset[], store: IDBObjectStore ) => void ) {
	const database = checkedDatabase( await _open() );
	try {
		await new Promise<void>( ( resolve, reject ) => {
			const tx          = database.transaction( STORE, "readwrite" );
			const store       = tx.objectStore( STORE );
			const request     = store.getAll();
			request.onsuccess = () => change( request.result.filter( isSavedDataset ), store );
			tx.oncomplete     = () => resolve();
			tx.onabort        = () => reject( tx.error );
			tx.onerror        = () => reject( tx.error );
		} );
	} finally {
		database.close();
	}
}

// The hours stored on this device, or null when none are stored or storage cannot be read.
export function savedRetentionHours(): number | null {
	try {
		const text = window.localStorage.getItem( RETENTION_KEY );
		return text === null ? null : retentionHours( Number( text ) );
	} catch {
		return null;
	}
}

export function storeRetentionHours( hours: number ) {
	try {
		window.localStorage.setItem( RETENTION_KEY, String( retentionHours( hours ) ) );
	} catch {
		// Private browsing can refuse storage; the setting then lasts for this page only.
	}
}

export async function saveLivePage( page: SavedPage ) {
	const now = Date.now();
	await _update( ( entries, store ) => {
		const next = applySavedPage(
			entries.find( ( entry ) => entry.datasetId === page.datasetId ),
			page,
			now
		);
		if ( next ) {
			store.put( next );
		}
	} );
}

// Deletes what has expired and returns what is left.
export async function readSavedDatasets( hours: number ): Promise<SavedDataset[]> {
	const now                  = Date.now();
	const kept: SavedDataset[] = [];
	await _update( ( entries, store ) => {
		for ( const entry of entries ) {
			const records = unexpiredRecords( entry.records, hours, now );
			if ( records.length === 0 ) {
				store.delete( entry.datasetId );
				continue;
			}
			if ( records.length < entry.records.length ) {
				store.put( { ...entry, records } );
			}
			kept.push( { ...entry, records } );
		}
	} );
	return kept;
}

export async function forgetSource( sourceId: string ) {
	await _update( ( entries, store ) => {
		for ( const entry of entries ) {
			if ( entry.sourceId === sourceId ) {
				store.delete( entry.datasetId );
			}
		}
	} );
}

export function forgetAccountRecords( scope: string ) {
	return deleteDatabase( accountScopedName( DATABASE, scope ) );
}
