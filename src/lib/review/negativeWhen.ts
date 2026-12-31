import type { DatasetField } from "@/lib/datasets/contracts";
import {
	MAX_FILTER_CONDITIONS,
	validateCondition,
	type PreFilterCondition,
	type PreFilterField,
} from "@/lib/dashboard/preFilters";
import type { ReviewField } from "./state";
import type { LookupDefinition } from "./types";

// A Number field that reads its value can make that value negative when a record
// matches every condition, as in "Direction contains debit"; otherwise it stays
// positive. Conditions test source text and numbers or review choices and text,
// never another number field, so one computed number never depends on another.

const REVIEW_RULE_TYPES = new Set<ReviewField["type"]>( [ "lookup", "multiple", "text" ] );

// Null marks the filter operators a rule does not take.
const OPERATOR_TYPES: Record<PreFilterCondition["operator"], PreFilterField["type"] | null> = {
	empty: null,
	notEmpty: null,
	in: "lookup",
	notIn: null,
	contains: "text",
	equals: null,
	pastDays: null,
	thisMonth: null,
	lastMonth: null,
	before: "date",
	after: "date",
	is: "boolean",
	">": "number",
	"<": "number",
	">=": "number",
	"<=": "number",
	"=": "number",
};

function _sourceType( field: DatasetField ): PreFilterField["type"] | null {
	if ( field.type === "text" || field.type === "json" ) {
		return "text";
	}
	return field.type === "number" ? "number" : null;
}

function _reviewRuleField( field: ReviewField, lookups: LookupDefinition[] ): PreFilterField {
	if ( field.type === "text" ) {
		return { id: field.id, label: field.label, type: "text" };
	}
	const lookup = lookups.find( ( item ) => item.id === field.lookupId );
	return {
		id: field.id,
		label: field.label,
		type: "lookup",
		options: [ ...( lookup?.values ?? field.options ?? [] ) ],
	};
}

// The fields a rule on `fieldId` may test: source fields first, then review fields.
export function negativeRuleFields(
	datasetId: string,
	sourceFields: DatasetField[],
	fields: ReviewField[],
	fieldId: string,
	lookups: LookupDefinition[]
): PreFilterField[] {
	const sources = sourceFields.flatMap( ( field ) => {
		const type = _sourceType( field );
		return type ? [ { id: field.id, label: field.label, type } ] : [];
	} );
	const reviews = fields
		.filter(
			( field ) =>
				field.datasetId === datasetId && field.id !== fieldId && REVIEW_RULE_TYPES.has( field.type )
		)
		.map( ( field ) => _reviewRuleField( field, lookups ) );
	return [ ...sources, ...reviews ];
}

// The kinds of field a rule can test (see `negativeRuleFields`).
const RULE_FIELD_TYPES = new Set<PreFilterField["type"]>( [ "text", "number", "lookup" ] );

// A saved condition must already be in normal form (trimmed text, no extra keys),
// whatever order its keys were written in.
function _isNormal( condition: PreFilterCondition, item: unknown ) {
	const saved    = item as Record<string, unknown>;
	const expected = condition as Record<string, unknown>;
	const keys     = Object.keys( expected );
	return (
		Object.keys( saved ).length === keys.length &&
		keys.every( ( key ) => JSON.stringify( saved[ key ] ) === JSON.stringify( expected[ key ] ) )
	);
}

// Choice values are not checked against their list, so editing a field's own
// options cannot make the saved review data invalid; the rule just stops matching.
function _validCondition( item: unknown, ruleFields?: PreFilterField[] ) {
	let condition: PreFilterCondition;
	try {
		condition = validateCondition( item );
	} catch {
		return false;
	}
	if ( !_isNormal( condition, item ) ) {
		return false;
	}
	const type = OPERATOR_TYPES[ condition.operator ];
	if ( !type ) {
		return false;
	}
	if ( !ruleFields ) {
		return RULE_FIELD_TYPES.has( type );
	}
	return ruleFields.some( ( field ) => field.id === condition.fieldId && field.type === type );
}

// With `ruleFields` (in the browser) every condition must name one of them with
// a fitting operator. Without them (on the server) the shape and an operator for a
// field kind a rule can test are checked, and a condition still may not name the
// field itself or a review field of another kind.
export function validNegativeWhen(
	field: ReviewField,
	fields: ReviewField[],
	ruleFields?: PreFilterField[]
): boolean {
	const conditions: unknown = field.negativeWhen;
	if (
		field.type !== "number" ||
		!field.parseFrom ||
		!Array.isArray( conditions ) ||
		conditions.length === 0 ||
		conditions.length > MAX_FILTER_CONDITIONS ||
		!conditions.every( ( item ) => _validCondition( item, ruleFields ) )
	) {
		return false;
	}
	return ( conditions as PreFilterCondition[] ).every( ( condition ) => {
		const named = fields.find(
			( item ) => item.datasetId === field.datasetId && item.id === condition.fieldId
		);
		if ( !named ) {
			return true;
		}
		if ( named.id === field.id || !REVIEW_RULE_TYPES.has( named.type ) ) {
			return false;
		}
		const type  = named.type === "text" ? "text" : "lookup";
		return OPERATOR_TYPES[ condition.operator ] === type;
	} );
}

// Normalized conditions from editor rows, or null when a row is incomplete.
export function negativeRuleFrom( candidates: unknown[], ruleFields: PreFilterField[] ) {
	if ( candidates.length === 0 || candidates.length > MAX_FILTER_CONDITIONS ) {
		return null;
	}
	try {
		const conditions = candidates.map( ( item ) => validateCondition( item ) );
		return conditions.every( ( item ) => _validCondition( item, ruleFields ) ) ? conditions : null;
	} catch {
		return null;
	}
}

export function copyConditions( conditions: PreFilterCondition[] ): PreFilterCondition[] {
	return conditions.map( ( condition ) =>
		condition.operator === "in" || condition.operator === "notIn"
			? { fieldId: condition.fieldId, operator: condition.operator, values: [ ...condition.values ] }
			: { ...condition }
	);
}

// The sign rule's outcome for a number: negative when matched, positive otherwise.
export function withSign( value: number, negative: boolean ) {
	const size = Math.abs( value );
	return negative && size !== 0 ? -size : size;
}
