export type FieldType      = "text" | "number" | "boolean" | "date" | "json";
export type FieldFormat    = "datetime" | "epoch-ms" | "integer" | "decimal" | "money" | "plain";
export type FilterOperator = "contains" | "equals" | "startsWith" | "greaterThan" | "lessThan";

export type DatasetField = {
	id: string;
	label: string;
	type: FieldType;
	format?: FieldFormat;
	detailOnly?: boolean;
	defaultVisible?: boolean;
	sourceKey?: string;
	available?: boolean;
};

export type DatasetCapabilities = {
	newestFirstBy?: string;
	filters: Record<string, FilterOperator[]>;
	sorting: string[];
	details: boolean;
	pagination: boolean;
	refresh: boolean;
};

export type DatasetMoney = {
	amountFieldIds: string[];
	direction: { fieldId: string; out: string; in: string };
	currencyFieldId: string;
};

export type DatasetDefinition = {
	id: string;
	label: string;
	description?: string;
	recordId: string;
	fields: DatasetField[];
	capabilities: DatasetCapabilities;
	money?: DatasetMoney;
};

export type DatasetRecord = Record<string, unknown>;

export type ImportedDatasetSnapshot = { version: 1; dataset: DatasetDefinition; records: DatasetRecord[] };

export type SnapshotReplaceResult =
	| "replaced"
	| "replacedWorkspace"
	| "replacedWorkspaceCacheFailed"
	| "replacementConflict"
	| "replacementImpactChanged"
	| "replacementReadFailed"
	| "snapshotChanged"
	| "workspaceReplaceRefused"
	| "workspaceUnavailable"
	| "storageWriteFailed";

export type DatasetFilter = { fieldId: string; operator: FilterOperator; value: string };

export type DatasetSort = { fieldId: string; direction: "ascending" | "descending" };

// One bound for what the workspace holds from a dataset: an import above it
// is rejected, and a chart stops reading there and says so.
export const MAX_IMPORT_RECORDS = 1000;

// How long, in hours, a device may keep the live records it read, and the default.
export const SAVED_RECORD_HOURS = { min: 1, max: 720, fallback: 24 } as const;

export type DatasetReadRequest = {
	limit: number;
	cursor: string | null;
	filters: DatasetFilter[];
	sort?: DatasetSort;
};

export class DatasetReadError extends Error {
	constructor(
		public readonly code:
			| "authentication-required"
			| "authentication-rejected"
			| "unavailable"
			| "invalid-response"
			| "unsupported-query"
			| "missing-record",
		message: string
	) {
		super( message );
	}
}

export function checkDatasetRequest( request: DatasetReadRequest, capabilities: DatasetCapabilities ) {
	if (
		!Number.isSafeInteger( request.limit ) ||
		request.limit <= 0 ||
		( request.cursor !== null && !capabilities.pagination ) ||
		( request.sort !== undefined &&
			( !isDatasetSort( request.sort ) || !capabilities.sorting.includes( request.sort.fieldId ) ) ) ||
		request.filters.some(
			( filter ) =>
				!Object.hasOwn( capabilities.filters, filter.fieldId ) ||
				!capabilities.filters[ filter.fieldId ].includes( filter.operator )
		)
	) {
		throw new DatasetReadError( "unsupported-query", "This dataset does not support the requested query." );
	}
}

export type FilterOptions = Record<string, { value: string; label: string }[]>;

export type DatasetPage = {
	records: DatasetRecord[];
	nextCursor: string | null;
	options?: FilterOptions;
	partial?: boolean;
	fetchedAt?: string;
};

export type DatasetSession = {
	read: ( request: DatasetReadRequest, signal: AbortSignal ) => Promise<DatasetPage>;
	readDetail?: ( recordId: string, signal: AbortSignal ) => Promise<DatasetRecord>;
	close?: () => void;
};

export type SourceAuthentication = "none" | "read-token";

/** Reads with the token the server remembers for this sign-in, so the browser never holds it. */
export const REMEMBERED_TOKEN = Symbol( "remembered token" );
export type SourceCredential  = string | typeof REMEMBERED_TOKEN;

export type SourceConnection = {
	id: string;
	label?: string;
	providerId: string;
	// A label here replaces the provider's name for the dataset, so two sources of one kind can be told apart.
	datasets: readonly { key: string; datasetId: string; label?: string }[];
};

