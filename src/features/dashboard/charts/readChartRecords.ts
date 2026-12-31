import { orderedWindow, type ReadBound } from "@/lib/dashboard/orderedRead";
import type { ReadExtent } from "@/lib/dashboard/coverage";
import { DATASET_FETCH_LIMIT } from "@/lib/dashboard/contracts";
import {
	DatasetReadError,
	isDatasetPage,
	type DatasetDefinition,
	type DatasetRecord,
	type DatasetSession,
} from "@/lib/datasets/contracts";

import { mergeHead } from "@/lib/dashboard/readTableWindow";
import { readNeedKey, type ReadNeed } from "./chartDemand";

type ReadPrefix = { length: number; extent: ReadExtent };
export function prefixFor( read: ChartRead, need: ReadNeed ): ReadPrefix {
	return read.prefixes[ readNeedKey( need ) ] ?? { length: read.records.length, extent: read.extent };
}

export type ChartRead = {
	prefixes: Record<string, ReadPrefix>;
	extent: ReadExtent;
	records: DatasetRecord[];
	// More records exist than were read, or the source says its page is partial.
	partial: boolean;
};

// Reads pages one after another until the source has no cursor or `cap`
// records are held. Pages are never requested concurrently, so a source with
// a cursor chain is read in order. An aborted signal rejects the read.
export async function readChartRecords(
	session: DatasetSession,
	dataset: DatasetDefinition,
	signal: AbortSignal,
	cap: number | readonly ReadNeed[],
	bound?: ReadBound,
	previous?: ChartRead
): Promise<ChartRead> {
	const needs                                = typeof cap === "number" ? [ { cap, bound } ] : cap;
	const limit                                = Math.max( ...needs.map( ( need ) => need.cap ) );
	const consumers                            = needs.map( ( need ) => ( {
		need,
		key: readNeedKey( need ),
		check: orderedWindow( dataset, need.bound ),
	} ) );
	const prefixes: Record<string, ReadPrefix> = {};
	const records: DatasetRecord[]             = [];
	let cursor: string | null                  = null;
	let partial                                = false;
	let orderInvalid                           = false;
	const seenCursors                          = new Set<string>();
	const seenIds                              = new Set<string>();
	const pageSize                             = dataset.capabilities.newestFirstBy ? 100 : DATASET_FETCH_LIMIT;
	function finish( stop: ReadExtent["stop"] ): ChartRead {
		return {
			records,
			partial: partial || orderInvalid || stop === "cap" || stop === "stalled",
			extent: { cursor, sourcePartial: partial, stop },
			prefixes,
		};
	}
	for ( ;; ) {
		signal.throwIfAborted();
		let page: unknown;
		const remaining = consumers.filter( ( { key } ) => !prefixes[ key ] );
		const size      = Math.min( pageSize, ...remaining.map( ( { need } ) => need.cap - records.length ) );
		try {
			page = await session.read( { limit: size, cursor, filters: [] }, signal );
		} catch ( error ) {
			signal.throwIfAborted();
			if (
				!records.length ||
				( error instanceof DatasetReadError && error.code.startsWith( "authentication" ) )
			) {
				throw error;
			}
			partial = true;
			return finish( "stalled" );
		}
		signal.throwIfAborted();
		if ( !isDatasetPage( page, dataset ) ) {
			throw new DatasetReadError( "invalid-response", "The dataset returned an invalid page." );
		}
		const merged    =
			previous &&
			!records.length &&
			previous.extent.stop !== "stalled" &&
			( previous.extent.cursor !== null || previous.extent.stop === "end" ) &&
			!previous.extent.sourcePartial
				? mergeHead( dataset, page, { records: previous.records, nextCursor: previous.extent.cursor } )
				: null;
		// An exhausted window has no cursor to preserve proof of rows dropped at the cap.
		const current   =
			merged && ( merged.nextCursor !== null || merged.records.length <= limit ) ? merged : page;
		const batch     = current.records.slice( 0, limit - records.length );
		if ( current.nextCursor !== null && ( !batch.length || seenCursors.has( current.nextCursor ) ) ) {
			return finish( "stalled" );
		}
		for ( const record of batch ) {
			const id = String( record[ dataset.recordId ] );
			if ( seenIds.has( id ) ) {
				return finish( "stalled" );
			}
			seenIds.add( id );
		}
		const offset    = records.length;
		records.push( ...batch );
		cursor          = current.nextCursor;
		const exhausted = cursor === null && batch.length === current.records.length;
		const orders    = consumers.map( ( { check, need } ) => {
			const withinCap = Math.max( 0, need.cap - offset );
			const order     = check( batch.slice( 0, withinCap ) );
			// A later page can disprove an earlier boundary, even beyond this consumer's cap.
			const tail      = withinCap < batch.length ? check( batch.slice( withinCap ) ) : order;
			return order === "invalid" || tail === "invalid" ? "invalid" : order;
		} );
		orderInvalid  ||= orders.includes( "invalid" );
		partial       ||= !!current.partial;
		for ( const [ index, { need, key } ] of consumers.entries() ) {
			if ( prefixes[ key ]?.extent.stop === "boundary" && ( orderInvalid || partial ) ) {
				delete prefixes[ key ];
			}
			if ( prefixes[ key ] ) {
				continue;
			}
			const length  = Math.min( records.length, need.cap );
			const invalid = orderInvalid && !!need.bound;
			const crossed = !invalid && !partial && orders[ index ] === "boundary";
			const ended   = exhausted && length === records.length;
			if ( ended && !invalid ) {
				continue;
			}
			if ( crossed || length >= need.cap || ended ) {
				const fallback  = ended ? "end" : "cap";
				const stop      = crossed && !ended ? "boundary" : fallback;
				prefixes[ key ] = { length, extent: { cursor, sourcePartial: invalid || partial, stop } };
			}
		}
		if ( exhausted ) {
			return finish( "end" );
		}
		if ( consumers.every( ( { key } ) => prefixes[ key ] ) ) {
			return finish(
				consumers.every( ( { key } ) => prefixes[ key ].extent.stop === "boundary" ) ? "boundary" : "cap"
			);
		}
		if ( cursor !== null ) {
			seenCursors.add( cursor );
		}
	}
}
