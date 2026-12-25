import type { DatasetDefinition } from "@/lib/datasets/contracts";
import type { PreFilterCondition } from "@/lib/dashboard/preFilters";
import type {
	LookupDefinition,
	LookupOption,
	LookupSuggestionRule,
	LookupSuggestionSettings,
} from "@/lib/review/types";
import { copyConditions, negativeRuleFields, validNegativeWhen } from "./negativeWhen";

const REVIEW_STATE_VERSION           = 1;
const REVIEW_FIELD_PREFIX            = "review-";
const MAX_FIELD_LABEL_LENGTH         = 100;
export const MAX_LOOKUP_NAME_LENGTH  = 40;
const MAX_LOOKUP_VALUES              = 30;
export const MAX_LOOKUP_VALUE_LENGTH = 40;
export const MAX_USER_LOOKUPS        = 12;
export { MAX_LOOKUP_VALUES };
const MAX_OWN_OPTIONS                = 20;
export const REVIEW_STATUS_KEY       = "review-status";

export type ReviewField = {
	id: string;
	datasetId: string;
	label: string;
	type: "lookup" | "multiple" | "text" | "number" | "boolean" | "date";
	lookupId?: string;
	options?: string[];
	numberPrefix?: string;
	// A number field with a parser takes the first number found in this text field,
	// or the value of this number field.
	parseFrom?: string;
	// With a parser, the value is made negative when every condition matches.
	negativeWhen?: PreFilterCondition[];
	settings?: LookupSuggestionSettings;
};

export type ReviewValue        = string | string[] | number | boolean | null;
export type ReviewStatus       =
	"none" | "manual" | "parsed" | "suggested" | "conflict" | "confirmed" | "dismissed";
export type RecordReviewStatus = "needs-review" | "reviewed";

type StoredAnnotation = { value: ReviewValue; status: "manual" | "confirmed" };

// Dataset-independent checks also apply to the portion hidden on this device.
export type HiddenReview = Pick<ReviewState, "fields" | "annotations" | "dismissals" | "recordStatuses">;

export type ReviewState = {
	version: typeof REVIEW_STATE_VERSION;
	revision: number;
	lookups: LookupDefinition[];
	fields: ReviewField[];
	annotations: Record<string, StoredAnnotation>;
	dismissals: Record<string, string>;
	recordStatuses: Record<string, RecordReviewStatus>;
	hidden?: HiddenReview;
};

export function emptyState(): ReviewState {
	return {
		version: REVIEW_STATE_VERSION,
		revision: 0,
		lookups: [],
		fields: [],
		annotations: {},
		dismissals: {},
		recordStatuses: {},
	};
}

function isObject( value: unknown ): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray( value );
}

function isNonEmptyString( value: unknown ): value is string {
	return typeof value === "string" && value.trim().length > 0;
}

export function tupleKey( datasetId: string, recordId: string, fieldId: string ) {
	return JSON.stringify( [ datasetId, recordId, fieldId ] );
}

export function hashHex( value: string ) {
	let first  = 2166136261;
	let second = 5381;
	for ( const character of value ) {
		const point = character.codePointAt( 0 )!;
		first       = Math.imul( first ^ point, 16777619 ) >>> 0;
		second      = ( Math.imul( second, 33 ) ^ point ) >>> 0;
	}
	return `${ first.toString( 16 ).padStart( 8, "0" ) }${ second.toString( 16 ).padStart( 8, "0" ) }`;
}

export function optionIdFor( lookupId: string, label: string ) {
	return `option-${ hashHex( `${ lookupId }\u0000${ label }` ) }`;
}

export function lookupOptions( lookup: LookupDefinition ): LookupOption[] {
	return lookup.values.map( ( label ) => ( { id: optionIdFor( lookup.id, label ), label } ) );
}

export function lookupFor( lookups: LookupDefinition[], lookupId: string ) {
	return lookups.find( ( lookup ) => lookup.id === lookupId );
}
export function isDateValue( value: unknown ): value is string {
	if ( typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test( value ) ) {
		return false;
	}
	const date = new Date( `${ value }T00:00:00.000Z` );
	return Number.isFinite( date.getTime() ) && date.toISOString().slice( 0, 10 ) === value;
}

