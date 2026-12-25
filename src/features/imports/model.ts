import {
	MAX_IMPORT_RECORDS,
	type DatasetDefinition,
	type DatasetField,
	type DatasetRecord,
	type FieldType,
	type ImportedDatasetSnapshot,
} from "@/lib/datasets/contracts";
import {
	IMPORT_SNAPSHOT_VERSION,
	MAX_IMPORT_SNAPSHOT_BYTES,
	snapshotByteLength,
} from "@/lib/datasets/importedSnapshot";
import {
	createSnapshotRecordSizer,
	fieldValue,
	IMPORT_RECORD_FIELD_ID,
	isImportSnapshotWithinLimit,
	newUniqueId,
} from "./snapshotRecords";

export { IMPORT_SNAPSHOT_VERSION, MAX_IMPORT_RECORDS, MAX_IMPORT_SNAPSHOT_BYTES };
export const MAX_IMPORT_BYTES        = 16 * 1024 * 1024;
export const MAX_IMPORT_FIELDS       = 80;
export const MAX_IMPORT_VALUE_BYTES  = 64 * 1024;
export const MAX_IMPORT_LABEL_LENGTH = 160;

export type ImportSource   = "json" | "sqlite";
export type ImportSnapshot = ImportedDatasetSnapshot;

export type ImportField = DatasetField & { sourceKey: string; detailOnly?: true };

export type ImportCandidate = {
	source: ImportSource;
	label: string;
	records: Record<string, unknown>[];
	fields: ImportField[];
};

export class ImportDataError extends Error {
	constructor(
		public readonly code:
			| "fileTooLarge"
			| "unsupportedFile"
			| "readFailed"
			| "invalidJson"
			| "unsafeJsonInteger"
			| "chooseArray"
			| "noArray"
			| "invalidRows"
			| "tooManyRows"
			| "noRows"
			| "tooManyFields"
			| "fieldLabelTooLong"
			| "invalidLabel"
			| "valueTooLarge"
			| "recordTooLarge"
			| "snapshotTooLarge"
			| "noColumns"
			| "noVisibleColumns"
			| "invalidFieldType"
			| "sqliteUnavailable"
			| "invalidSqlite"
			| "noTables"
			| "tooManyTables"
			| "invalidTable"
			| "noTableColumns"
			| "snapshotChanged"
			| "workspaceReplaceRefused"
			| "workspaceUnavailable"
			| "matchKeyUnavailable",
		message?: string
	) {
		super( message || code );
		this.name = "ImportDataError";
	}
}

export type JsonInspection =
	| { kind: "root-array"; candidate: ImportCandidate }
	| {
			kind: "array-properties";
			properties: { key: string; count: number }[];
			root: Record<string, unknown>;
	  };

const encoder = new TextEncoder();

function checkLabel( value: string ) {
	if ( value.length > MAX_IMPORT_LABEL_LENGTH ) {
		throw new ImportDataError( "fieldLabelTooLong" );
	}
}

function isObject( value: unknown ): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray( value );
}

function validateRows( value: unknown ): Record<string, unknown>[] {
	if ( !Array.isArray( value ) ) {
		throw new ImportDataError( "invalidRows" );
	}
	if ( value.length === 0 ) {
		throw new ImportDataError( "noRows" );
	}
	if ( value.length > MAX_IMPORT_RECORDS ) {
		throw new ImportDataError( "tooManyRows" );
	}
	if ( !value.every( isObject ) ) {
		throw new ImportDataError( "invalidRows" );
	}
	return value;
}

function inferType( values: unknown[] ): { type: FieldType; detailOnly: boolean } {
	const present = values.filter( ( value ) => value !== null && value !== undefined );
	if ( present.some( ( value ) => typeof value === "object" ) ) {
		return { type: "json", detailOnly: true };
	}
	if ( present.length > 0 && present.every( ( value ) => typeof value === "boolean" ) ) {
		return { type: "boolean", detailOnly: false };
	}
	if ( present.length > 0 && present.every( ( value ) => typeof value === "number" ) ) {
		return { type: "number", detailOnly: false };
	}
	return { type: "text", detailOnly: false };
}

