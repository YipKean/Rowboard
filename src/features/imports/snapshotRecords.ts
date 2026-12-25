import type { DatasetRecord, FieldType } from "@/lib/datasets/contracts";
import { MAX_IMPORT_SNAPSHOT_BYTES, snapshotByteLength } from "@/lib/datasets/importedSnapshot";

export const MAX_IMPORT_RECORD_BYTES = 128 * 1024;
export const IMPORT_RECORD_FIELD_ID  = "import_record_id";

export function createSnapshotRecordSizer() {
	let totalBytes = 0;
	return {
		add( record: DatasetRecord ) {
			const bytes = snapshotByteLength( record );
			if ( bytes > MAX_IMPORT_RECORD_BYTES ) {
				return "recordTooLarge" as const;
			}
			totalBytes += bytes;
			return null;
		},
		finish() {
			return totalBytes > MAX_IMPORT_SNAPSHOT_BYTES ? ( "snapshotTooLarge" as const ) : null;
		},
	};
}

export function isImportSnapshotWithinLimit( snapshot: unknown ) {
	return snapshotByteLength( snapshot ) <= MAX_IMPORT_SNAPSHOT_BYTES;
}

export function fieldValue( value: unknown, type: FieldType ): unknown {
	if ( value === null || value === undefined ) {
		return value;
	}
	if ( type === "json" ) {
		return value;
	}
	if ( type === "text" ) {
		return typeof value === "string" ? value : String( value );
	}
	if ( type === "number" ) {
		if ( typeof value === "string" && !/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test( value ) ) {
			return undefined;
		}
		const number = typeof value === "number" ? value : Number( value );
		if ( !Number.isFinite( number ) || ( Number.isInteger( number ) && !Number.isSafeInteger( number ) ) ) {
			return undefined;
		}
		return number;
	}
	if ( type === "boolean" ) {
		if ( typeof value === "boolean" ) {
			return value;
		}
		if ( value === 0 || value === "0" || value === "false" ) {
			return false;
		}
		if ( value === 1 || value === "1" || value === "true" ) {
			return true;
		}
		return undefined;
	}
	if ( type === "date" ) {
		if ( typeof value === "string" ) {
			if ( /^\d{4}-\d{2}-\d{2}$/.test( value ) ) {
				const parsed = Date.parse( `${ value }T00:00:00Z` );
				if ( Number.isFinite( parsed ) && new Date( parsed ).toISOString().slice( 0, 10 ) === value ) {
					return value;
				}
			}
			if (
				/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test( value ) &&
				Number.isFinite( Date.parse( value ) )
			) {
				return value;
			}
		}
		return typeof value === "number" && Number.isFinite( value ) ? value : undefined;
	}
	return undefined;
}

export function newUniqueId( prefix: string, used: Set<string> ) {
	let id = "";
	do {
		const cryptoApi = globalThis.crypto;
		const token     =
			cryptoApi?.randomUUID?.() ??
			( cryptoApi
				? Array.from( cryptoApi.getRandomValues( new Uint32Array( 4 ) ), ( part ) => part.toString( 36 ) ).join(
						"-"
					)
				: `${ Date.now().toString( 36 ) }-${ Math.random().toString( 36 ).slice( 2 ) }` );
		id              = `${ prefix }-${ token }`;
	} while ( used.has( id ) );
	used.add( id );
	return id;
}