export type SourceProvider = {
	authentication: SourceAuthentication;
	datasets: Readonly<
		Record<
			string,
			{
				definition: Omit<DatasetDefinition, "id">;
				// Its records may carry fields beyond the definition; the dashboard discovers them.
				discoversFields?: boolean;
				createSession: ( context: {
					sourceId: string;
					credential: SourceCredential;
				} ) => DatasetSession;
			}
		>
	>;
};

export type DatasetAdapter = {
	sourceId: string;
	sourceLabel?: string;
	dataset: DatasetDefinition;
	authentication: SourceAuthentication;
	discoversFields?: boolean;
	createSession: ( credential: SourceCredential ) => DatasetSession;
};

export type DatasetBinding = {
	sourceId: string;
	dataset: DatasetDefinition;
	authentication: SourceAuthentication;
	createSession?: () => DatasetSession;
	// Set when the session reads records saved on this device instead of the source: when the newest was saved.
	savedAt?: string;
	onReadSuccess?: () => void;
	onAuthenticationRejected?: () => void;
	onReadFailure?: () => void;
};

export type SourceStatus = "not-required" | "disconnected" | "connecting" | "ready" | "rejected" | "error";

export type SourceConnections = {
	sources: readonly { id: string; label: string; status: SourceStatus }[];
	bindings: ReadonlyMap<string, DatasetBinding>;
	connect: ( sourceId: string, credential: string ) => void;
	disconnect: ( sourceId: string ) => void;
	// Tokens the server keeps for this sign-in. Omitted where nothing can be remembered.
	remembered?: {
		available: boolean;
		sourceIds: ReadonlySet<string>;
		// Saves the token, then connects with it. Anything but "saved" leaves the source as it was.
		remember: ( sourceId: string, token: string ) => Promise<"saved" | "signedOut" | "failed">;
		// Removes the token and disconnects. False when the server could not be asked.
		forget: ( sourceId: string ) => Promise<boolean>;
		// Ensures a memory-only connection cannot leave a stored token behind.
		forgetIfNeeded: ( sourceId: string ) => Promise<boolean>;
	};
};

function object( value: unknown ): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray( value );
}

function nonEmptyString( value: unknown ): value is string {
	return typeof value === "string" && value.trim().length > 0;
}

function isFieldType( value: unknown ): value is FieldType {
	return (
		value === "text" || value === "number" || value === "boolean" || value === "date" || value === "json"
	);
}

function isFilterOperator( value: unknown ): value is FilterOperator {
	return (
		value === "contains" ||
		value === "equals" ||
		value === "startsWith" ||
		value === "greaterThan" ||
		value === "lessThan"
	);
}

function isFieldFormat( value: unknown ): value is FieldFormat {
	return (
		value === "datetime" ||
		value === "epoch-ms" ||
		value === "integer" ||
		value === "decimal" ||
		value === "money" ||
		value === "plain"
	);
}

export function isDatasetField( value: unknown ): value is DatasetField {
	return (
		object( value ) &&
		nonEmptyString( value.id ) &&
		nonEmptyString( value.label ) &&
		isFieldType( value.type ) &&
		( value.format === undefined || isFieldFormat( value.format ) ) &&
		( value.detailOnly === undefined || typeof value.detailOnly === "boolean" ) &&
		( value.defaultVisible === undefined || typeof value.defaultVisible === "boolean" ) &&
		( value.sourceKey === undefined ||
			( typeof value.sourceKey === "string" && value.sourceKey.length <= 160 ) ) &&
		( value.available === undefined || typeof value.available === "boolean" )
	);
}

