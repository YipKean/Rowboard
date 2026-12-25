import "server-only";

const UUID_V4   = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_TEXT  = 65_536;
const MAX_EXTRA = 4096;

// What the NotificationForwarder app sends (schema version 2). Anything else is refused.
const FIELDS = new Set( [
	"schemaVersion",
	"eventId",
	"packageName",
	"appName",
	"title",
	"text",
	"bigText",
	"postedAt",
	"deviceId",
	"notificationKey",
] );

export type IncomingNotification = {
	eventId: string;
	packageName: string;
	appName: string;
	title: string;
	text: string;
	bigText: string | null;
	postedAt: number;
};

function _isText( value: unknown, max: number ): value is string {
	return typeof value === "string" && value.length <= max;
}

function _isOptionalText( value: unknown, max: number ) {
	return value === undefined || value === null || _isText( value, max );
}

// PostgreSQL text cannot hold NUL, and a refused insert would make the phone retry forever.
function _storable( value: string ) {
	return value.replaceAll( "\0", "" );
}

/**
 * The notification to store, or null when the body is not a valid upload. The device ID and
 * notification key are accepted but left out, because the dashboard has no use for them.
 */
export function parseIncoming( body: unknown ): IncomingNotification | null {
	if ( !body || typeof body !== "object" || Array.isArray( body ) ) {
		return null;
	}
	const { schemaVersion, eventId, packageName, appName, title, text, bigText, postedAt, ...rest } =
		body as Record<string, unknown>;
	const valid                                                                                     =
		Object.keys( body ).every( ( key ) => FIELDS.has( key ) ) &&
		schemaVersion === 2 &&
		_isOptionalText( bigText, MAX_TEXT ) &&
		_isOptionalText( rest.deviceId, MAX_EXTRA ) &&
		_isOptionalText( rest.notificationKey, MAX_EXTRA );
	if (
		!valid ||
		!_isText( eventId, 36 ) ||
		!UUID_V4.test( eventId ) ||
		!_isText( packageName, 255 ) ||
		!packageName ||
		!_isText( appName, 512 ) ||
		!_isText( title, MAX_TEXT ) ||
		!_isText( text, MAX_TEXT ) ||
		!Number.isSafeInteger( postedAt ) ||
		( postedAt as number ) < 0
	) {
		return null;
	}
	return {
		eventId: eventId.toLowerCase(),
		packageName: _storable( packageName ),
		appName: _storable( appName ),
		title: _storable( title ),
		text: _storable( text ),
		bigText: typeof bigText === "string" && bigText ? _storable( bigText ) : null,
		postedAt: postedAt as number,
	};
}

// One-time codes, sign-in notices and approval requests never belong in the database. The phone
// app filters them too; this is the second check. Keep both lists alike.
const SENSITIVE = [
	"otp|tac|one[- ]time (?:password|passcode|code)|kata laluan sekali guna",
	"(?:verification|authentication|login|security|pengesahan) (?:code|kod)|kod pengesahan",
	"(?:log ?in|sign[ -]?in)(?: (?:was|is|has been))? (?:successful|success|detected|attempt|alert|approved|denied|request|required)|(?:successful|new|unrecognized|unknown) (?:log ?in|sign[ -]?in)|log masuk(?: (?:anda|telah))? (?:berjaya|dikesan|diluluskan)|signed in",
	"(?:new|unrecognized|unknown) device|device (?:verification|registered|registration|linked|activated)|(?:verify|register|link) (?:your |this |a )?device|peranti (?:baharu|baru|tidak dikenali|disahkan|didaftar(?:kan)?|pendaftaran)|peranti.{0,50}(?:didaftar(?:kan)?|disahkan)",
	"approve|authori[sz]e|approval|authori[sz]ation|luluskan|meluluskan|kelulusan|(?:tap|click|please|sila).{0,40}(?:confirm|sahkan)",
	"secure ?2u",
	"security (?:alert|notice|request)|keselamatan (?:akaun|transaksi)",
].map( ( words ) => new RegExp( `(?<![\\p{L}\\p{N}_])(?:${ words })(?![\\p{L}\\p{N}_])`, "u" ) );

function _comparable( value: string ) {
	return value
		.normalize( "NFKC" )
		.replace( /\p{Cf}/gu, "" )
		.replace( /[\s\p{Z}\u0085]+/gu, " " )
		.trim()
		.toLowerCase();
}

export function isSensitive( { title, text, bigText }: IncomingNotification ) {
	const parts = [ title, text, bigText ?? "" ];
	return [ ...parts, parts.join( " " ) ]
		.map( _comparable )
		.some( ( value ) => SENSITIVE.some( ( pattern ) => pattern.test( value ) ) );
}
