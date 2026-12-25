import type { DatasetDefinition } from "@/lib/datasets/contracts";
import type { LookupDefinition, LookupSuggestionRule } from "@/lib/review/types";
import { MAX_RULE_KEYWORDS, normalizeMatchText } from "@/lib/review/smartLookup";
import {
	cleanField,
	validateField,
	storedValueIsValid,
	keyForField,
	optionIdFor,
	parseTupleKey,
	validateLookupList,
	type HiddenReview,
	type ReviewField,
	type ReviewState,
	lookupFor,
	lookupOptions,
} from "./reviewState";

export type AddLookupKeywordError =
	| "staleField"
	| "staleLookup"
	| "missingOption"
	| "smartLookupDisabled"
	| "noSourceFields"
	| "invalidRules"
	| "keywordEmpty"
	| "keywordLong"
	| "keywordNoLettersOrNumbers"
	| "keywordLimit"
	| "keywordOwnedByOtherValue";

export type AddLookupKeywordPreview = {
	keyword: string;
	normalizedKeyword: string;
	optionId: string;
	target: "list" | "field";
	owners: Array<{ optionId: string; label: string }>;
	requiresMove: boolean;
	duplicate: boolean;
};

export type AddLookupKeywordPreviewResult = { error: AddLookupKeywordError } | AddLookupKeywordPreview;

function _sameSnapshot( current: unknown, opened: unknown ) {
	return current === opened || JSON.stringify( current ) === JSON.stringify( opened );
}

function _newRuleId( rules: LookupSuggestionRule[], optionId: string ) {
	const base    = `rule-${ optionId }`;
	let candidate = base;
	let suffix    = 2;
	while ( rules.some( ( rule ) => rule.id === candidate ) ) {
		candidate = `${ base }-${ suffix }`;
		suffix   += 1;
	}
	return candidate;
}

export function previewAddLookupKeyword(
	state: ReviewState,
	openedField: ReviewField,
	openedLookup: LookupDefinition,
	optionLabel: string,
	keyword: string
): AddLookupKeywordPreviewResult {
	const field             = state.fields.find(
		( item ) => item.id === openedField.id && item.datasetId === openedField.datasetId
	);
	if ( !field || !_sameSnapshot( field, openedField ) ) {
		return { error: "staleField" };
	}
	if ( field.type !== "lookup" || !field.lookupId || field.lookupId !== openedLookup.id ) {
		return { error: "staleField" };
	}
	const lookup            = lookupFor( state.lookups, field.lookupId );
	if ( !lookup || !_sameSnapshot( lookup, openedLookup ) ) {
		return { error: "staleLookup" };
	}
	const option            = lookupOptions( lookup ).find( ( item ) => item.label === optionLabel );
	if ( !option ) {
		return { error: "missingOption" };
	}
	if ( !field.settings?.enabled ) {
		return { error: "smartLookupDisabled" };
	}
	if ( field.settings.sourceFieldIds.length === 0 ) {
		return { error: "noSourceFields" };
	}
	const trimmed           = keyword.trim();
	if ( !trimmed ) {
		return { error: "keywordEmpty" };
	}
	if ( trimmed.length > 100 ) {
		return { error: "keywordLong" };
	}
	const normalizedKeyword = normalizeMatchText( trimmed );
	if ( !normalizedKeyword ) {
		return { error: "keywordNoLettersOrNumbers" };
	}
	const target            = field.settings?.rulesFrom === "list" ? "list" : "field";
	const rules             = target === "list" ? ( lookup.rules ?? [] ) : ( field.settings?.rules ?? [] );
	const labels            = new Map( lookupOptions( lookup ).map( ( item ) => [ item.id, item.label ] ) );
	if (
		target === "list" ? !validateLookupList( lookup ) : !validateField( field, undefined, [ lookup ], [ field ] )
	) {
		return { error: "invalidRules" };
	}
	const owners            = rules
		.filter( ( rule ) => rule.keywords.some( ( item ) => normalizeMatchText( item ) === normalizedKeyword ) )
		.map( ( rule ) => ( { optionId: rule.optionId, label: labels.get( rule.optionId ) ?? rule.optionId } ) );
	const duplicate         = owners.some( ( owner ) => owner.optionId === option.id );
	const requiresMove      = owners.some( ( owner ) => owner.optionId !== option.id );
	const targetRule        = rules.find( ( rule ) => rule.optionId === option.id );
	if ( !duplicate && ( targetRule?.keywords.length ?? 0 ) >= MAX_RULE_KEYWORDS ) {
		return { error: "keywordLimit" };
	}
	return {
		keyword: trimmed,
		normalizedKeyword,
		optionId: option.id,
		target,
		owners,
		requiresMove,
		duplicate,
	};
}

