import type { DatasetRecord } from "@/lib/datasets/contracts";
import { matchesConditions } from "@/lib/dashboard/preFilters";
import { withSign } from "@/lib/review/negativeWhen";
import { parseNumbers, type ParsedNumber } from "@/lib/review/numberParser";
import { matchLookupSuggestion } from "@/lib/review/smartLookup";
import type { LookupDefinition, LookupSuggestionRule, LookupSuggestionSettings } from "@/lib/review/types";
import {
	tupleKey,
	hashHex,
	lookupOptions,
	lookupFor,
	MAX_LOOKUP_VALUE_LENGTH,
	MAX_LOOKUP_VALUES,
	parseTupleKey,
	optionForStoredId,
	storedValueIsValid,
	isDateValue,
	type ReviewState,
	type ReviewField,
	type ReviewValue,
	type ReviewStatus,
} from "@/lib/review/state";
export * from "@/lib/review/state";
export type ReviewResolution = {
	value: ReviewValue;
	status: ReviewStatus;
	term?: string;
	candidates?: string[];
	fingerprint?: string;
	// Every number the parser found, kept after a pick so the user can change it.
	numbers?: ParsedNumber[];
	// The saved number before any sign rule, so the picker can tell 10 from -10.
	picked?: number;
	// Set when a Negative when rule signed the value: true when the record matched.
	negative?: boolean;
};

type Resolve = (
	state: ReviewState,
	field: ReviewField,
	recordId: string,
	record: DatasetRecord
) => ReviewResolution;
// What Smart Lookup and a number parser read from a text field. A saved
// review value wins over the record, and JSON reads as its text.
export function sourceValue(
	state: ReviewState,
	datasetId: string,
	recordId: string,
	record: Record<string, unknown>,
	sourceId: string
): unknown {
	const source = state.annotations[ tupleKey( datasetId, recordId, sourceId ) ]?.value ?? record[ sourceId ];
	return typeof source === "object" && source !== null ? JSON.stringify( source ) : ( source ?? "" );
}

// The numbers a parsed Number field can take for one record, in source order.
export function parsedNumbersFor(
	state: ReviewState,
	field: ReviewField,
	recordId: string,
	record: Record<string, unknown>
): ParsedNumber[] | undefined {
	if ( !field.parseFrom ) {
		return undefined;
	}
	const source = sourceValue( state, field.datasetId, recordId, record, field.parseFrom );
	if ( typeof source === "number" ) {
		return Number.isFinite( source )
			? [ { value: source, text: String( source ), before: "", after: "" } ]
			: [];
	}
	return parseNumbers( String( source ) );
}

// The record a resolution is for, and how to read the other fields a sign rule tests.
type Target = {
	state: ReviewState;
	field: ReviewField;
	recordId: string;
	record: DatasetRecord;
	resolve: Resolve;
};

// A source field reads as the table filters read it; a review field as its shown value.
function _ruleValue( { state, field, recordId, record, resolve }: Target, fieldId: string ) {
	const reviewField = state.fields.find(
		( item ) => item.datasetId === field.datasetId && item.id === fieldId
	);
	if ( reviewField ) {
		return resolve( state, reviewField, recordId, record ).value;
	}
	const value       = record[ fieldId ];
	return typeof value === "object" && value !== null ? JSON.stringify( value ) : value;
}

function _signed( resolution: ReviewResolution, target: Target ): ReviewResolution {
	const conditions = target.field.negativeWhen;
	if ( !conditions || typeof resolution.value !== "number" ) {
		return resolution;
	}
	const negative   = matchesConditions( conditions, ( fieldId ) => _ruleValue( target, fieldId ) );
	return { ...resolution, value: withSign( resolution.value, negative ), negative };
}

// 1-based position of the saved number among the numbers found; 0 when the value
// was typed rather than picked. It compares the number as saved, because a sign
// rule can show 10 and -10 as the same value.
export function numberPosition( resolution: ReviewResolution & { numbers: ParsedNumber[] } ) {
	if ( resolution.status === "parsed" ) {
		return 1;
	}
	const saved = resolution.picked ?? resolution.value;
	return resolution.numbers.findIndex( ( number ) => number.value === saved ) + 1;
}

