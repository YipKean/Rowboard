import type { DatasetRecord, DatasetSession } from "@/lib/datasets/contracts";
import type { FieldObserver } from "./useSourceFieldDiscovery";

/** Lets every read of a session publish new fields and conforms its records to the published types. */
export function discoveringSession(
	session: DatasetSession,
	datasetId: string,
	observer: FieldObserver
): DatasetSession {
	const conform = ( record: DatasetRecord ) => observer.conform( datasetId, record );
	return {
		...session,
		async read( request, signal ) {
			const page = await session.read( request, signal );
			// A superseded read must not publish fields or change a newer session's view.
			signal.throwIfAborted();
			observer.observe( datasetId, page.records );
			return { ...page, records: page.records.map( conform ) };
		},
		...( session.readDetail && {
			async readDetail( recordId: string, signal: AbortSignal ) {
				const record = await session.readDetail!( recordId, signal );
				signal.throwIfAborted();
				observer.observe( datasetId, [ record ] );
				return conform( record );
			},
		} ),
	};
}
