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
	cap: number
): Promise<ChartRead> {
	const records: DatasetRecord[] = [];
	let cursor: string | null      = null;
	let partial                    = false;
	for ( ;; ) {
		const page: unknown = await session.read( { limit: DATASET_FETCH_LIMIT, cursor, filters: [] }, signal );
		signal.throwIfAborted();
		if ( !isDatasetPage( page, dataset ) ) {
			throw new DatasetReadError( "invalid-response", "The dataset returned an invalid page." );
		}
		records.push( ...page.records );
		partial             = partial || page.partial === true;
		cursor              = page.nextCursor;
		// An empty page that still offers a cursor would loop forever.
		if ( page.records.length === 0 && cursor !== null ) {
			return { records, partial: true, extent: { cursor, sourcePartial: partial, stop: "stalled" } };
		}
		if ( records.length >= cap ) {
			// A cursor left over means the source holds more than the cap.
			const capped = cursor !== null || records.length > cap;
			return {
				records: records.slice( 0, cap ),
				partial: partial || capped,
				extent: { cursor, sourcePartial: partial, stop: capped ? "cap" : "end" },
			};
		}
		if ( cursor === null ) {
			return { records, partial, extent: { cursor, sourcePartial: partial, stop: "end" } };
		}
	}
}
