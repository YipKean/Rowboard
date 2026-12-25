import { unmatchedAnnotatedRecordCount } from "@/lib/datasets/replacement";
import type { DatasetDefinition, DatasetField, DatasetRecord, FieldType } from "@/lib/datasets/contracts";
import {
	compileImportSnapshot,
	ImportDataError,
	type ImportCandidate,
	type ImportField,
	type ImportSnapshot,
} from "./model";
import {
	createSnapshotRecordSizer,
	fieldValue,
	IMPORT_RECORD_FIELD_ID,
	isImportSnapshotWithinLimit,
	newUniqueId,
} from "./snapshotRecords";

export type ReplacementFieldChange = {
	oldField: DatasetField;
	candidates: ImportField[];
	mappedCandidateId: string | null;
};

export type ReplacementMatchKey = { candidateFieldId: string; label: string };

export type PreparedReplacement = {
	snapshot: ImportSnapshot;
	fieldChanges: ReplacementFieldChange[];
	retiredFields: DatasetField[];
	matchKeys: ReplacementMatchKey[];
	matchedRecordCount: number;
	unmatchedAnnotatedRecordCount: number;
};

function effectiveType( field: ImportField, types: Readonly<Record<string, FieldType>> ) {
	return types[ field.id ] ?? field.type;
}

function legacyMatch(
	oldField: DatasetField,
	oldFields: DatasetField[],
	candidateFields: ImportField[],
	types: Readonly<Record<string, FieldType>>
) {
	if (
		oldField.sourceKey !== undefined ||
		oldFields.filter( ( field ) => field.label === oldField.label ).length !== 1
	) {
		return null;
	}
	const matches = candidateFields.filter(
		( field ) =>
			field.sourceKey === oldField.label &&
			effectiveType( field, types ) === oldField.type &&
			!!field.detailOnly === !!oldField.detailOnly
	);
	return matches.length === 1 ? matches[ 0 ] : null;
}

function automaticFieldMatches(
	oldSnapshot: ImportSnapshot,
	candidate: ImportCandidate,
	types: Readonly<Record<string, FieldType>>
) {
	const oldFields       = oldSnapshot.dataset.fields.filter( ( field ) => field.id !== oldSnapshot.dataset.recordId );
	const candidateFields = candidate.fields.filter( ( field ) => field.id !== IMPORT_RECORD_FIELD_ID );
	const matches         = new Map<string, ImportField>();
	for ( const oldField of oldFields ) {
		let match: ImportField | null = null;
		if ( oldField.sourceKey !== undefined ) {
			const byKey = candidateFields.filter( ( field ) => field.sourceKey === oldField.sourceKey );
			if ( byKey.length === 1 ) {
				const field = byKey[ 0 ];
				if (
					effectiveType( field, types ) === oldField.type &&
					!!field.detailOnly === !!oldField.detailOnly
				) {
					match = field;
				}
			}
		} else {
			match = legacyMatch( oldField, oldFields, candidateFields, types );
		}
		if ( match ) {
			matches.set( oldField.id, match );
		}
	}
	return { oldFields, candidateFields, matches };
}

function isUsableMatchValue( value: unknown ) {
	if ( value === null || value === undefined ) {
		return false;
	}
	if ( typeof value === "string" ) {
		return value.trim().length > 0;
	}
	return typeof value === "boolean" || ( typeof value === "number" && Number.isFinite( value ) );
}

function matchToken( value: unknown ) {
	return `${ typeof value }:${ JSON.stringify( value ) }`;
}

function uniqueFieldValues( records: DatasetRecord[], fieldId: string ) {
	const values = new Map<string, number>();
	for ( const record of records ) {
		const value = record[ fieldId ];
		if ( !isUsableMatchValue( value ) ) {
			return null;
		}
		const token = matchToken( value );
		values.set( token, ( values.get( token ) ?? 0 ) + 1 );
	}
	return [ ...values.values() ].every( ( count ) => count === 1 ) ? values : null;
}

function uniqueCandidateFieldValues( candidate: ImportCandidate, field: ImportField, type: FieldType ) {
	const values = new Map<string, number>();
	for ( const record of candidate.records ) {
		const raw   = Object.hasOwn( record, field.sourceKey ) ? record[ field.sourceKey ] : undefined;
		const value = fieldValue( raw, type );
		if ( !isUsableMatchValue( value ) ) {
			return null;
		}
		const token = matchToken( value );
		values.set( token, ( values.get( token ) ?? 0 ) + 1 );
	}
	return [ ...values.values() ].every( ( count ) => count === 1 ) ? values : null;
}

function canonicalRecord( record: DatasetRecord, recordId: string ) {
	return JSON.stringify(
		Object.entries( record )
			.filter( ( [ fieldId ] ) => fieldId !== recordId )
			.sort( ( first, second ) => {
				if ( first[ 0 ] < second[ 0 ] ) {
					return -1;
				}
				if ( first[ 0 ] > second[ 0 ] ) {
					return 1;
				}
				return 0;
			} )
	);
}

