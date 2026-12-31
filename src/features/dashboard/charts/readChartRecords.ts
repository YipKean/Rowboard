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

export type ChartRead = {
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
	cap: number,
	bound?: ReadBound
): Promise<ChartRead> {
	const records: DatasetRecord[] = [];
	let cursor: string | null      = null;
	let partial                    = false;
	const seenCursors              = new Set<string>();
	const seenIds                  = new Set<string>();
	const check                    = orderedWindow( dataset, bound );
	const limit                    = dataset.capabilities.newestFirstBy ? 100 : DATASET_FETCH_LIMIT;
	function finish( stop: ReadExtent["stop"] ): ChartRead {
		return {
			records,
			partial: partial || stop === "cap" || stop === "stalled",
			extent: { cursor, sourcePartial: partial, stop },
		};
	}
	for ( ;; ) {
		signal.throwIfAborted();
		let page: unknown;
		try {
			page = await session.read(
				{ limit: Math.min( limit, cap - records.length ), cursor, filters: [] },
				signal
			);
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
		const batch = page.records.slice( 0, cap - records.length );
		// A suspect continuation cannot contribute totals or prove a period boundary.
		if ( page.nextCursor !== null && ( !batch.length || seenCursors.has( page.nextCursor ) ) ) {
			return finish( "stalled" );
		}
		for ( const record of batch ) {
			const id = String( record[ dataset.recordId ] );
			if ( seenIds.has( id ) ) {
				return finish( "stalled" );
			}
			seenIds.add( id );
		}
		records.push( ...batch );
		cursor      = page.nextCursor;
		const order = check( batch );
		partial   ||= !!page.partial || order === "invalid";
		if ( cursor === null && batch.length === page.records.length ) {
			return finish( "end" );
		}
		if ( !partial && order === "boundary" ) {
			return finish( "boundary" );
		}
		if ( records.length >= cap ) {
			return finish( "cap" );
		}
		if ( cursor !== null ) {
			seenCursors.add( cursor );
		}
	}
}
