import "server-only";

// The proxy also sets nosniff, but the dataset routes skip the proxy (see proxy.ts).
const noStore = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

export function jsonResponse( body: unknown, status = 200 ) {
	return Response.json( body, { status, headers: noStore } );
}

export async function readBody( request: Request, maxBytes: number ) {
	const reader  = request.body?.getReader();
	if ( !reader ) {
		return "";
	}
	const decoder = new TextDecoder();
	let bytes     = 0;
	let text      = "";
	try {
		for ( ;; ) {
			const { done, value } = await reader.read();
			if ( done ) {
				return text + decoder.decode();
			}
			bytes                += value.byteLength;
			if ( bytes > maxBytes ) {
				void reader.cancel().catch( () => {} );
				return null;
			}
			text                 += decoder.decode( value, { stream: true } );
		}
	} finally {
		reader.releaseLock();
	}
}

/** The JSON object in a request body, or the error response to send instead. */
export async function readJsonBody(
	request: Request,
	maxBytes: number,
	label: string
): Promise<{ body: Record<string, unknown> } | { response: Response }> {
	// Requiring JSON makes cross-site pages send a CORS preflight, which this route never approves.
	if ( !request.headers.get( "content-type" )?.startsWith( "application/json" ) ) {
		return { response: jsonResponse( { error: "Send JSON." }, 415 ) };
	}
	try {
		const text = await readBody( request, maxBytes );
		if ( text === null ) {
			return { response: jsonResponse( { error: `${ label }: the request is too large.` }, 413 ) };
		}
		return { body: JSON.parse( text ) };
	} catch {
		return { response: jsonResponse( { error: "Send JSON." }, 400 ) };
	}
}