export function validateLookupList( value: unknown ): value is LookupDefinition {
	if (
		!isObject( value ) ||
		Object.keys( value ).some( ( key ) => ![ "id", "name", "values", "rules" ].includes( key ) ) ||
		!isNonEmptyString( value.id ) ||
		!value.id.startsWith( "lookup-" ) ||
		!isNonEmptyString( value.name ) ||
		value.name.length > MAX_LOOKUP_NAME_LENGTH ||
		!Array.isArray( value.values ) ||
		value.values.length > MAX_LOOKUP_VALUES ||
		!value.values.every(
			( item ) =>
				typeof item === "string" && item.trim().length > 0 && item.length <= MAX_LOOKUP_VALUE_LENGTH
		)
	) {
		return false;
	}
	const values = value.values as string[];
	if ( new Set( values.map( ( item ) => item.toLocaleLowerCase() ) ).size !== values.length ) {
		return false;
	}
	return value.rules === undefined || _validRules( value.rules, value as LookupDefinition );
}

// One rule per option of the list, each with up to 100 keywords of up to 100 characters.
function _validRules( rules: unknown, lookup: LookupDefinition ) {
	const options   = new Set( lookupOptions( lookup ).map( ( option ) => option.id ) );
	if ( !Array.isArray( rules ) || rules.length > options.size ) {
		return false;
	}
	const ruleIds   = new Set<string>();
	const optionIds = new Set<string>();
	for ( const rule of rules ) {
		if (
			!isObject( rule ) ||
			Object.keys( rule ).some( ( key ) => ![ "id", "optionId", "keywords", "match" ].includes( key ) ) ||
			!isNonEmptyString( rule.id ) ||
			typeof rule.optionId !== "string" ||
			!options.has( rule.optionId ) ||
			rule.match !== "contains" ||
			!Array.isArray( rule.keywords ) ||
			rule.keywords.length > 100 ||
			!rule.keywords.every(
				( keyword ) => typeof keyword === "string" && keyword.trim().length > 0 && keyword.length <= 100
			)
		) {
			return false;
		}
		if ( ruleIds.has( rule.id ) || optionIds.has( rule.optionId ) ) {
			return false;
		}
		ruleIds.add( rule.id );
		optionIds.add( rule.optionId );
	}
	return true;
}

function validateSettings(
	field: ReviewField,
	dataset: DatasetDefinition | undefined,
	lookups: LookupDefinition[],
	fields: ReviewField[]
) {
	const settings  = field.settings;
	if ( settings === undefined ) {
		return true;
	}
	if (
		field.type !== "lookup" ||
		!isObject( settings ) ||
		Object.keys( settings ).some(
			( key ) => ![ "lookupId", "enabled", "sourceFieldIds", "rules", "rulesFrom" ].includes( key )
		) ||
		!field.lookupId ||
		settings.lookupId !== field.lookupId ||
		!lookupFor( lookups, settings.lookupId ) ||
		typeof settings.enabled !== "boolean" ||
		!Array.isArray( settings.sourceFieldIds ) ||
		!Array.isArray( settings.rules ) ||
		( settings.rulesFrom !== undefined &&
			settings.rulesFrom !== "list" &&
			settings.rulesFrom !== "field" ) ||
		// A field on its list's rules keeps none of its own.
		( settings.rulesFrom === "list" && settings.rules.length > 0 )
	) {
		return false;
	}
	const sourceIds = dataset && new Set( textSourceIds( dataset, fields ) );
	if (
		new Set( settings.sourceFieldIds ).size !== settings.sourceFieldIds.length ||
		settings.sourceFieldIds.some( ( id ) => !isNonEmptyString( id ) || ( sourceIds && !sourceIds.has( id ) ) )
	) {
		return false;
	}
	return _validRules( settings.rules, lookupFor( lookups, settings.lookupId )! );
}