export function isDatasetDefinition( value: unknown ): value is DatasetDefinition {
	if (
		!object( value ) ||
		!nonEmptyString( value.id ) ||
		!nonEmptyString( value.label ) ||
		!nonEmptyString( value.recordId ) ||
		!Array.isArray( value.fields ) ||
		value.fields.length === 0 ||
		!value.fields.every( isDatasetField ) ||
		!object( value.capabilities )
	) {
		return false;
	}
	const fieldIds     = new Set( value.fields.map( ( field ) => field.id ) );
	const fields       = value.fields as DatasetField[];
	if ( fieldIds.size !== value.fields.length || !fieldIds.has( value.recordId ) ) {
		return false;
	}
	if ( value.money !== undefined ) {
		const money = value.money;
		if (
			!object( money ) ||
			!Array.isArray( money.amountFieldIds ) ||
			money.amountFieldIds.length === 0 ||
			new Set( money.amountFieldIds ).size !== money.amountFieldIds.length ||
			!money.amountFieldIds.every(
				( fieldId ) =>
					typeof fieldId === "string" &&
					fields.some(
						( field ) => field.id === fieldId && ( field.type === "number" || field.type === "text" )
					)
			) ||
			!object( money.direction ) ||
			!nonEmptyString( money.direction.fieldId ) ||
			!nonEmptyString( money.direction.out ) ||
			!nonEmptyString( money.direction.in ) ||
			money.direction.out === money.direction.in ||
			fields.find( ( field ) => field.id === ( money.direction as Record<string, unknown> ).fieldId )
				?.type !== "text" ||
			!nonEmptyString( money.currencyFieldId ) ||
			fields.find( ( field ) => field.id === money.currencyFieldId )?.type !== "text"
		) {
			return false;
		}
	}
	const capabilities = value.capabilities;
	return (
		( capabilities.newestFirstBy === undefined ||
			value.fields.some( ( field ) => field.type === "date" && field.id === capabilities.newestFirstBy ) ) &&
		object( capabilities.filters ) &&
		Object.entries( capabilities.filters ).every(
			( [ fieldId, operators ] ) =>
				fieldIds.has( fieldId ) &&
				Array.isArray( operators ) &&
				operators.length > 0 &&
				operators.every( isFilterOperator )
		) &&
		Array.isArray( capabilities.sorting ) &&
		capabilities.sorting.every( ( fieldId ) => fieldIds.has( fieldId ) ) &&
		typeof capabilities.details === "boolean" &&
		typeof capabilities.pagination === "boolean" &&
		typeof capabilities.refresh === "boolean"
	);
}

export function isFieldValue( value: unknown, type: FieldType ): boolean {
	if ( value === null || value === undefined ) {
		return true;
	}
	switch ( type ) {
		case "text":
			return typeof value === "string";
		case "number":
			return typeof value === "number" && Number.isFinite( value );
		case "boolean":
			return typeof value === "boolean";
		case "date":
			return ( typeof value === "string" && value.length > 0 ) || typeof value === "number";
		case "json":
			return true;
	}
}

export function isDatasetRecord( value: unknown, dataset: DatasetDefinition ): value is DatasetRecord {
	if ( !object( value ) ) {
		return false;
	}
	const identity = value[ dataset.recordId ];
	if ( !( nonEmptyString( identity ) || ( typeof identity === "number" && Number.isSafeInteger( identity ) ) ) ) {
		return false;
	}
	return dataset.fields.every( ( field ) => isFieldValue( value[ field.id ], field.type ) );
}

export function isDatasetPage( value: unknown, dataset: DatasetDefinition ): value is DatasetPage {
	return (
		object( value ) &&
		Array.isArray( value.records ) &&
		value.records.every( ( record ) => isDatasetRecord( record, dataset ) ) &&
		new Set( value.records.map( ( record ) => String( ( record as Record<string, unknown> )[ dataset.recordId ] ) ) )
			.size === value.records.length &&
		( value.nextCursor === null || typeof value.nextCursor === "string" ) &&
		( value.options === undefined ||
			( object( value.options ) &&
				Object.entries( value.options ).every(
					( [ fieldId, options ] ) =>
						Object.hasOwn( dataset.capabilities.filters, fieldId ) &&
						Array.isArray( options ) &&
						options.every(
							( option ) =>
								object( option ) &&
								typeof option.value === "string" &&
								typeof option.label === "string"
						)
				) ) ) &&
		( value.partial === undefined || typeof value.partial === "boolean" ) &&
		( value.fetchedAt === undefined || typeof value.fetchedAt === "string" )
	);
}

export function isDatasetFilter( value: unknown ): value is DatasetFilter {
	return (
		object( value ) &&
		nonEmptyString( value.fieldId ) &&
		isFilterOperator( value.operator ) &&
		typeof value.value === "string"
	);
}

export function isDatasetSort( value: unknown ): value is DatasetSort {
	return (
		object( value ) &&
		nonEmptyString( value.fieldId ) &&
		( value.direction === "ascending" || value.direction === "descending" )
	);
}
