import {
	isDatasetDefinition,
	isDatasetRecord,
	MAX_IMPORT_RECORDS,
	type ImportedDatasetSnapshot,
} from "./contracts";

export const IMPORT_SNAPSHOT_VERSION   = 1;
export const MAX_IMPORT_SNAPSHOT_BYTES = 16 * 1024 * 1024;

const encoder = new TextEncoder();

export function snapshotByteLength( value: unknown ) {
	return encoder.encode( JSON.stringify( value ) ?? "null" ).byteLength;
}

/** A stored snapshot the browser and the server both accept: complete, unique record IDs, within the size cap. */
export function isImportedSnapshot( value: unknown ): value is ImportedDatasetSnapshot {
	if (
		!value ||
		typeof value !== "object" ||
		!Object.hasOwn( value, "version" ) ||
		( value as ImportedDatasetSnapshot ).version !== IMPORT_SNAPSHOT_VERSION
	) {
		return false;
	}
	const snapshot = value as ImportedDatasetSnapshot;
	if (
		!isDatasetDefinition( snapshot.dataset ) ||
		snapshot.dataset.capabilities.pagination ||
		snapshot.dataset.capabilities.refresh ||
		!snapshot.dataset.capabilities.details ||
		!Array.isArray( snapshot.records ) ||
		snapshot.records.length === 0 ||
		snapshot.records.length > MAX_IMPORT_RECORDS ||
		!snapshot.records.every( ( record ) => isDatasetRecord( record, snapshot.dataset ) )
	) {
		return false;
	}
	const ids      = snapshot.records.map( ( record ) => String( record[ snapshot.dataset.recordId ] ) );
	return new Set( ids ).size === ids.length && snapshotByteLength( snapshot ) <= MAX_IMPORT_SNAPSHOT_BYTES;
}
