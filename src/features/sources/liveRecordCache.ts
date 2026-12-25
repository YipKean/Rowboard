import { MAX_IMPORT_RECORDS, SAVED_RECORD_HOURS, type DatasetRecord } from "@/lib/datasets/contracts";

export type SavedRecord = { record: DatasetRecord; savedAt: number };

// Newest first, in the source's own order, as the records were last read.
// `firstReadAt` is when the read behind the saved first page started.
export type SavedDataset = {
	datasetId: string;
	sourceId: string;
	records: SavedRecord[];
	firstReadAt?: number;
};

export type SavedPage = {
	sourceId: string;
	datasetId: string;
	recordIdField: string;
	records: readonly DatasetRecord[];
	// The record an older page continues after; null for a first page.
	after: string | null;
	// When the read started, so a slow first page cannot overtake a newer one.
	readAt: number;
};

const HOUR_MS = 3_600_000;

/**
 * Places a page the source returned into the saved list. A first page goes in
 * front; an older page goes after the record its cursor continued from. The
 * list keeps the newest records up to the dataset bound.
 */
export function mergeSavedPage(
	saved: readonly SavedRecord[],
	page: readonly DatasetRecord[],
	recordIdField: string,
	after: string | null,
	savedAt: number
): SavedRecord[] {
	const idOf     = ( record: DatasetRecord ) => String( record[ recordIdField ] );
	const incoming = new Set( page.map( idOf ) );
	const kept     = saved.filter( ( entry ) => !incoming.has( idOf( entry.record ) ) );
	const fresh    = page.map( ( record ) => ( { record, savedAt } ) );
	const position = _insertPosition( kept, after, idOf );
	return [ ...kept.slice( 0, position ), ...fresh, ...kept.slice( position ) ].slice( 0, MAX_IMPORT_RECORDS );
}

/**
 * The saved dataset after a page is added, or null when the page is a first
 * page whose read started before the saved first page's: its records are
 * older news and would push newer ones down. A dataset saved for another
 * source starts over.
 */
export function applySavedPage(
	current: SavedDataset | undefined,
	page: SavedPage,
	now: number
): SavedDataset | null {
	const own = current?.sourceId === page.sourceId ? current : undefined;
	if ( _overtaken( own, page ) ) {
		return null;
	}
	return {
		datasetId: page.datasetId,
		sourceId: page.sourceId,
		records: mergeSavedPage( own?.records ?? [], page.records, page.recordIdField, page.after, now ),
		firstReadAt: page.after === null ? page.readAt : own?.firstReadAt,
	};
}

function _overtaken( own: SavedDataset | undefined, page: SavedPage ) {
	if ( page.after !== null || own?.firstReadAt === undefined ) {
		return false;
	}
	return page.readAt < own.firstReadAt;
}

function _insertPosition(
	kept: readonly SavedRecord[],
	after: string | null,
	idOf: ( record: DatasetRecord ) => string
) {
	if ( after === null ) {
		return 0;
	}
	const anchor = kept.findIndex( ( entry ) => idOf( entry.record ) === after );
	return anchor === -1 ? kept.length : anchor + 1;
}

export function unexpiredRecords( saved: readonly SavedRecord[], hours: number, now: number ) {
	const oldest = now - hours * HOUR_MS;
	return saved.filter( ( entry ) => entry.savedAt > oldest );
}

// When the next saved record expires, so an open page can drop it on time.
export function nextExpiry( saved: readonly SavedRecord[], hours: number ): number | null {
	if ( saved.length === 0 ) {
		return null;
	}
	return Math.min( ...saved.map( ( entry ) => entry.savedAt ) ) + hours * HOUR_MS;
}

export function retentionHours( value: unknown ): number {
	if ( typeof value !== "number" || !Number.isInteger( value ) ) {
		return SAVED_RECORD_HOURS.fallback;
	}
	return Math.min( SAVED_RECORD_HOURS.max, Math.max( SAVED_RECORD_HOURS.min, value ) );
}

export function isSavedDataset( value: unknown ): value is SavedDataset {
	if ( !value || typeof value !== "object" ) {
		return false;
	}
	const entry = value as SavedDataset;
	return (
		typeof entry.datasetId === "string" &&
		typeof entry.sourceId === "string" &&
		( entry.firstReadAt === undefined || Number.isFinite( entry.firstReadAt ) ) &&
		Array.isArray( entry.records ) &&
		entry.records.every(
			( saved ) =>
				!!saved &&
				typeof saved === "object" &&
				!!saved.record &&
				typeof saved.record === "object" &&
				Number.isFinite( saved.savedAt )
		)
	);
}