export function validateField(
	value: unknown,
	datasets: DatasetDefinition[] | undefined,
	lookups: LookupDefinition[],
	fields: ReviewField[]
): value is ReviewField {
	if (
		!isObject( value ) ||
		Object.keys( value ).some(
			( key ) =>
				![
					"id",
					"datasetId",
					"label",
					"type",
					"lookupId",
					"options",
					"numberPrefix",
					"parseFrom",
					"negativeWhen",
					"settings",
				].includes( key )
		) ||
		!isNonEmptyString( value.id ) ||
		!value.id.startsWith( REVIEW_FIELD_PREFIX ) ||
		value.id.length > 120 ||
		!isNonEmptyString( value.datasetId ) ||
		!isNonEmptyString( value.label ) ||
		value.label.trim().length > MAX_FIELD_LABEL_LENGTH ||
		![ "lookup", "multiple", "text", "number", "boolean", "date" ].includes( String( value.type ) )
	) {
		return false;
	}
	const field   = value as ReviewField;
	const dataset = datasets?.find( ( item ) => item.id === field.datasetId );
	const choice  = field.type === "lookup" || field.type === "multiple";
	if (
		( datasets && !dataset ) ||
		dataset?.fields.some( ( item ) => item.id === field.id ) ||
		( field.type === "lookup" && !field.lookupId && !field.options ) ||
		( field.lookupId !== undefined && ( !choice || !lookupFor( lookups, field.lookupId ) ) ) ||
		( field.options !== undefined && ( !choice || !!field.lookupId || !validOwnOptions( field.options ) ) ) ||
		( field.numberPrefix !== undefined &&
			( field.type !== "number" ||
				typeof field.numberPrefix !== "string" ||
				field.numberPrefix.length > 20 ) ) ||
		( field.parseFrom !== undefined && !_validParseSource( field, dataset, fields ) ) ||
		( field.negativeWhen !== undefined &&
			!validNegativeWhen(
				field,
				fields,
				dataset && negativeRuleFields( dataset.id, dataset.fields, fields, field.id, lookups )
			) ) ||
		!validateSettings( field, dataset, lookups, fields )
	) {
		return false;
	}
	return true;
}

// Text fields that Smart Lookup matches against and a number parser reads.
export function textSourceIds( dataset: DatasetDefinition, fields: ReviewField[] ) {
	return [
		...dataset.fields.filter( ( source ) => source.type === "text" || source.type === "json" ),
		...fields.filter( ( source ) => source?.datasetId === dataset.id && source.type === "text" ),
	].map( ( source ) => source.id );
}

// What a number parser reads: the text sources, plus source number fields copied as they are.
export function parseSourceIds( dataset: DatasetDefinition, fields: ReviewField[] ) {
	return [
		...textSourceIds( dataset, fields ),
		...dataset.fields.filter( ( source ) => source.type === "number" ).map( ( source ) => source.id ),
	];
}

function _validParseSource(
	field: ReviewField,
	dataset: DatasetDefinition | undefined,
	fields: ReviewField[]
) {
	return (
		field.type === "number" &&
		isNonEmptyString( field.parseFrom ) &&
		( !dataset || parseSourceIds( dataset, fields ).includes( field.parseFrom ) )
	);
}

function validOwnOptions( options: unknown ): options is string[] {
	return (
		Array.isArray( options ) &&
		options.length > 0 &&
		options.length <= MAX_OWN_OPTIONS &&
		options.every(
			( item ) => isNonEmptyString( item ) && item.trim() === item && item.length <= MAX_LOOKUP_VALUE_LENGTH
		) &&
		new Set( options.map( ( item ) => item.toLocaleLowerCase() ) ).size === options.length
	);
}

function validFields(
	fields: unknown,
	datasets: DatasetDefinition[] | undefined,
	lookups: LookupDefinition[]
): fields is ReviewField[] {
	if ( !Array.isArray( fields ) ) {
		return false;
	}
	const ids    = new Set<string>();
	const labels = new Set<string>();
	for ( const field of fields ) {
		if ( !validateField( field, datasets, lookups, fields ) ) {
			return false;
		}
		const id    = `${ field.datasetId }\u0000${ field.id }`;
		const label = `${ field.datasetId }\u0000${ field.label.trim().toLocaleLowerCase() }`;
		if ( ids.has( id ) || labels.has( label ) ) {
			return false;
		}
		ids.add( id );
		labels.add( label );
	}
	return true;
}

export function storedValueIsValid(
	field: ReviewField,
	value: unknown,
	lookups: LookupDefinition[]
): value is ReviewValue {
	if ( value === null ) {
		return true;
	}
	switch ( field.type ) {
		case "lookup":
			return (
				typeof value === "string" &&
				( field.lookupId
					? !!optionForStoredId( lookups, field.lookupId, value )
					: !!field.options?.includes( value ) )
			);
		case "multiple":
			return (
				Array.isArray( value ) &&
				value.every(
					( item ) =>
						typeof item === "string" &&
						( field.lookupId
							? !!optionForStoredId( lookups, field.lookupId, item )
							: !field.options || field.options.includes( item ) )
				) &&
				new Set( value ).size === value.length
			);
		case "text":
			return typeof value === "string" && value.length <= 2000;
		case "number":
			return typeof value === "number" && Number.isFinite( value );
		case "boolean":
			return typeof value === "boolean";
		case "date":
			return isDateValue( value );
	}
}