// A typed number stays as typed; a picked one follows the sign rule.
function _saved(
	target: Target,
	override: ReviewState["annotations"][string],
	numbers: ParsedNumber[] | undefined
): ReviewResolution {
	const saved = {
		value: visibleValue( target.field, override.value, target.state.lookups ),
		status: override.status,
		...( numbers ? { numbers } : {} ),
		...( numbers && typeof override.value === "number" ? { picked: override.value } : {} ),
	};
	return override.status === "confirmed" && numbers ? _signed( saved, target ) : saved;
}

// What a record shows for one review field, worked out from the saved review state.
export function resolveReview(
	state: ReviewState,
	field: ReviewField,
	recordId: string,
	record: DatasetRecord,
	// Reads the other review fields a Negative when rule tests; the cached resolver passes itself.
	resolve: Resolve = resolveReview
): ReviewResolution {
	const currentField = state.fields.find(
		( item ) => item.id === field.id && item.datasetId === field.datasetId
	);
	if ( !currentField ) {
		return { value: null, status: "none" };
	}
	const key          = tupleKey( currentField.datasetId, recordId, currentField.id );
	const override     = state.annotations[ key ];
	const numbers      = parsedNumbersFor( state, currentField, recordId, record );
	const target       = { state, field: currentField, recordId, record, resolve };
	if ( override ) {
		return _saved( target, override, numbers );
	}
	if ( numbers ) {
		return numbers.length
			? _signed( { value: numbers[ 0 ].value, status: "parsed", numbers }, target )
			: { value: null, status: "none", numbers };
	}
	if ( currentField.type !== "lookup" || !currentField.lookupId ) {
		return { value: null, status: "none" };
	}
	return _resolveLookup( state, currentField, currentField.lookupId, key, recordId, record );
}

const NO_RULES: LookupSuggestionRule[] = [];

// The settings a field matches with: its own, or its list's rules with its own sources and switch.
export function effectiveSuggestionSettings(
	state: ReviewState,
	field: ReviewField,
	lookupId: string
): LookupSuggestionSettings {
	const settings = field.settings ?? { lookupId, enabled: false, sourceFieldIds: [], rules: NO_RULES };
	if ( settings.rulesFrom !== "list" ) {
		return settings;
	}
	return { ...settings, rules: lookupFor( state.lookups, lookupId )?.rules ?? NO_RULES };
}

function _resolveLookup(
	state: ReviewState,
	field: ReviewField,
	lookupId: string,
	key: string,
	recordId: string,
	record: DatasetRecord
): ReviewResolution {
	const settings    = effectiveSuggestionSettings( state, field, lookupId );
	const sources     = Object.fromEntries(
		settings.sourceFieldIds.map( ( id ) => [ id, sourceValue( state, field.datasetId, recordId, record, id ) ] )
	);
	const match       = matchLookupSuggestion( sources, settings );
	const fingerprint = compactFingerprint( match.fingerprint );
	if ( state.dismissals[ key ] === fingerprint ) {
		return { value: null, status: "dismissed", fingerprint };
	}
	if ( match.kind === "multiple" ) {
		return {
			value: null,
			status: "conflict",
			term: match.terms.join( ", " ),
			candidates: match.optionIds.flatMap( ( optionId ) => {
				const option = optionForStoredId( state.lookups, settings.lookupId, optionId );
				return option ? [ option.label ] : [];
			} ),
			fingerprint,
		};
	}
	if ( match.kind === "single" ) {
		const option = optionForStoredId( state.lookups, lookupId, match.optionId );
		return option
			? { value: option.label, status: "suggested", term: match.term, fingerprint }
			: { value: null, status: "none", fingerprint };
	}
	return { value: null, status: "none", fingerprint };
}

// Every edit, restore and server adoption replaces the state object, so one cache
// per state object is always current. Records are keyed by identity: a reload
// brings new record objects and misses.
export function createCachedResolver( compute: typeof resolveReview = resolveReview ) {
	let cachedState: ReviewState | null                                 = null;
	let byRecord: WeakMap<DatasetRecord, Map<string, ReviewResolution>> = new WeakMap();
	// Passes itself to `compute`, so the review fields a sign rule reads are cached too.
	const resolve: Resolve                                              = ( state, field, recordId, record ) => {
		if ( state !== cachedState ) {
			cachedState = state;
			byRecord    = new WeakMap();
		}
		const entries    = byRecord.get( record ) ?? new Map<string, ReviewResolution>();
		byRecord.set( record, entries );
		const entryKey   = `${ recordId }\u0000${ field.datasetId }\u0000${ field.id }`;
		const hit        = entries.get( entryKey );
		if ( hit ) {
			return hit;
		}
		const resolution = compute( state, field, recordId, record, resolve );
		entries.set( entryKey, resolution );
		return resolution;
	};
	return resolve;
}