export function addLookupKeyword(
	state: ReviewState,
	openedField: ReviewField,
	openedLookup: LookupDefinition,
	optionLabel: string,
	keyword: string,
	{ moveExisting = false }: { moveExisting?: boolean } = {}
): { state: ReviewState } | { error: AddLookupKeywordError } {
	const preview = previewAddLookupKeyword( state, openedField, openedLookup, optionLabel, keyword );
	if ( "error" in preview ) {
		return preview;
	}
	if ( preview.requiresMove && !moveExisting ) {
		return { error: "keywordOwnedByOtherValue" };
	}
	if ( preview.duplicate && !preview.requiresMove ) {
		return { state };
	}

	// The preview verified both snapshots. Only remove groups emptied by this move.
	const rules     = preview.target === "list" ? ( openedLookup.rules ?? [] ) : openedField.settings!.rules;
	const nextRules = rules.flatMap( ( rule ) => {
		if ( rule.optionId === preview.optionId ) {
			return [ preview.duplicate ? rule : { ...rule, keywords: [ ...rule.keywords, preview.keyword ] } ];
		}
		if ( !preview.requiresMove ) {
			return [ rule ];
		}
		const keywords = rule.keywords.filter(
			( item ) => normalizeMatchText( item ) !== preview.normalizedKeyword
		);
		if ( keywords.length === rule.keywords.length ) {
			return [ rule ];
		}
		return keywords.length ? [ { ...rule, keywords } ] : [];
	} );
	if ( !rules.some( ( rule ) => rule.optionId === preview.optionId ) ) {
		nextRules.push( {
			id: _newRuleId( rules, preview.optionId ),
			optionId: preview.optionId,
			keywords: [ preview.keyword ],
			match: "contains",
		} );
	}
	if ( preview.target === "list" ) {
		const lookups = state.lookups.map( ( lookup ) =>
			lookup.id === openedLookup.id ? { ...lookup, rules: nextRules } : lookup
		);
		return { state: { ...state, lookups } };
	}
	const fields    = state.fields.map( ( field ) =>
		field.id === openedField.id && field.datasetId === openedField.datasetId && field.settings
			? { ...field, settings: { ...field.settings, rules: nextRules } }
			: field
	);
	return { state: { ...state, fields } };
}

export function addAndAssignLookupOption(
	state: ReviewState,
	lookupId: string,
	value: string,
	key: string
): ReviewState {
	const dismissals = { ...state.dismissals };
	delete dismissals[ key ];
	return {
		...state,
		lookups: state.lookups.map( ( item ) =>
			item.id === lookupId ? { ...item, values: [ ...item.values, value ] } : item
		),
		annotations: {
			...state.annotations,
			[ key ]: { status: "manual", value: optionIdFor( lookupId, value ) },
		},
		dismissals,
	};
}

// A sign rule that loses a condition is removed whole: dropping one condition
// would quietly make more records negative.
function _withoutReferenceTo( item: ReviewField, fieldId: string ): ReviewField {
	if ( item.parseFrom === fieldId || item.negativeWhen?.some( ( condition ) => condition.fieldId === fieldId ) ) {
		const next = { ...item };
		if ( item.parseFrom === fieldId ) {
			delete next.parseFrom;
		}
		delete next.negativeWhen;
		return next;
	}
	if ( !item.settings?.sourceFieldIds.includes( fieldId ) ) {
		return item;
	}
	const sourceFieldIds = item.settings.sourceFieldIds.filter( ( id ) => id !== fieldId );
	return {
		...item,
		settings: {
			...item.settings,
			sourceFieldIds,
			enabled: item.settings.enabled && sourceFieldIds.length > 0,
		},
	};
}

export function deleteReviewField( state: ReviewState, field: ReviewField ): ReviewState {
	const fields = state.fields.flatMap( ( item ) => {
		if ( item.datasetId !== field.datasetId ) {
			return [ item ];
		}
		if ( item.id === field.id ) {
			return [];
		}
		return [ _withoutReferenceTo( item, field.id ) ];
	} );
	return {
		...state,
		fields,
		annotations: Object.fromEntries(
			Object.entries( state.annotations ).filter( ( [ key ] ) => !keyForField( key, field ) )
		),
		dismissals: Object.fromEntries(
			Object.entries( state.dismissals ).filter( ( [ key ] ) => !keyForField( key, field ) )
		),
	};
}

function _holds( value: unknown, removed: Set<string> ) {
	return Array.isArray( value ) ? value.some( ( item ) => removed.has( item ) ) : removed.has( value as string );
}

function _removedIds( lookupId: string, labels: string[] ) {
	return new Set( labels.map( ( label ) => optionIdFor( lookupId, label ) ) );
}

type Assignments = Pick<HiddenReview, "fields" | "annotations">;

export function lookupUsageFields( state: ReviewState ) {
	return [ ...state.fields, ...( state.hidden?.fields ?? [] ) ];
}