function recordMatchToken( record: DatasetRecord, recordId: string, keyFieldId?: string ) {
	if ( !keyFieldId ) {
		return canonicalRecord( record, recordId );
	}
	const value = record[ keyFieldId ];
	return isUsableMatchValue( value ) ? matchToken( value ) : null;
}

function uniqueRecordMatches(
	oldRecords: DatasetRecord[],
	newRecords: DatasetRecord[],
	oldRecordId: string,
	newRecordId: string,
	keyFieldId?: string
) {
	const oldGroups = new Map<string, number[]>();
	const newGroups = new Map<string, number[]>();
	const add       = ( groups: Map<string, number[]>, token: string, index: number ) =>
		groups.set( token, [ ...( groups.get( token ) ?? [] ), index ] );
	for ( const [ index, record ] of oldRecords.entries() ) {
		const token = recordMatchToken( record, oldRecordId, keyFieldId );
		if ( token !== null ) {
			add( oldGroups, token, index );
		}
	}
	for ( const [ index, record ] of newRecords.entries() ) {
		const token = recordMatchToken( record, newRecordId, keyFieldId );
		if ( token !== null ) {
			add( newGroups, token, index );
		}
	}
	const matches   = new Map<number, string>();
	for ( const [ token, oldIndexes ] of oldGroups ) {
		const newIndexes = newGroups.get( token );
		if ( oldIndexes.length !== 1 || newIndexes?.length !== 1 ) {
			continue;
		}
		matches.set( newIndexes[ 0 ], String( oldRecords[ oldIndexes[ 0 ] ][ oldRecordId ] ) );
	}
	return matches;
}