export function recordIdsWithReviewData( state: ReviewState, datasetId: string ) {
	const recordIds = new Set<string>();
	const addKey    = ( key: string ) => {
		const tuple = parseTupleKey( key );
		if ( tuple?.[ 0 ] === datasetId && tuple[ 1 ].trim() ) {
			recordIds.add( tuple[ 1 ] );
		}
	};
	Object.keys( state.annotations ).forEach( addKey );
	Object.keys( state.dismissals ).forEach( addKey );
	Object.keys( state.recordStatuses ).forEach( addKey );
	return recordIds;
}

export function compactFingerprint( fingerprint: string ) {
	return `match-${ hashHex( fingerprint ) }`;
}

export function lookupValueError( lookup: LookupDefinition, values: string[] ) {
	if ( values.length === 0 ) {
		return "valueRequired";
	}
	if ( values.some( ( value ) => value.length > MAX_LOOKUP_VALUE_LENGTH ) ) {
		return "valueLength";
	}
	if ( lookup.values.length + values.length > MAX_LOOKUP_VALUES ) {
		return "valueLimit";
	}
	const labels = [ ...lookup.values, ...values ].map( ( value ) => value.toLocaleLowerCase() );
	return new Set( labels ).size < labels.length ? "valueDuplicate" : null;
}

function optionForValue( lookups: LookupDefinition[], lookupId: string, value: string ) {
	return lookupOptions( lookupFor( lookups, lookupId ) ?? { id: lookupId, name: "", values: [] } ).find(
		( option ) => option.id === value || option.label === value
	);
}

export function keyForField( key: string, field: ReviewField ) {
	const tuple = parseTupleKey( key );
	return tuple?.[ 0 ] === field.datasetId && tuple[ 2 ] === field.id;
}

export function sameReviewValue( first: ReviewValue, second: ReviewValue ) {
	return (
		first === second ||
		( Array.isArray( first ) &&
			Array.isArray( second ) &&
			first.length === second.length &&
			first.every( ( value, index ) => value === second[ index ] ) )
	);
}

export function visibleValue(
	field: ReviewField,
	value: ReviewValue,
	lookups: LookupDefinition[]
): ReviewValue {
	if ( value === null ) {
		return null;
	}
	if ( field.type === "lookup" && field.lookupId && typeof value === "string" ) {
		return optionForStoredId( lookups, field.lookupId, value )?.label ?? null;
	}
	if ( field.type === "multiple" && field.lookupId && Array.isArray( value ) ) {
		return value.flatMap( ( id ) => {
			const option = optionForStoredId( lookups, field.lookupId!, id );
			return option ? [ option.label ] : [];
		} );
	}
	return value;
}

export function normalizeForStorage(
	field: ReviewField,
	value: ReviewValue,
	lookups: LookupDefinition[]
): ReviewValue | undefined {
	if ( value === null ) {
		return null;
	}
	switch ( field.type ) {
		case "lookup": {
			if ( typeof value !== "string" ) {
				return undefined;
			}
			if ( field.lookupId ) {
				return optionForValue( lookups, field.lookupId, value )?.id;
			}
			return field.options?.includes( value ) ? value : undefined;
		}
		case "multiple": {
			if (
				!Array.isArray( value ) ||
				!value.every( ( item ) => typeof item === "string" ) ||
				new Set( value ).size !== value.length
			) {
				return undefined;
			}
			if ( !field.lookupId ) {
				return storedValueIsValid( field, value, lookups ) ? value : undefined;
			}
			const options = value.map( ( item ) => optionForValue( lookups, field.lookupId!, item ) );
			return options.every( Boolean ) ? options.map( ( option ) => option!.id ) : undefined;
		}
		case "text":
			return typeof value === "string" && value.length <= 2000 ? value : undefined;
		case "number":
			return typeof value === "number" && Number.isFinite( value ) ? value : undefined;
		case "boolean":
			return typeof value === "boolean" ? value : undefined;
		case "date":
			return isDateValue( value ) ? value : undefined;
	}
}
