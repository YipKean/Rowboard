import type { DatasetField, DatasetRecord } from "./contracts";

export function unresolvedReplacementReferences(
	previousFields: readonly DatasetField[],
	nextFields: readonly DatasetField[],
	references: Readonly<Record<string, readonly string[]>>
): string[] {
	const previousById = new Map( previousFields.map( ( field ) => [ field.id, field ] ) );
	const nextById     = new Map( nextFields.map( ( field ) => [ field.id, field ] ) );
	return Object.keys( references ).filter( ( fieldId ) => {
		const previous = previousById.get( fieldId );
		if ( !previous ) {
			return false;
		}
		const next     = nextById.get( fieldId );
		return !next || next.available === false || next.type !== previous.type;
	} );
}

export function unmatchedAnnotatedRecordCount(
	annotatedRecordIds: Iterable<string>,
	previousRecords: readonly DatasetRecord[],
	previousRecordId: string,
	nextRecords: readonly DatasetRecord[],
	nextRecordId: string
): number {
	const previousIds = new Set( previousRecords.map( ( record ) => String( record[ previousRecordId ] ) ) );
	const nextIds     = new Set( nextRecords.map( ( record ) => String( record[ nextRecordId ] ) ) );
	return [ ...new Set( annotatedRecordIds ) ].filter(
		( recordId ) => previousIds.has( recordId ) && !nextIds.has( recordId )
	).length;
}
