import {
	PROJECTS_LOOKUP_ID,
	TRANSACTION_CATEGORIES_LOOKUP_ID,
	CATEGORY_LOOKUP_FIELD_ID,
	type FieldDefinition,
	type PrototypeState,
	type Transaction,
} from "./model";
import type { LookupSuggestionSettings } from "@/lib/review/types";
import { matchLookupSuggestion } from "@/lib/review/smartLookup";

export type LookupResolution = {
	value: string;
	match: ReturnType<typeof matchLookupSuggestion>;
	confirmed: boolean;
};
export function defaultSuggestionSettings( lookupId: string ): LookupSuggestionSettings {
	return { lookupId, enabled: false, sourceFieldIds: [], rules: [] };
}

export function resolveLookupValue(
	state: PrototypeState,
	transaction: Transaction,
	fieldId: string,
	lookupId: string,
	currentValue: string,
	sources: Record<string, unknown>
): LookupResolution {
	const settings   = state.suggestionSettings[ fieldId ] ?? defaultSuggestionSettings( lookupId );
	const match      = matchLookupSuggestion( sources, settings );
	const assignment = state.lookupAssignments[ transaction.id ]?.[ fieldId ];
	const options    = state.lookupOptions[ lookupId ] ?? [];
	if (
		assignment?.confirmation === "confirmed" ||
		assignment?.origin === "manual" ||
		assignment?.origin === "exact_rule"
	) {
		return {
			value: assignment.optionId
				? ( options.find( ( option ) => option.id === assignment.optionId )?.label ?? "" )
				: "",
			match,
			confirmed: true,
		};
	}
	if ( assignment?.suppressedFingerprint === match.fingerprint ) {
		return { value: "", match, confirmed: false };
	}
	if ( currentValue && assignment?.origin !== "suggestion" ) {
		return { value: currentValue, match, confirmed: true };
	}
	if ( settings.enabled && match.kind === "single" ) {
		return {
			value: options.find( ( option ) => option.id === match.optionId )?.label ?? "",
			match,
			confirmed: false,
		};
	}
	return { value: "", match, confirmed: false };
}

export function lookupSources( state: PrototypeState, transaction: Transaction, fieldIds: string[] ) {
	return Object.fromEntries(
		fieldIds.map( ( id ) => [
			id,
			id === "merchant" ? transaction.merchant : ( state.annotations[ transaction.id ]?.[ id ] ?? "" ),
		] )
	);
}

export function sourceFieldsFor( fields: FieldDefinition[] ) {
	return [
		{ id: "merchant", label: "Merchant" },
		...fields
			.filter( ( field ) => field.type === "text" )
			.map( ( field ) => ( { id: field.id, label: field.label } ) ),
	];
}

export function categoryFor( state: PrototypeState, transaction: Transaction ) {
	const assignment         = state.lookupAssignments[ transaction.id ]?.[ CATEGORY_LOOKUP_FIELD_ID ];
	const settings           =
		state.suggestionSettings[ CATEGORY_LOOKUP_FIELD_ID ] ??
		defaultSuggestionSettings( TRANSACTION_CATEGORIES_LOOKUP_ID );
	const match              = matchLookupSuggestion( lookupSources( state, transaction, settings.sourceFieldIds ), settings );
	const suppressionExpired = Boolean(
		assignment?.suppressedFingerprint && assignment.suppressedFingerprint !== match.fingerprint
	);
	const suppressionActive  = Boolean( assignment?.suppressedFingerprint === match.fingerprint );
	const isManual           =
		Object.prototype.hasOwnProperty.call( state.manualOverrides, transaction.id ) &&
		!suppressionExpired &&
		!suppressionActive;
	const ruleCategory       = state.rules.find( ( rule ) => rule.merchant === transaction.merchant )?.category;
	const automatic          = state.ruleAssignments[ transaction.id ] ?? ruleCategory ?? transaction.automaticCategory;
	let category             = isManual ? state.manualOverrides[ transaction.id ] : automatic;
	let suggestionMatch      = { kind: "none", fingerprint: match.fingerprint } as ReturnType<
		typeof matchLookupSuggestion
	>;
	let source               = isManual ? "Manual" : automatic === null ? null : "Auto";
	if ( !isManual && !suppressionActive && automatic === null && settings.enabled ) {
		suggestionMatch = match;
		if ( match.kind === "single" ) {
			category =
				state.lookupOptions[ TRANSACTION_CATEGORIES_LOOKUP_ID ]?.find(
					( option ) => option.id === match.optionId
				)?.label ?? null;
			if ( category ) {
				source = "Suggested";
			}
		}
	}
	const defaultNeedsReview = !isManual && automatic === null;
	return {
		category,
		source,
		needsReview:
			state.reviewStatusOverrides[ transaction.id ] === undefined
				? defaultNeedsReview
				: state.reviewStatusOverrides[ transaction.id ] === "needs-review",
		uncategorised: category === null,
		suggestionMatch,
		suggested: source === "Suggested",
	};
}

export function getFieldValue( state: PrototypeState, transaction: Transaction, field: FieldDefinition ) {
	const value = state.annotations[ transaction.id ]?.[ field.id ];
	if ( value !== undefined ) {
		return value;
	}
	if ( field.type === "boolean" ) {
		return false;
	}
	if ( field.type === "multi-select" ) {
		return [];
	}
	if ( field.type === "number" || field.type === "date" ) {
		return null;
	}
	return "";
}

export function fieldLookupResolution(
	state: PrototypeState,
	transaction: Transaction,
	field: FieldDefinition
) {
	return resolveLookupValue(
		state,
		transaction,
		field.id,
		field.lookupId ?? PROJECTS_LOOKUP_ID,
		String( getFieldValue( state, transaction, field ) ?? "" ),
		lookupSources( state, transaction, state.suggestionSettings[ field.id ]?.sourceFieldIds ?? [] )
	);
}

export function recordHasSuggestion(
	state: PrototypeState,
	transaction: Transaction,
	fields: FieldDefinition[]
) {
	if ( categoryFor( state, transaction ).suggested ) {
		return true;
	}
	return fields.some( ( field ) => {
		if ( field.type !== "lookup" || !state.suggestionSettings[ field.id ]?.enabled ) {
			return false;
		}
		const resolution = fieldLookupResolution( state, transaction, field );
		return (
			( resolution.match.kind === "single" && !resolution.confirmed ) ||
			( resolution.match.kind === "multiple" && !resolution.confirmed )
		);
	} );
}

export function prefixedNumber( value: string, prefix?: string ) {
	return prefix ? `${ prefix } ${ value }` : value;
}

export function amountLabel( amount: number, prefix = "RM" ) {
	return prefixedNumber( amount.toFixed( 2 ), prefix );
}
