import { DatasetReadError, type DatasetSession } from "@/lib/datasets/contracts";

/** Reports a read that had no token to send: the server stopped remembering it, or the sign-in ended. */
export function watchingSession( session: DatasetSession, onTokenMissing: () => void ): DatasetSession {
	async function watched<T>( read: Promise<T> ) {
		try {
			return await read;
		} catch ( error ) {
			if ( error instanceof DatasetReadError && error.code === "authentication-required" ) {
				onTokenMissing();
			}
			throw error;
		}
	}
	return {
		...session,
		read: ( request, signal ) => watched( session.read( request, signal ) ),
		...( session.readDetail && {
			readDetail: ( recordId: string, signal: AbortSignal ) =>
				watched( session.readDetail!( recordId, signal ) ),
		} ),
	};
}