export function prepareSnapshotReplacement(
	oldSnapshot: ImportSnapshot,
	candidate: ImportCandidate,
	options: {
		types: Readonly<Record<string, FieldType>>;
		visibleFieldIds: readonly string[];
		fieldMappings?: Readonly<Record<string, string>>;
		matchFieldId?: string;
		annotatedRecordIds?: readonly string[];
	}
): PreparedReplacement {
	const {
		oldFields,
		candidateFields,
		matches: automaticMatches,
	} = automaticFieldMatches( oldSnapshot, candidate, options.types );
	const usedCandidateIds                       = new Set( [ ...automaticMatches.values() ].map( ( field ) => field.id ) );
	const mappedFields                           = new Map( automaticMatches );
	const changes                                = oldFields.filter( ( field ) => !mappedFields.has( field.id ) );
	for ( const oldField of changes ) {
		const candidateId = options.fieldMappings?.[ oldField.id ];
		const field       = candidateFields.find( ( item ) => item.id === candidateId );
		if (
			!field ||
			usedCandidateIds.has( field.id ) ||
			effectiveType( field, options.types ) !== oldField.type ||
			!!field.detailOnly !== !!oldField.detailOnly
		) {
			continue;
		}
		mappedFields.set( oldField.id, field );
		usedCandidateIds.add( field.id );
	}
	const fieldChanges: ReplacementFieldChange[] = changes.map( ( oldField ) => {
		const mappedCandidate   = mappedFields.get( oldField.id );
		const assignedElsewhere = new Set(
			[ ...mappedFields.entries() ]
				.filter( ( [ fieldId ] ) => fieldId !== oldField.id )
				.map( ( [ , field ] ) => field.id )
		);
		return {
			oldField,
			candidates: candidateFields.filter(
				( field ) =>
					effectiveType( field, options.types ) === oldField.type &&
					!!field.detailOnly === !!oldField.detailOnly &&
					!assignedElsewhere.has( field.id )
			),
			mappedCandidateId: mappedCandidate?.id ?? null,
		};
	} );

	const base                                                  = compileImportSnapshot( candidate, {
		id: oldSnapshot.dataset.id,
		label: oldSnapshot.dataset.label,
		types: options.types,
		visibleFieldIds: options.visibleFieldIds,
		reservedFieldIds: oldSnapshot.dataset.fields.map( ( field ) => field.id ),
	} );
	const baseFieldsByCandidateId                               = new Map(
		candidateFields.map( ( field, index ) => [ field.id, base.dataset.fields[ index + 1 ] ] )
	);
	const finalIdByCandidateId                                  = new Map<string, string>();
	for ( const field of candidateFields ) {
		const oldField = [ ...mappedFields.entries() ].find(
			( [ , mappedCandidate ] ) => mappedCandidate.id === field.id
		)?.[ 0 ];
		finalIdByCandidateId.set( field.id, oldField ?? baseFieldsByCandidateId.get( field.id )!.id );
	}
	const newFieldDefinitions                                   = base.dataset.fields.map( ( field, index ) => {
		if ( index === 0 ) {
			return field;
		}
		const candidateField = candidateFields[ index - 1 ];
		return {
			...field,
			id: finalIdByCandidateId.get( candidateField.id )!,
			sourceKey: candidateField.sourceKey,
			available: true,
		};
	} );
	const activeFieldIds                                        = new Set( newFieldDefinitions.map( ( field ) => field.id ) );
	const allRetiredFields                                      = oldFields.filter( ( field ) => !activeFieldIds.has( field.id ) );
	const filters: DatasetDefinition["capabilities"]["filters"] = {};
	for ( const candidateField of candidateFields ) {
		const baseField = baseFieldsByCandidateId.get( candidateField.id )!;
		const operators = base.dataset.capabilities.filters[ baseField.id ];
		if ( operators ) {
			filters[ finalIdByCandidateId.get( candidateField.id )! ] = operators;
		}
	}
	for ( const field of allRetiredFields ) {
		const operators = oldSnapshot.dataset.capabilities.filters[ field.id ];
		if ( operators ) {
			filters[ field.id ] = operators;
		}
	}
	const fields                                                = [
		...newFieldDefinitions,
		...allRetiredFields.map( ( field ) => ( { ...field, available: false } ) ),
	];
	const records                                               = base.records.map( ( record ) => {
		const remapped: DatasetRecord = { [ base.dataset.recordId ]: record[ base.dataset.recordId ] };
		for ( const candidateField of candidateFields ) {
			const baseField = baseFieldsByCandidateId.get( candidateField.id )!;
			if ( Object.hasOwn( record, baseField.id ) ) {
				remapped[ finalIdByCandidateId.get( candidateField.id )! ] = record[ baseField.id ];
			}
		}
		return remapped;
	} );
	let matchFieldId: string | undefined;
	if ( options.matchFieldId ) {
		const candidateField = candidateFields.find( ( field ) => field.id === options.matchFieldId );
		const oldFieldId     = candidateField ? finalIdByCandidateId.get( candidateField.id ) : undefined;
		const oldField       = oldFields.find( ( field ) => field.id === oldFieldId );
		const type           = candidateField ? effectiveType( candidateField, options.types ) : null;
		if (
			!candidateField ||
			!oldField ||
			oldField.type !== type ||
			!uniqueFieldValues( oldSnapshot.records, oldField.id ) ||
			!uniqueCandidateFieldValues( candidate, candidateField, type )
		) {
			throw new ImportDataError( "matchKeyUnavailable" );
		}
		matchFieldId         = oldField.id;
	}
	const recordMatches                                         = uniqueRecordMatches(
		oldSnapshot.records,
		records,
		oldSnapshot.dataset.recordId,
		base.dataset.recordId,
		matchFieldId
	);
	const reservedRecordIds                                     = new Set( [
		...oldSnapshot.records.map( ( record ) => String( record[ oldSnapshot.dataset.recordId ] ) ),
		...( options.annotatedRecordIds ?? [] ),
	] );
	const checkRecordSize                                       = createSnapshotRecordSizer();
	const finalRecords                                          = records.map( ( record, index ) => {
		const finalRecord = {
			...record,
			[ base.dataset.recordId ]: recordMatches.get( index ) ?? newUniqueId( "record", reservedRecordIds ),
		};
		const sizeError   = checkRecordSize.add( finalRecord );
		if ( sizeError ) {
			throw new ImportDataError( sizeError );
		}
		return finalRecord;
	} );
	const recordsSizeError                                      = checkRecordSize.finish();
	if ( recordsSizeError ) {
		throw new ImportDataError( recordsSizeError );
	}
	const snapshot: ImportSnapshot                              = {
		...base,
		dataset: {
			...base.dataset,
			label: oldSnapshot.dataset.label,
			fields,
			capabilities: { ...base.dataset.capabilities, filters },
		},
		records: finalRecords,
	};
	if ( !isImportSnapshotWithinLimit( snapshot ) ) {
		throw new ImportDataError( "snapshotTooLarge" );
	}
	return {
		snapshot,
		fieldChanges,
		retiredFields: allRetiredFields.filter( ( field ) => field.available !== false ),
		matchKeys: matchKeysForFields( oldSnapshot, candidate, mappedFields ),
		matchedRecordCount: recordMatches.size,
		unmatchedAnnotatedRecordCount: unmatchedAnnotatedRecordCount(
			options.annotatedRecordIds ?? [],
			oldSnapshot.records,
			oldSnapshot.dataset.recordId,
			finalRecords,
			snapshot.dataset.recordId
		),
	};
}

export function replacementMatchKeys(
	oldSnapshot: ImportSnapshot,
	candidate: ImportCandidate,
	types: Readonly<Record<string, FieldType>>
) {
	const { oldFields, matches } = automaticFieldMatches( oldSnapshot, candidate, types );
	return matchKeysForFields( oldSnapshot, candidate, matches, oldFields );
}

function matchKeysForFields(
	oldSnapshot: ImportSnapshot,
	candidate: ImportCandidate,
	matches: ReadonlyMap<string, ImportField>,
	oldFields = oldSnapshot.dataset.fields
) {
	const options: ReplacementMatchKey[] = [];
	for ( const [ oldFieldId, candidateField ] of matches ) {
		const oldField = oldFields.find( ( field ) => field.id === oldFieldId )!;
		if (
			oldField.type === "json" ||
			!uniqueFieldValues( oldSnapshot.records, oldField.id ) ||
			!uniqueCandidateFieldValues( candidate, candidateField, oldField.type )
		) {
			continue;
		}
		options.push( { candidateFieldId: candidateField.id, label: candidateField.label } );
	}
	return options;
}
