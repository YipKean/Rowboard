import type { FieldType } from "./contracts";
import {
	discoveredFieldId,
	MAX_DISCOVERED_FIELDS,
	MAX_DISCOVERY_DEPTH,
	MAX_FIELD_ID_LENGTH,
	type DiscoveredField,
	type FieldMapping,
} from "./fieldDiscovery";

// What the server file and the browser cache hold: paths, ids, labels and types only.
// Never record values, tokens or samples.
export type FieldMappingDocument = { version: 1; datasets: Record<string, { fields: DiscoveredField[] }> };

export const MAX_MAPPING_DATASETS = 20;
export const MAX_MAPPING_BYTES    = 300_000;
const MAX_PATH_SEGMENT            = 200;
const MAX_LABEL                   = 160;
const DATASET_ID                  = /^[a-z0-9][a-z0-9-]{0,63}$/;

function _isRecord( value: unknown ): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray( value );
}

function _hasOnlyKeys( value: Record<string, unknown>, allowed: string[] ) {
	return Object.keys( value ).every( ( key ) => allowed.includes( key ) );
}

function _isFieldType( value: unknown ): value is FieldType {
	return [ "text", "number", "boolean", "date", "json" ].includes( value as string );
}

function _isPath( value: unknown ): value is string[] {
	return (
		Array.isArray( value ) &&
		value.length >= 1 &&
		value.length <= MAX_DISCOVERY_DEPTH &&
		value.every( ( segment ) => typeof segment === "string" && segment.length <= MAX_PATH_SEGMENT )
	);
}

function _parseField( raw: unknown ): DiscoveredField | null {
	if ( !_isRecord( raw ) || !_hasOnlyKeys( raw, [ "id", "path", "label", "type", "detailOnly" ] ) ) {
		return null;
	}
	const { id, path, label, type, detailOnly } = raw;
	if (
		!_isPath( path ) ||
		typeof id !== "string" ||
		id !== discoveredFieldId( path ) ||
		id.length > MAX_FIELD_ID_LENGTH ||
		typeof label !== "string" ||
		label.length === 0 ||
		label.length > MAX_LABEL ||
		!_isFieldType( type ) ||
		( detailOnly !== undefined && detailOnly !== true )
	) {
		return null;
	}
	return detailOnly
		? { id, path: [ ...path ], label, type, detailOnly: true }
		: { id, path: [ ...path ], label, type };
}

export function parseMappingFields( raw: unknown ): DiscoveredField[] | null {
	if ( !Array.isArray( raw ) || raw.length > MAX_DISCOVERED_FIELDS ) {
		return null;
	}
	const fields = raw.map( _parseField );
	if ( fields.some( ( field ) => field === null ) ) {
		return null;
	}
	const valid  = fields as DiscoveredField[];
	return new Set( valid.map( ( field ) => field.id ) ).size === valid.length ? valid : null;
}

export function isMappingDatasetId( value: unknown ): value is string {
	return typeof value === "string" && DATASET_ID.test( value );
}

// Returns a normalized copy, so unknown properties never reach storage.
export function parseFieldMappingDocument( raw: unknown ): FieldMappingDocument | null {
	if ( !_isRecord( raw ) || !_hasOnlyKeys( raw, [ "version", "datasets" ] ) || raw.version !== 1 ) {
		return null;
	}
	if ( !_isRecord( raw.datasets ) || Object.keys( raw.datasets ).length > MAX_MAPPING_DATASETS ) {
		return null;
	}
	const datasets: [string, { fields: DiscoveredField[] }][] = [];
	for ( const [ datasetId, entry ] of Object.entries( raw.datasets ) ) {
		const fields =
			_isRecord( entry ) && _hasOnlyKeys( entry, [ "fields" ] ) ? parseMappingFields( entry.fields ) : null;
		if ( !isMappingDatasetId( datasetId ) || !fields ) {
			return null;
		}
		datasets.push( [ datasetId, { fields } ] );
	}
	return { version: 1, datasets: Object.fromEntries( datasets ) };
}

export function documentMapping( document: FieldMappingDocument | null, datasetId: string ): FieldMapping {
	const entry =
		document && Object.hasOwn( document.datasets, datasetId ) ? document.datasets[ datasetId ] : null;
	return entry ? { fields: entry.fields } : { fields: [] };
}

export function withDatasetMapping(
	document: FieldMappingDocument | null,
	datasetId: string,
	mapping: FieldMapping
): FieldMappingDocument {
	const datasets = Object.entries( document?.datasets ?? {} ).filter( ( [ id ] ) => id !== datasetId );
	return {
		version: 1,
		datasets: Object.fromEntries( [ ...datasets, [ datasetId, { fields: mapping.fields } ] ] ),
	};
}

export function documentFromMappings( mappings: ReadonlyMap<string, FieldMapping> ): FieldMappingDocument {
	const entries = [ ...mappings ]
		.filter( ( [ , mapping ] ) => mapping.fields.length > 0 )
		.map( ( [ id, mapping ] ) => [ id, { fields: mapping.fields } ] as const );
	return { version: 1, datasets: Object.fromEntries( entries ) };
}
