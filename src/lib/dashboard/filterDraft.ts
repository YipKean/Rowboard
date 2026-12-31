import { isEmptyOperator, type PreFilterCondition, type PreFilterField } from "./preFilters";

export type ConditionDraft = { fieldId: string; operator: string; value: string; values: string[] };

export function newCondition( field: PreFilterField, production = false ): ConditionDraft {
	if ( production && field.type === "date" ) {
		return { fieldId: field.id, operator: "pastDays", value: "30", values: [] };
	}
	const operators = { lookup: "in", text: "contains", date: "after", boolean: "is", number: ">" };
	return {
		fieldId: field.id,
		operator: operators[ field.type ],
		value: field.type === "boolean" ? "true" : "",
		values: [],
	};
}

export function conditionDraft( condition: PreFilterCondition ): ConditionDraft {
	return {
		fieldId: condition.fieldId,
		operator: condition.operator,
		value: "value" in condition ? String( condition.value ) : "",
		values: "values" in condition ? [ ...condition.values ] : [],
	};
}

export function conditionOf( draft: ConditionDraft, fields: readonly PreFilterField[] ) {
	if ( draft.operator === "thisMonth" || draft.operator === "lastMonth" || isEmptyOperator( draft.operator ) ) {
		return { fieldId: draft.fieldId, operator: draft.operator };
	}
	const type                           = fields.find( ( field ) => field.id === draft.fieldId )?.type;
	if ( type === "lookup" ) {
		return { fieldId: draft.fieldId, operator: draft.operator, values: draft.values };
	}
	let value: string | number | boolean = draft.value;
	if ( type === "number" || draft.operator === "pastDays" ) {
		value = draft.value.trim() ? Number( draft.value ) : NaN;
	} else if ( type === "boolean" && ( draft.value === "true" || draft.value === "false" ) ) {
		value = draft.value === "true";
	}
	return { fieldId: draft.fieldId, operator: draft.operator, value };
}