function _keysHolding( state: Assignments, lookupId: string, removed: Set<string> ) {
	const fields = state.fields.filter( ( field ) => field.lookupId === lookupId );
	return Object.keys( state.annotations ).filter(
		( key ) =>
			fields.some( ( field ) => keyForField( key, field ) ) && _holds( state.annotations[ key ].value, removed )
	);
}

// How many records hold any of these values of the list, in any field that uses it.
export function lookupValueUseCount( state: ReviewState, lookupId: string, labels: string[] ) {
	const removed = _removedIds( lookupId, labels );
	const keys    = _keysHolding( state, lookupId, removed ).concat(
		state.hidden ? _keysHolding( state.hidden, lookupId, removed ) : []
	);
	const records = keys.map( ( key ) => JSON.stringify( parseTupleKey( key )!.slice( 0, 2 ) ) );
	return new Set( records ).size;
}

function _keptRules( rules: LookupSuggestionRule[] | undefined, removed: Set<string> ) {
	return rules?.filter( ( rule ) => !removed.has( rule.optionId ) );
}

function _removeAssignments( state: Assignments, lookupId: string, removed: Set<string> ): Assignments {
	const annotations = { ...state.annotations };
	for ( const key of _keysHolding( state, lookupId, removed ) ) {
		const value = annotations[ key ].value;
		const kept  = Array.isArray( value ) ? value.filter( ( item ) => !removed.has( item ) ) : [];
		if ( kept.length ) {
			annotations[ key ] = { ...annotations[ key ], value: kept };
		} else {
			delete annotations[ key ];
		}
	}
	return {
		fields: state.fields.map( ( field ) =>
			field.lookupId === lookupId && field.settings
				? {
						...field,
						settings: { ...field.settings, rules: _keptRules( field.settings.rules, removed )! },
					}
				: field
		),
		annotations,
	};
}
// Saved data may not name a value its list no longer has, so removing values also
// clears them from records and drops their Smart Lookup rules, on the list and on
// fields with rules of their own.
export function removeLookupValues( state: ReviewState, lookupId: string, labels: string[] ): ReviewState {
	if ( labels.length === 0 ) {
		return state;
	}
	const removed = _removedIds( lookupId, labels );
	return {
		...state,
		..._removeAssignments( state, lookupId, removed ),
		...( state.hidden && {
			hidden: { ...state.hidden, ..._removeAssignments( state.hidden, lookupId, removed ) },
		} ),
		lookups: state.lookups.map( ( lookup ) => {
			if ( lookup.id !== lookupId ) {
				return lookup;
			}
			const rules = _keptRules( lookup.rules, removed );
			return {
				...lookup,
				values: lookup.values.filter( ( value ) => !labels.includes( value ) ),
				...( rules ? { rules } : {} ),
			};
		} ),
	};
}

/** Preserve existing values and rules when a field is edited. Returning the same array means no change. */
export function prepareReviewField( current: ReviewState, input: ReviewField, datasets: DatasetDefinition[] ) {
	const previousField = current.fields.find(
		( item ) => item.datasetId === input.datasetId && item.id === input.id
	);
	let settings        = input.settings;
	if ( settings ) {
		settings = structuredClone( settings );
	} else if ( previousField?.type === input.type && previousField.lookupId === input.lookupId ) {
		settings = previousField.settings;
	}
	const field         = cleanField( { ...input, id: input.id.trim(), label: input.label.trim(), settings } );
	if ( !validateField( field, datasets, current.lookups, current.fields ) ) {
		return { error: "invalidField" } as const;
	}
	const otherFields   = current.fields.filter(
		( item ) => item.datasetId !== field.datasetId || item.id !== field.id
	);
	if (
		otherFields.some(
			( item ) =>
				item.datasetId === field.datasetId &&
				item.label.trim().toLocaleLowerCase() === field.label.toLocaleLowerCase()
		)
	) {
		return { error: "fieldDuplicate" } as const;
	}
	const savedValues   = Object.entries( current.annotations ).filter( ( [ key ] ) => keyForField( key, field ) );
	if (
		previousField &&
		savedValues.length > 0 &&
		( previousField.type !== field.type ||
			previousField.lookupId !== field.lookupId ||
			savedValues.some(
				( [ , annotation ] ) => !storedValueIsValid( field, annotation.value, current.lookups )
			) )
	) {
		return { error: "fieldInvalidatesValues" } as const;
	}
	if ( previousField && JSON.stringify( previousField ) === JSON.stringify( field ) ) {
		return { fields: current.fields };
	}
	const nextFields    = previousField
		? current.fields.map( ( item ) =>
				item.datasetId === field.datasetId && item.id === field.id ? field : item
			)
		: [ ...current.fields, field ];

	return { fields: nextFields };
}
