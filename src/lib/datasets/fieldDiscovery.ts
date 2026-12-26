import {
	isFieldValue,
	type DatasetDefinition,
	type DatasetField,
	type DatasetRecord,
	type FieldType,
} from "./contracts";

export const MAX_DISCOVERY_DEPTH   = 4;
// The same ceiling as the import's column limit (MAX_IMPORT_FIELDS in features/imports),
// which lib cannot import.
export const MAX_DISCOVERED_FIELDS = 80;
// Matches the sourceKey limit in the dataset contract.
export const MAX_FIELD_ID_LENGTH   = 160;
export const OTHER_VALUES_FIELD_ID = "@";
export const OTHER_VALUES_LABEL    = "Other source values";

const PATH_SEPARATOR      = " › ";
const MAX_SEGMENT_LABEL   = 80;
const MAX_QUALIFIED_LABEL = 160;

export type DiscoveredField  = {
	id: string;
	path: string[];
	label: string;
	type: FieldType;
	detailOnly?: true;
};
export type FieldMapping     = { fields: DiscoveredField[]; limitReached?: true };
export type FieldObservation = { type: FieldType; detailOnly?: true };

export const EMPTY_FIELD_MAPPING: FieldMapping = { fields: [] };

export function discoveredFieldId( segments: string[] ): string {
	return "@" + segments.map( _encodeSegment ).join( "/" );
}

function _encodeSegment( segment: string ) {
	// JSON escapes lone surrogates. "%j" cannot start an ordinary URI-encoded segment.
	if ( /[\uD800-\uDFFF]/u.test( segment ) ) {
		return "%j" + encodeURIComponent( JSON.stringify( segment ) );
	}
	return encodeURIComponent( segment );
}

function _decodeSegment( segment: string ): string {
	if ( !segment.startsWith( "%j" ) ) {
		return decodeURIComponent( segment );
	}
	const value: unknown = JSON.parse( decodeURIComponent( segment.slice( 2 ) ) );
	if ( typeof value !== "string" || _encodeSegment( value ) !== segment ) {
		throw new Error( "Invalid field path" );
	}
	return value;
}

export function discoveredPath( id: string ): string[] | null {
	if ( !id.startsWith( "@" ) || id === OTHER_VALUES_FIELD_ID ) {
		return null;
	}
	try {
		return id.slice( 1 ).split( "/" ).map( _decodeSegment );
	} catch {
		return null;
	}
}

export function displayOtherValues( bucket: Record<string, unknown> ) {
	return Object.fromEntries(
		Object.entries( bucket ).map( ( [ key, value ] ) => {
			const path  = discoveredPath( key ) ?? [ key ];
			const label = path
				.map( ( segment ) =>
					segment.includes( "›" ) || segment.includes( '"' ) ? JSON.stringify( segment ) : segment
				)
				.join( PATH_SEPARATOR );
			return [ label, value ];
		} )
	);
}

function _isPlainObject( value: unknown ): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray( value );
}

function _walk(
	value: Record<string, unknown>,
	parent: string[],
	skip: ( segments: string[] ) => boolean,
	out: Record<string, unknown>
) {
	for ( const key of Object.keys( value ) ) {
		_visit( value[ key ], [ ...parent, key ], skip, out );
	}
}

function _visit(
	value: unknown,
	segments: string[],
	skip: ( segments: string[] ) => boolean,
	out: Record<string, unknown>
) {
	const canDescend = _isPlainObject( value ) && segments.length < MAX_DISCOVERY_DEPTH;
	if ( canDescend ) {
		_walk( value, segments, skip, out );
		return;
	}
	if ( _isPlainObject( value ) && Object.keys( value ).length === 0 ) {
		return;
	}
	const id         = discoveredFieldId( segments );
	// A lone empty key would collide with the reserved "Other source values" id.
	if ( id === OTHER_VALUES_FIELD_ID || skip( segments ) ) {
		return;
	}
	out[ id ]        = value;
}

// Every leaf of a source record under its path id. Arrays and objects at the depth
// cap stay whole as JSON leaves. The ids start with "@", so "__proto__" is safe as a key.
export function flattenLeaves(
	raw: Record<string, unknown>,
	skip: ( segments: string[] ) => boolean
): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	_walk( raw, [], skip, out );
	return out;
}

