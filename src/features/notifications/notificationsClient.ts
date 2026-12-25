export class ReadError extends Error {
	constructor(
		public status: number,
		message: string,
		public readonly invalidResponse = false
	) {
		super( message );
	}
}
export type ResponseValidator<T> = ( value: unknown ) => value is T;
export async function notificationRead<T>(
	path: string,
	token: string,
	signal: AbortSignal,
	validate?: ResponseValidator<T>
): Promise<T> {
	const response = await fetch( path, {
		headers: { Authorization: `Bearer ${ token }` },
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
					: "Cannot load notifications. Check the receiver and retry."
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