export function candidateFromRows( source: ImportSource, label: string, input: unknown ): ImportCandidate {
	checkLabel( label );
	const records = validateRows( input );
	const keys    = new Map<string, string>();
	for ( const record of records ) {
		for ( const key of Object.keys( record ) ) {
			if ( !keys.has( key ) ) {
				checkLabel( key );
				keys.set( key, key.trim() || "(empty key)" );
			}
		}
	}
	if ( keys.size > MAX_IMPORT_FIELDS ) {
		throw new ImportDataError( "tooManyFields" );
	}
	const fields  = [
		{
			id: IMPORT_RECORD_FIELD_ID,
			label: "Imported record ID",
			type: "text" as const,
			detailOnly: true as const,
			sourceKey: IMPORT_RECORD_FIELD_ID,
		},
		...[ ...keys ].map( ( [ sourceKey, displayLabel ], index ) => {
			const values   = records.map( ( record ) =>
				Object.hasOwn( record, sourceKey ) ? record[ sourceKey ] : undefined
			);
			const inferred = inferType( values );
			for ( const value of values ) {
				if ( value !== undefined && snapshotByteLength( value ) > MAX_IMPORT_VALUE_BYTES ) {
					throw new ImportDataError( "valueTooLarge" );
				}
			}
			return {
				id: `import_field_${ index + 1 }`,
				label: displayLabel,
				type: inferred.type,
				...( inferred.detailOnly ? { detailOnly: true as const } : {} ),
				sourceKey,
			};
		} ),
	];
	if ( !fields.some( ( field ) => !field.detailOnly ) ) {
		throw new ImportDataError( "noColumns" );
	}
	return { source, label, records, fields };
}

export function inspectJsonText( source: string, label: string ): JsonInspection {
	if ( encoder.encode( source ).byteLength > MAX_IMPORT_BYTES ) {
		throw new ImportDataError( "fileTooLarge" );
	}
	let value: unknown;
	try {
		value = JSON.parse( source, ( _key: string, item: unknown ) => {
			if (
				typeof item === "number" &&
				( !Number.isFinite( item ) || ( Number.isInteger( item ) && !Number.isSafeInteger( item ) ) )
			) {
				throw new ImportDataError( "unsafeJsonInteger" );
			}
			return item;
		} );
	} catch ( error ) {
		if ( error instanceof ImportDataError ) {
			throw error;
		}
		throw new ImportDataError( "invalidJson" );
	}
	if ( Array.isArray( value ) ) {
		return { kind: "root-array", candidate: candidateFromRows( "json", label, value ) };
	}
	if ( !isObject( value ) ) {
		throw new ImportDataError( "noArray" );
	}
	const properties = Object.entries( value ).flatMap( ( [ key, item ] ) =>
		Array.isArray( item ) ? [ { key, count: item.length } ] : []
	);
	if ( properties.length === 0 ) {
		throw new ImportDataError( "noArray" );
	}
	if ( properties.some( ( property ) => property.key.length > MAX_IMPORT_LABEL_LENGTH ) ) {
		throw new ImportDataError( "fieldLabelTooLong" );
	}
	return { kind: "array-properties", properties, root: value };
}

export function candidateFromJsonProperty(
	inspection: Extract<JsonInspection, { kind: "array-properties" }>,
	key: string,
	label: string
) {
	if ( !Object.hasOwn( inspection.root, key ) ) {
		throw new ImportDataError( "chooseArray" );
	}
	return candidateFromRows( "json", label, inspection.root[ key ] );
}

