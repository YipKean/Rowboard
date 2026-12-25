import { REMEMBERED_TOKEN, type SourceCredential } from "@/lib/datasets/contracts";
import { scopeHeader } from "@/lib/session/workspaceScope";
export class ReadError extends Error {
	constructor(
		public status: number,
		message: string,
		public readonly invalidResponse = false,
		// The server found no token to read with, which says nothing about the source.
		public readonly noToken = false
	) {
		super( message );
	}
}
export type ResponseValidator<T> = ( value: unknown ) => value is T;
// Only "unauthorized" means that nothing was sent; the source's own refusal has another code.
async function _hadNoToken( response: Response ) {
	const body = response.status === 401 ? await response.json().catch( () => null ) : null;
	return body?.code === "unauthorized";
}
export async function notificationRead<T>(
	path: string,
	credential: SourceCredential,
	signal: AbortSignal,
	validate?: ResponseValidator<T>
): Promise<T> {
	const response = await fetch( path, {
		headers: credential === REMEMBERED_TOKEN ? scopeHeader() : { Authorization: `Bearer ${ credential }` },
		cache: "no-store",
		signal,
	} );
	if ( !response.ok ) {
		throw new ReadError(
			response.status,
			response.status === 401 || response.status === 403
				? "Dashboard token was rejected. Please try again."
				: response.status === 404
					? "Notification no longer available."
					: "Cannot load notifications. Check the receiver and retry.",
			false,
			credential === REMEMBERED_TOKEN && ( await _hadNoToken( response ) )
		);
	}
	let value: unknown;
	try {
		value = await response.json();
	} catch {
		throw new ReadError( 502, "The notification source returned invalid data.", true );
	}
	if ( validate && !validate( value ) ) {
		throw new ReadError( 502, "The notification source returned invalid data.", true );
	}
	return value as T;
}
