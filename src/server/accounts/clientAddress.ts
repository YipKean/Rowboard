import "server-only";
import { isIP } from "node:net";

/** The address key for requests whose sender is not known: local, LAN, or no header configured. */
export const DIRECT_ADDRESS = "direct";

/**
 * The key login limits count a request under. The address comes only from the header named by
 * CLIENT_IP_HEADER, which must be one the tunnel overwrites (cf-connecting-ip), because Next.js
 * gives route handlers no socket address. An IPv6 address is keyed by its /64.
 */
export function clientAddress( request: Request ) {
	const header = process.env.CLIENT_IP_HEADER?.trim();
	if ( !header ) {
		return DIRECT_ADDRESS;
	}
	const value  = request.headers.get( header )?.trim() ?? "";
	return addressKey( value );
}

export function addressKey( value: string ) {
	const address = value.split( "%" )[ 0 ];
	const family  = isIP( address );
	if ( family === 4 ) {
		return address;
	}
	if ( family === 6 ) {
		const groups = _ipv6Groups( address );
		if ( groups.slice( 0, 6 ).join( ":" ) === "0:0:0:0:0:ffff" ) {
			const [ high, low ] = groups.slice( 6 ).map( ( group ) => parseInt( group, 16 ) );
			return [ high >>> 8, high & 255, low >>> 8, low & 255 ].join( "." );
		}
		return `${ groups.slice( 0, 4 ).join( ":" ) }::/64`;
	}
	return DIRECT_ADDRESS;
}

// Only called on a valid IPv6 address, so "::" appears at most once.
function _ipv6Groups( address: string ) {
	let text             = address.toLowerCase();
	const ipv4           = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec( text );
	if ( ipv4 ) {
		const [ a, b, c, d ] = ipv4.slice( 1 ).map( Number );
		text                 = `${ text.slice( 0, ipv4.index ) }${ ( ( a << 8 ) | b ).toString( 16 ) }:${ ( ( c << 8 ) | d ).toString( 16 ) }`;
	}
	const [ head, tail ] = text.split( "::" );
	const left           = head ? head.split( ":" ) : [];
	const right          = tail ? tail.split( ":" ) : [];
	const missing        = tail === undefined ? 0 : 8 - left.length - right.length;
	const groups         = [ ...left, ...Array<string>( missing ).fill( "0" ), ...right ];
	return groups.map( ( group ) => parseInt( group, 16 ).toString( 16 ) );
}