export function optionForStoredId( lookups: LookupDefinition[], lookupId: string, optionId: string ) {
	return lookupOptions( lookupFor( lookups, lookupId ) ?? { id: lookupId, name: "", values: [] } ).find(
		( option ) => option.id === optionId
	);
}

export function cleanField( field: ReviewField ): ReviewField {
	return {
		id: field.id,
		datasetId: field.datasetId,
		label: field.label.trim(),
		type: field.type,
		...( field.lookupId ? { lookupId: field.lookupId } : {} ),
		...( field.options ? { options: [ ...field.options ] } : {} ),
		...( field.numberPrefix ? { numberPrefix: field.numberPrefix } : {} ),
		...( field.parseFrom ? { parseFrom: field.parseFrom } : {} ),
		...( field.negativeWhen ? { negativeWhen: copyConditions( field.negativeWhen ) } : {} ),
		...( field.settings
			? {
					settings: {
						lookupId: field.settings.lookupId,
						enabled: field.settings.enabled,
						sourceFieldIds: [ ...field.settings.sourceFieldIds ],
						rules: copyRules( field.settings.rules ),
						...( field.settings.rulesFrom ? { rulesFrom: field.settings.rulesFrom } : {} ),
					},
				}
			: {} ),
	};
}

export function copyRules( rules: LookupSuggestionRule[] ): LookupSuggestionRule[] {
	return rules.map( ( rule ) => ( {
		id: rule.id,
		optionId: rule.optionId,
		keywords: [ ...rule.keywords ],
		match: rule.match,
	} ) );
}

// A list without rules is written as before, so older builds can still read it.
function _copyLookup( lookup: LookupDefinition ): LookupDefinition {
	return {
		id: lookup.id,
		name: lookup.name,
		values: [ ...lookup.values ],
		...( lookup.rules?.length ? { rules: copyRules( lookup.rules ) } : {} ),
	};
}

export function serializeState( state: ReviewState ) {
	const hidden = state.hidden;
	return JSON.stringify( {
		version: REVIEW_STATE_VERSION,
		revision: state.revision,
		lookups: state.lookups.map( _copyLookup ),
		fields: [ ...state.fields.map( cleanField ), ...( hidden?.fields ?? [] ) ],
		annotations: {
			...Object.fromEntries(
				Object.entries( state.annotations ).map( ( [ key, annotation ] ) => [
					key,
					{ value: annotation.value, status: annotation.status },
				] )
			),
			...hidden?.annotations,
		},
		dismissals: { ...state.dismissals, ...hidden?.dismissals },
		recordStatuses: { ...state.recordStatuses, ...hidden?.recordStatuses },
	} );
}

function _splitEntries<T>(
	entries: Record<string, T>,
	known: Set<string>
): [Record<string, T>, Record<string, T>] {
	const visible: Record<string, T> = {};
	const hidden: Record<string, T>  = {};
	for ( const [ key, value ] of Object.entries( entries ) ) {
		const target  = known.has( parseTupleKey( key )![ 0 ] ) ? visible : hidden;
		target[ key ] = value;
	}
	return [ visible, hidden ];
}

export function parseTupleKey( key: string ) {
	try {
		const value: unknown = JSON.parse( key );
		if ( Array.isArray( value ) && value.length === 3 && value.every( ( part ) => typeof part === "string" ) ) {
			return value as [string, string, string];
		}
	} catch {
		return null;
	}
	return null;
}

export function restoreState( raw: string, datasets: DatasetDefinition[] ): ReviewState {
	const state                              = parseReviewDocument( JSON.parse( raw ) );
	const known                              = new Set( datasets.map( ( dataset ) => dataset.id ) );
	const fields                             = state.fields.filter( ( field ) => known.has( field.datasetId ) );
	if ( !fields.every( ( field ) => validateField( field, datasets, state.lookups, fields ) ) ) {
		throw new Error( "Saved dashboard review data is invalid." );
	}
	const [ annotations, hiddenAnnotations ] = _splitEntries( state.annotations, known );
	const [ dismissals, hiddenDismissals ]   = _splitEntries( state.dismissals, known );
	const [ recordStatuses, hiddenStatuses ] = _splitEntries( state.recordStatuses, known );
	return {
		...state,
		fields,
		annotations,
		dismissals,
		recordStatuses,
		hidden: {
			fields: state.fields.filter( ( field ) => !known.has( field.datasetId ) ),
			annotations: hiddenAnnotations,
			dismissals: hiddenDismissals,
			recordStatuses: hiddenStatuses,
		},
	};
}

