import "server-only";
/** The origin of a configured address. It throws when the address holds more than a scheme, host and port. */
export function httpOrigin( address: string ) {
	const url = new URL( address );
	if (
		![ "http:", "https:" ].includes( url.protocol ) ||
		url.username ||
		url.password ||
		url.pathname !== "/" ||
		url.search ||
		url.hash
	) {
		throw new Error( "Invalid receiver configuration." );
	}
	return url.origin;
}
export function receiverOrigin() {
	return httpOrigin( process.env.RECEIVER_URL || "http://127.0.0.1:3000" );
}