export function inferFieldType( value: unknown ): FieldObservation | null {
	if ( typeof value === "number" ) {
		return Number.isFinite( value ) ? { type: "number" } : null;
	}
	if ( typeof value === "boolean" ) {
		return { type: "boolean" };
	}
	if ( typeof value === "string" ) {
		return { type: "text" };
	}
	if ( value && typeof value === "object" ) {
		return { type: "json", detailOnly: true };
	}
	return null;
}

function _isDiscoveredKey( key: string ) {
	return key.startsWith( "@" ) && key !== OTHER_VALUES_FIELD_ID;
}

export function observeRecords( records: DatasetRecord[] ): Map<string, FieldObservation> {
	const observed = new Map<string, FieldObservation>();
	for ( const record of records ) {
		for ( const key of Object.keys( record ).filter( _isDiscoveredKey ) ) {
			const inferred = observed.has( key ) ? null : inferFieldType( record[ key ] );
			if ( inferred ) {
				observed.set( key, inferred );
			}
		}
	}
	return observed;
}

function _capped( label: string, max: number ) {
	return label.length > max ? label.slice( 0, max ).trimEnd() : label;
}

function _humanize( segment: string ): string {
	const words = segment
		.replace( /([a-z0-9])([A-Z])/g, "$1 $2" )
		.replace( /[_\-\s]+/g, " " )
		.trim()
		.toLowerCase();
	return _capped( words.charAt( 0 ).toUpperCase() + words.slice( 1 ), MAX_SEGMENT_LABEL );
}

/** How a source key is shown when nothing else has the name yet: "parcel_no" is "Parcel no". */
export function sourceKeyLabel( key: string ) {
	return _humanize( key );
}

function _labelFor( id: string, path: string[], taken: Set<string> ): string {
	const simple    = _humanize( path[ path.length - 1 ] );
	if ( simple && !taken.has( simple.toLowerCase() ) ) {
		return simple;
	}
	const qualified = _capped( path.map( _humanize ).join( PATH_SEPARATOR ), MAX_QUALIFIED_LABEL );
	if ( qualified && !taken.has( qualified.toLowerCase() ) ) {
		return qualified;
	}
	return _uniqueSourceLabel( simple || qualified || id, taken );
}

function _uniqueSourceLabel( name: string, taken: Set<string> ): string {
	const first = `${ name } (source)`;
	let label   = first;
	for ( let count = 2; taken.has( label.toLowerCase() ); count++ ) {
		label = `${ first } ${ count }`;
	}
	return label;
}

function _discoveredField(
	id: string,
	path: string[],
	label: string,
	found: FieldObservation
): DiscoveredField {
	return found.detailOnly
		? { id, path, label, type: found.type, detailOnly: true }
		: { id, path, label, type: found.type };
}

export function mergeObservations(
	mapping: FieldMapping,
	observations: Map<string, FieldObservation>,
	baseFields: DatasetField[]
): FieldMapping {
	const published  = new Set( mapping.fields.map( ( field ) => field.id ) );
	const fresh      = [ ...observations.keys() ].filter( ( id ) => !published.has( id ) ).sort();
	if ( fresh.length === 0 ) {
		return mapping;
	}
	const taken      = new Set( [ ...baseFields, ...mapping.fields ].map( ( field ) => field.label.toLowerCase() ) );
	const fields     = [ ...mapping.fields ];
	let limitReached = mapping.limitReached === true;
	for ( const id of fresh ) {
		const path  = discoveredPath( id );
		if ( !path || id.length > MAX_FIELD_ID_LENGTH || fields.length >= MAX_DISCOVERED_FIELDS ) {
			limitReached = true;
			continue;
		}
		const label = _labelFor( id, path, taken );
		taken.add( label.toLowerCase() );
		fields.push( _discoveredField( id, path, label, observations.get( id )! ) );
	}
	if ( fields.length === mapping.fields.length && limitReached === ( mapping.limitReached === true ) ) {
		return mapping;
	}
	return limitReached ? { fields, limitReached: true } : { fields };
}