// Without a dataset catalogue, validate the document and all internal references.
// The browser also checks source-column references against the datasets it has.
export function parseReviewDocument( value: unknown, datasets?: DatasetDefinition[] ): ReviewState {
	if (
		!isObject( value ) ||
		value.version !== REVIEW_STATE_VERSION ||
		typeof value.revision !== "number" ||
		!Number.isSafeInteger( value.revision ) ||
		value.revision < 0 ||
		Object.keys( value ).some(
			( key ) =>
				![
					"version",
					"revision",
					"lookups",
					"fields",
					"annotations",
					"dismissals",
					"recordStatuses",
				].includes( key )
		) ||
		!Array.isArray( value.lookups ) ||
		!value.lookups.every( validateLookupList ) ||
		new Set( value.lookups.map( ( lookup ) => lookup.id ) ).size !== value.lookups.length ||
		new Set( value.lookups.map( ( lookup ) => lookup.name.trim().toLocaleLowerCase() ) ).size !==
			value.lookups.length ||
		!validFields( value.fields, datasets, value.lookups ) ||
		!isObject( value.annotations ) ||
		!isObject( value.dismissals ) ||
		( value.recordStatuses !== undefined && !isObject( value.recordStatuses ) )
	) {
		throw new Error( "Saved dashboard review data is invalid." );
	}
	const fields                                        = value.fields as ReviewField[];
	const annotations: ReviewState["annotations"]       = {};
	for ( const [ key, rawAnnotation ] of Object.entries( value.annotations ) ) {
		const tuple                    = parseTupleKey( key );
		if (
			!tuple ||
			!tuple.every( isNonEmptyString ) ||
			!isObject( rawAnnotation ) ||
			Object.keys( rawAnnotation ).some( ( name ) => ![ "value", "status" ].includes( name ) ) ||
			( rawAnnotation.status !== "manual" && rawAnnotation.status !== "confirmed" )
		) {
			throw new Error( "Saved dashboard annotations are invalid." );
		}
		const [ datasetId, , fieldId ] = tuple;
		const field                    = fields.find( ( item ) => item.datasetId === datasetId && item.id === fieldId );
		if ( !field || !storedValueIsValid( field, rawAnnotation.value, value.lookups ) ) {
			throw new Error( "Saved dashboard annotations refer to missing fields." );
		}
		annotations[ key ]             = { value: rawAnnotation.value, status: rawAnnotation.status };
	}
	const dismissals: ReviewState["dismissals"]         = {};
	for ( const [ key, fingerprint ] of Object.entries( value.dismissals ) ) {
		const tuple                    = parseTupleKey( key );
		if (
			!tuple ||
			!tuple.every( isNonEmptyString ) ||
			typeof fingerprint !== "string" ||
			!/^match-[a-f0-9]{16}$/.test( fingerprint )
		) {
			throw new Error( "Saved dashboard suggestion dismissals are invalid." );
		}
		const [ datasetId, , fieldId ] = tuple;
		if (
			!fields.some(
				( field ) => field.datasetId === datasetId && field.id === fieldId && field.type === "lookup"
			)
		) {
			throw new Error( "Saved dashboard dismissals refer to missing fields." );
		}
		dismissals[ key ]              = fingerprint;
	}
	const recordStatuses: ReviewState["recordStatuses"] = {};
	for ( const [ key, status ] of Object.entries( value.recordStatuses ?? {} ) ) {
		const tuple           = parseTupleKey( key );
		if (
			!tuple ||
			!isNonEmptyString( tuple[ 1 ] ) ||
			tuple[ 2 ] !== REVIEW_STATUS_KEY ||
			!isNonEmptyString( tuple[ 0 ] ) ||
			( datasets && !datasets.some( ( dataset ) => dataset.id === tuple[ 0 ] ) ) ||
			( status !== "needs-review" && status !== "reviewed" )
		) {
			throw new Error( "Saved dashboard review statuses are invalid." );
		}
		recordStatuses[ key ] = status;
	}
	return {
		version: REVIEW_STATE_VERSION,
		revision: value.revision,
		lookups: ( value.lookups as LookupDefinition[] ).map( _copyLookup ),
		fields: fields.map( cleanField ),
		annotations,
		dismissals,
		recordStatuses,
	};
}
