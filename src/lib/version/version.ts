/** The version stamped into this build by next.config.ts. */
export const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? "";

export const ROWBOARD_UPSTREAM_URL = "https://github.com/YipKean/Rowboard";

const STABLE_VERSION = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

function parseVersion( value: unknown ) {
	if ( typeof value !== "string" ) {
		return null;
	}
	const match = STABLE_VERSION.exec( value );
	const parts = match?.[ 0 ] === value ? match.slice( 1 ).map( Number ) : null;
	return parts?.every( Number.isSafeInteger ) ? parts : null;
}

export function releaseVersion( tag: unknown ) {
	if ( typeof tag !== "string" || !tag.startsWith( "v" ) ) {
		return null;
	}
	const version = tag.slice( 1 );
	return parseVersion( version ) ? version : null;
}

export function isNewerVersion( candidate: unknown, installed: unknown ): candidate is string {
	const newer   = parseVersion( candidate );
	const current = parseVersion( installed );
	if ( !newer || !current ) {
		return false;
	}
	for ( const [ index, part ] of newer.entries() ) {
		if ( part !== current[ index ] ) {
			return part > current[ index ];
		}
	}
	return false;
}
