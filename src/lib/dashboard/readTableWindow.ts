import {
	DatasetReadError,
	isDatasetPage,
	MAX_IMPORT_RECORDS,
	type DatasetDefinition,
	type DatasetPage,
	type DatasetRecord,
	type DatasetReadRequest,
	type DatasetSession,
} from "../datasets/contracts";
import { orderedWindow, type ReadBound } from "./orderedRead";

export type TableReadMode = "manual" | "older" | "background" | "fill";

// A continued first page can reuse the older cursor only when the two windows overlap.
export function mergeHead(
	dataset: DatasetDefinition,
	first: DatasetPage,
	previous: DatasetPage
): DatasetPage | null {
	if ( first.nextCursor === null ) {
		return null;
	}
	const id    = ( row: DatasetRecord ) => String( row[ dataset.recordId ] );
	const fresh = new Map( first.records.map( ( row ) => [ id( row ), row ] ) );
	const tail  = previous.records.filter( ( row ) => !fresh.has( id( row ) ) );
	if ( tail.length === previous.records.length ) {
		return null;
	}
	return {
		...first,
		records: [ ...fresh.values(), ...tail ],
		nextCursor: previous.nextCursor,
		partial: !!first.partial || !!previous.partial,
	};
}

// A null result defers the head refresh and keeps the previous cursor window intact.
export async function readTableWindow(
	session: DatasetSession,
	dataset: DatasetDefinition,
	signal: AbortSignal,
	request: DatasetReadRequest,
	mode: TableReadMode,
	previous: DatasetPage,
	bound?: ReadBound
): Promise<DatasetPage | null> {
	async function fetchPage( cursor: string | null, limit = request.limit ) {
		signal.throwIfAborted();
		const page = await session.read( { ...request, limit, cursor }, signal );
		signal.throwIfAborted();
		if ( !isDatasetPage( page, dataset ) || ( bound && page.records.length > limit ) ) {
			throw new DatasetReadError( "invalid-response", "The dataset returned an invalid page." );
		}
		return page;
	}
	const id                             = ( row: DatasetRecord ) => String( row[ dataset.recordId ] );
	const first                          = mode === "fill" ? previous : await fetchPage( request.cursor );
	let { records, nextCursor, partial } = first;
	if ( mode === "older" ) {
		const unique = new Map( previous.records.map( ( row ) => [ id( row ), row ] ) );
		for ( const row of records ) {
			unique.set( id( row ), row );
		}
		return { ...first, records: [ ...unique.values() ], partial: !!partial || !!previous.partial };
	}
	if ( !bound ) {
		return first;
	}
	if ( mode !== "fill" && previous.records.length ) {
		const merged = mergeHead( dataset, first, previous );
		if ( merged ) {
			// Tables keep their cursor and visible rows intact when the head grows beyond the window.
			if ( merged.records.length > Math.max( MAX_IMPORT_RECORDS, previous.records.length ) ) {
				return null;
			}
			( { records, nextCursor, partial } = merged );
		} else if ( previous.records.length > MAX_IMPORT_RECORDS ) {
			// A fresh cursor chain would discard history explicitly loaded beyond the cap.
			return null;
		}
	}
	const check                          = orderedWindow( dataset, bound );
	let order                            = check( records );
	const seen                           = new Set<string>();
	const unique                         = new Map( records.map( ( row ) => [ id( row ), row ] ) );
	while ( nextCursor !== null && order === "open" && !partial && unique.size < MAX_IMPORT_RECORDS ) {
		if ( !records.length || seen.has( nextCursor ) ) {
			throw new DatasetReadError( "invalid-response", "Pagination stopped advancing." );
		}
		seen.add( nextCursor );
		const page   = await fetchPage( nextCursor, Math.min( request.limit, MAX_IMPORT_RECORDS - unique.size ) );
		const before = unique.size;
		for ( const row of page.records ) {
			if ( !unique.has( id( row ) ) ) {
				unique.set( id( row ), row );
			}
		}
		if ( page.nextCursor !== null && ( unique.size === before || seen.has( page.nextCursor ) ) ) {
			throw new DatasetReadError( "invalid-response", "Pagination stopped advancing." );
		}
		order        = check( page.records );
		partial      = page.partial;
		nextCursor   = page.nextCursor;
	}
	return { ...first, records: [ ...unique.values() ], nextCursor, partial: !!partial || order === "invalid" };
}