function _relabelAdditions( known: DiscoveredField[], additions: DiscoveredField[] ): DiscoveredField[] {
	const taken = new Set( known.map( ( field ) => field.label.toLowerCase() ) );
	return additions.map( ( field ) => {
		const label = taken.has( field.label.toLowerCase() )
			? _labelFor( field.id, field.path, taken )
			: field.label;
		taken.add( label.toLowerCase() );
		return label === field.label ? field : { ...field, label };
	} );
}

// The shared (server) copy goes first and wins on a clashing id. A label that clashes with
// an earlier one is replaced the way discovery would have labelled it.
export function mergeMappings( a: FieldMapping, b: FieldMapping ): FieldMapping {
	const known     = new Set( a.fields.map( ( field ) => field.id ) );
	const room      = Math.max( 0, MAX_DISCOVERED_FIELDS - a.fields.length );
	const additions = b.fields.filter( ( field ) => !known.has( field.id ) );
	const fields    = [ ...a.fields, ..._relabelAdditions( a.fields, additions.slice( 0, room ) ) ];
	const limit     = a.limitReached === true || b.limitReached === true || additions.length > room;
	if ( fields.length === a.fields.length && limit === ( a.limitReached === true ) ) {
		return a;
	}
	return limit ? { fields, limitReached: true } : { fields };
}

function _toDatasetField( field: DiscoveredField ): DatasetField {
	const base: DatasetField = { id: field.id, label: field.label, type: field.type, defaultVisible: false };
	return field.detailOnly ? { ...base, detailOnly: true } : base;
}

export function effectiveDefinition( base: DatasetDefinition, mapping: FieldMapping ): DatasetDefinition {
	const baseIds             = new Set( base.fields.map( ( field ) => field.id ) );
	const discovered          = mapping.fields
		.filter( ( field ) => !baseIds.has( field.id ) && field.id !== OTHER_VALUES_FIELD_ID )
		.map( _toDatasetField );
	const other: DatasetField = {
		id: OTHER_VALUES_FIELD_ID,
		label: OTHER_VALUES_LABEL,
		type: "json",
		detailOnly: true,
		defaultVisible: false,
	};
	return { ...base, fields: [ ...base.fields, ...discovered, other ] };
}

const definitionMemo = new WeakMap<DatasetDefinition, WeakMap<FieldMapping, DatasetDefinition>>();

// The same object for the same base and mapping, so consumers keep identity until a mapping changes.
export function cachedEffectiveDefinition( base: DatasetDefinition, mapping: FieldMapping ): DatasetDefinition {
	const byMapping = definitionMemo.get( base ) ?? new WeakMap<FieldMapping, DatasetDefinition>();
	const known     = byMapping.get( mapping );
	if ( known ) {
		return known;
	}
	const created   = effectiveDefinition( base, mapping );
	byMapping.set( mapping, created );
	definitionMemo.set( base, byMapping );
	return created;
}

function _existingBucket( record: DatasetRecord ): [string, unknown][] {
	const bucket = record[ OTHER_VALUES_FIELD_ID ];
	return _isPlainObject( bucket ) ? Object.entries( bucket ) : [];
}

// A discovered value that does not fit its published type, or has no published field,
// moves to "Other source values"; the typed cell stays empty rather than becoming zero.
// A null value under an unpublished id is left as it is.
export function conformRecord( record: DatasetRecord, definition: DatasetDefinition ): DatasetRecord {
	const published                  = new Map(
		definition.fields.filter( ( field ) => _isDiscoveredKey( field.id ) ).map( ( field ) => [ field.id, field ] )
	);
	const moved: [string, unknown][] = [];
	const next: DatasetRecord        = { ...record };
	for ( const key of Object.keys( record ).filter( _isDiscoveredKey ) ) {
		const value = record[ key ];
		const field = published.get( key );
		if ( field ? isFieldValue( value, field.type ) : value === null || value === undefined ) {
			continue;
		}
		moved.push( [ key, value ] );
		if ( field ) {
			next[ key ] = null;
		} else {
			delete next[ key ];
		}
	}
	if ( moved.length === 0 ) {
		return record;
	}
	next[ OTHER_VALUES_FIELD_ID ]    = Object.fromEntries( [ ..._existingBucket( record ), ...moved ] );
	return next;
}
