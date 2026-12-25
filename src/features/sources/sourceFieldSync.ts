import type { DatasetField, DatasetRecord } from "@/lib/datasets/contracts";
import {
	EMPTY_FIELD_MAPPING,
	mergeMappings,
	mergeObservations,
	observeRecords,
	type DiscoveredField,
	type FieldMapping,
} from "@/lib/datasets/fieldDiscovery";
import { documentMapping, type FieldMappingDocument } from "@/lib/datasets/fieldMappingDocument";

export type MappingMap    = ReadonlyMap<string, FieldMapping>;
export type PendingFields = ReadonlyMap<string, DiscoveredField[]>;
export type MappingChange = { mappings: MappingMap; added: DiscoveredField[] };

function _sameFields( a: FieldMapping, b: FieldMapping ) {
	return (
		a.limitReached === b.limitReached &&
		a.fields.length === b.fields.length &&
		a.fields.every(
			( field, index ) =>
				field.id === b.fields[ index ].id &&
				field.label === b.fields[ index ].label &&
				field.type === b.fields[ index ].type
		)
	);
}

function _notIn( mapping: FieldMapping, other: FieldMapping ) {
	const known = new Set( other.fields.map( ( field ) => field.id ) );
	return mapping.fields.filter( ( field ) => !known.has( field.id ) );
}

function _replaced( current: MappingMap, datasetId: string, mapping: FieldMapping ): MappingMap {
	return new Map( current ).set( datasetId, mapping );
}

/** Merges a stored document (server copy first) into the mappings held now; the same Map when nothing changes. */
export function adoptDocument( current: MappingMap, document: FieldMappingDocument | null ): MappingMap {
	const ids    = new Set( [ ...current.keys(), ...Object.keys( document?.datasets ?? {} ) ] );
	let mappings = current;
	for ( const id of ids ) {
		const local  = current.get( id ) ?? EMPTY_FIELD_MAPPING;
		const merged = mergeMappings( documentMapping( document, id ), local );
		if ( !_sameFields( merged, local ) ) {
			mappings = _replaced( mappings, id, merged );
		}
	}
	return mappings;
}

/** The fields the stored copy lacks, grouped by dataset. */
export function missingFromDocument(
	current: MappingMap,
	document: FieldMappingDocument | null
): PendingFields {
	const missing = new Map<string, DiscoveredField[]>();
	for ( const [ id, local ] of current ) {
		const fields = _notIn( local, documentMapping( document, id ) );
		if ( fields.length > 0 ) {
			missing.set( id, fields );
		}
	}
	return missing;
}

export function observeInto(
	current: MappingMap,
	datasetId: string,
	records: DatasetRecord[],
	baseFields: DatasetField[]
): MappingChange {
	const local  = current.get( datasetId ) ?? EMPTY_FIELD_MAPPING;
	const merged = mergeObservations( local, observeRecords( records ), baseFields );
	if ( merged === local ) {
		return { mappings: current, added: [] };
	}
	return { mappings: _replaced( current, datasetId, merged ), added: _notIn( merged, local ) };
}

export function queueFields(
	pending: PendingFields,
	datasetId: string,
	fields: DiscoveredField[]
): PendingFields {
	if ( fields.length === 0 ) {
		return pending;
	}
	const queued = pending.get( datasetId ) ?? [];
	const known  = new Set( queued.map( ( field ) => field.id ) );
	return new Map( pending ).set( datasetId, [ ...queued, ...fields.filter( ( field ) => !known.has( field.id ) ) ] );
}

export function clearSent( pending: PendingFields, datasetId: string, sent: DiscoveredField[] ): PendingFields {
	const sentIds = new Set( sent.map( ( field ) => field.id ) );
	const left    = ( pending.get( datasetId ) ?? [] ).filter( ( field ) => !sentIds.has( field.id ) );
	const next    = new Map( pending );
	if ( left.length === 0 ) {
		next.delete( datasetId );
	} else {
		next.set( datasetId, left );
	}
	return next;
}