export function compileImportSnapshot(
	candidate: ImportCandidate,
	options: {
		id: string;
		label: string;
		types: Readonly<Record<string, FieldType>>;
		visibleFieldIds: readonly string[];
		reservedFieldIds?: readonly string[];
	}
): ImportSnapshot {
	const label                                                 = options.label.trim();
	if ( !label ) {
		throw new ImportDataError( "invalidLabel" );
	}
	if ( label.length > MAX_IMPORT_LABEL_LENGTH ) {
		throw new ImportDataError( "fieldLabelTooLong" );
	}
	const usedIds                                               = new Set( [ IMPORT_RECORD_FIELD_ID, ...( options.reservedFieldIds ?? [] ) ] );
	const fieldIds                                              = new Map<string, string>();
	for ( const field of candidate.fields ) {
		if ( field.id === IMPORT_RECORD_FIELD_ID ) {
			fieldIds.set( field.id, IMPORT_RECORD_FIELD_ID );
			continue;
		}
		fieldIds.set(
			field.id,
			options.reservedFieldIds === undefined ? field.id : newUniqueId( "import-field", usedIds )
		);
	}
	const fields: DatasetField[]                                = candidate.fields.map( ( field ) => {
		const type = options.types[ field.id ] ?? field.type;
		return {
			id: fieldIds.get( field.id )!,
			label: field.label,
			type,
			sourceKey: field.sourceKey,
			...( field.detailOnly ? { detailOnly: true as const } : {} ),
		};
	} );
	const visibleIds                                            = new Set( options.visibleFieldIds );
	if ( !candidate.fields.some( ( field ) => !field.detailOnly && visibleIds.has( field.id ) ) ) {
		throw new ImportDataError( "noVisibleColumns" );
	}
	const checkRecordSize                                       = createSnapshotRecordSizer();
	const records                                               = candidate.records.map( ( source, index ) => {
		const record: DatasetRecord = {
			[ IMPORT_RECORD_FIELD_ID ]: `record_${ ( index + 1 ).toString().padStart( 6, "0" ) }`,
		};
		for ( const field of candidate.fields ) {
			if ( field.detailOnly && field.id === IMPORT_RECORD_FIELD_ID ) {
				continue;
			}
			if ( !Object.hasOwn( source, field.sourceKey ) ) {
				continue;
			}
			const raw                           = source[ field.sourceKey ];
			const converted                     = fieldValue( raw, options.types[ field.id ] ?? field.type );
			if ( converted === undefined ) {
				throw new ImportDataError( "invalidFieldType", field.label );
			}
			record[ fieldIds.get( field.id )! ] = converted;
		}
		const sizeError             = checkRecordSize.add( record );
		if ( sizeError ) {
			throw new ImportDataError( sizeError );
		}
		return record;
	} );
	const recordsSizeError                                      = checkRecordSize.finish();
	if ( recordsSizeError ) {
		throw new ImportDataError( recordsSizeError );
	}
	const filters: DatasetDefinition["capabilities"]["filters"] = {};
	for ( const field of fields ) {
		if ( field.detailOnly ) {
			continue;
		}
		if ( field.type === "text" ) {
			filters[ field.id ] = [ "contains", "equals", "startsWith" ];
		} else if ( field.type === "number" || field.type === "date" ) {
			filters[ field.id ] = [ "equals", "greaterThan", "lessThan" ];
		} else if ( field.type === "boolean" ) {
			filters[ field.id ] = [ "equals" ];
		}
	}
	const snapshot: ImportSnapshot                              = {
		version: IMPORT_SNAPSHOT_VERSION,
		dataset: {
			id: options.id,
			label,
			recordId: IMPORT_RECORD_FIELD_ID,
			fields,
			capabilities: { filters, sorting: [], details: true, pagination: false, refresh: false },
		},
		records,
	};
	if ( !isImportSnapshotWithinLimit( snapshot ) ) {
		throw new ImportDataError( "snapshotTooLarge" );
	}
	return snapshot;
}
