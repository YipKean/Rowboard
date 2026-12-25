import type { DatasetRecord, DatasetSession } from "@/lib/datasets/contracts";

export type SavePage = (
	page: readonly DatasetRecord[],
	after: string | null,
	readAt: number
) => Promise<void>;

/**
 * Saves the pages a live session reads so they can be shown later without a
 * connection. Only unfiltered, unsorted reads are saved: they follow the
 * source's own order, so pages from different tables fit into one list.
 */
export function savingSession(
	session: DatasetSession,
	recordIdField: string,
	save: SavePage
): DatasetSession {
	// The record each cursor continues after, so an older page lands in the right place.
	const anchors = new Map<string, string>();
	return {
		...session,
		async read( request, signal ) {
			const readAt  = Date.now();
			const page    = await session.read( request, signal );
			signal.throwIfAborted();
			const ordered = request.filters.length === 0 && !request.sort;
			const after   = request.cursor === null ? null : anchors.get( request.cursor );
			if ( !ordered || after === undefined || page.records.length === 0 ) {
				return page;
			}
			const last    = page.records[ page.records.length - 1 ];
			if ( page.nextCursor ) {
				anchors.set( page.nextCursor, String( last[ recordIdField ] ) );
			}
			// Saving is best effort: a full or blocked store must not fail the read.
			void save( page.records, after, readAt ).catch( () => {} );
			return page;
		},
	};
}
