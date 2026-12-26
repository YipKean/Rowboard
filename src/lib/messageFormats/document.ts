import {
	CURRENCIES,
	isBuiltInField,
	isUsableFieldKey,
	MAX_WORDING,
	wordingFields,
	type CustomFields,
	type FieldKind,
} from "./wording";

// What the workspace, or this browser, keeps: the formats people typed, and which built-in sets are off.

export type MessageFormat = {
	id: string;
	wording: string;
	/** Null means any. Only packageName is used for now; sourceId is kept for sources that are not phones. */
	from: { sourceId: string | null; packageName: string | null };
	/** Money in or out. Null when the wording has no {amount}. */
	direction: "debit" | "credit" | null;
	/** Used when no symbol is typed before {amount}. */
	currency: string | null;
	/** Shown when the wording has no {merchant}. */
	merchant: string | null;
};

export type FormatGroup = { id: string; name: string; formats: MessageFormat[] };

export type FormatDocument = {
	version: 1;
	builtInOff: string[];
	fields: Record<string, { type: FieldKind }>;
	groups: FormatGroup[];
};

export const EMPTY_FORMATS: FormatDocument = { version: 1, builtInOff: [], fields: {}, groups: [] };

export const MAX_GROUPS        = 20;
export const MAX_FORMATS       = 200;
export const MAX_FORMAT_FIELDS = 40;
export const MAX_GROUP_NAME    = 40;
export const MAX_MERCHANT      = 80;
export const MAX_FORMAT_BYTES  = 300_000;

const MAX_SETS = 50;
const ID       = /^[A-Za-z0-9_-]{1,64}$/;
const SET_ID   = /^[a-z0-9_-]{1,40}$/;

function _isRecord( value: unknown ): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray( value );
}

function _hasOnly( value: Record<string, unknown>, keys: string[] ) {
	return Object.keys( value ).every( ( key ) => keys.includes( key ) );
}

function _isText( value: unknown, max: number ): value is string {
	return typeof value === "string" && value.trim() !== "" && value.length <= max;
}

function _isTextOrNull( value: unknown, max: number ): value is string | null {
	return value === null || _isText( value, max );
}

function _isUnique( ids: string[] ) {
	return new Set( ids ).size === ids.length;
}

function _parseFrom( raw: unknown ): MessageFormat["from"] | null {
	return _isRecord( raw ) &&
		_hasOnly( raw, [ "sourceId", "packageName" ] ) &&
		_isTextOrNull( raw.sourceId, 64 ) &&
		_isTextOrNull( raw.packageName, 255 )
		? { sourceId: raw.sourceId, packageName: raw.packageName }
		: null;
}

function _isDirection( value: unknown ): value is MessageFormat["direction"] {
	return value === null || value === "debit" || value === "credit";
}

function _parseFormat( raw: unknown ): MessageFormat | null {
	if ( !_isRecord( raw ) || !_hasOnly( raw, [ "id", "wording", "from", "direction", "currency", "merchant" ] ) ) {
		return null;
	}
	const { id, wording, direction, currency, merchant } = raw;
	const from                                           = _parseFrom( raw.from );
	const valid                                          =
		typeof id === "string" &&
		ID.test( id ) &&
		_isText( wording, MAX_WORDING ) &&
		_isDirection( direction ) &&
		( currency === null || CURRENCIES.includes( currency as string ) ) &&
		_isTextOrNull( merchant, MAX_MERCHANT );
	return valid && from
		? { id, wording, from, direction, currency: currency as string | null, merchant }
		: null;
}

function _parseGroup( raw: unknown ): FormatGroup | null {
	if ( !_isRecord( raw ) || !_hasOnly( raw, [ "id", "name", "formats" ] ) || !Array.isArray( raw.formats ) ) {
		return null;
	}
	const formats = raw.formats.map( _parseFormat );
	return typeof raw.id === "string" &&
		ID.test( raw.id ) &&
		_isText( raw.name, MAX_GROUP_NAME ) &&
		formats.every( ( format ) => format !== null )
		? { id: raw.id, name: raw.name, formats }
		: null;
}

function _parseFields( raw: unknown ): FormatDocument["fields"] | null {
	if ( !_isRecord( raw ) || Object.keys( raw ).length > MAX_FORMAT_FIELDS ) {
		return null;
	}
	const entries = Object.entries( raw ).map( ( [ key, value ] ) => {
		const type = _isRecord( value ) && _hasOnly( value, [ "type" ] ) ? value.type : null;
		return isUsableFieldKey( key ) && !isBuiltInField( key ) && ( type === "text" || type === "number" )
			? ( [ key, { type } ] as [string, { type: FieldKind }] )
			: null;
	} );
	return entries.every( ( entry ) => entry !== null ) ? Object.fromEntries( entries ) : null;
}

/**
 * A checked copy, or null when any of it has the wrong shape. A wording is not judged here: one that
 * cannot be used is skipped and marked, and must not take the others with it.
 */
export function parseFormatDocument( raw: unknown ): FormatDocument | null {
	if (
		!_isRecord( raw ) ||
		!_hasOnly( raw, [ "version", "builtInOff", "fields", "groups" ] ) ||
		raw.version !== 1
	) {
		return null;
	}
	const { builtInOff, groups: rawGroups } = raw;
	const fields                            = _parseFields( raw.fields );
	if (
		!fields ||
		!Array.isArray( rawGroups ) ||
		rawGroups.length > MAX_GROUPS ||
		!Array.isArray( builtInOff ) ||
		builtInOff.length > MAX_SETS ||
		!builtInOff.every( ( id ) => typeof id === "string" && SET_ID.test( id ) )
	) {
		return null;
	}
	const groups                            = rawGroups.map( _parseGroup );
	if ( !groups.every( ( group ) => group !== null ) ) {
		return null;
	}
	const formats                           = groups.flatMap( ( group ) => group.formats );
	return formats.length <= MAX_FORMATS &&
		_isUnique( groups.map( ( group ) => group.id ) ) &&
		_isUnique( formats.map( ( format ) => format.id ) )
		? { version: 1, builtInOff: [ ...new Set( builtInOff as string[] ) ], fields, groups }
		: null;
}

export function allFormats( document: FormatDocument ) {
	return document.groups.flatMap( ( group ) => group.formats );
}

/** The custom fields a wording names that the document does not have yet. */
export function newFields( wording: string, fields: CustomFields ) {
	return wordingFields( wording ).filter(
		( key ) => isUsableFieldKey( key ) && !isBuiltInField( key ) && !Object.hasOwn( fields, key )
	);
}

/** The formats that name a field. */
export function formatsUsing( document: FormatDocument, key: string ) {
	return allFormats( document ).filter( ( format ) => wordingFields( format.wording ).includes( key ) );
}
