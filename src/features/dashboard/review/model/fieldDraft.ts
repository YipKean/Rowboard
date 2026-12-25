import { conditionDraft, conditionOf, type ConditionDraft } from "@/lib/dashboard/filterDraft";
import type { PreFilterField } from "@/lib/dashboard/preFilters";
import { negativeRuleFrom } from "@/lib/review/negativeWhen";
import type { ReviewField } from "./reviewState";

export type FieldDraft = {
	id: string;
	label: string;
	type: ReviewField["type"];
	lookupId: string;
	choiceSource: "options" | "lookup";
	optionsText: string;
	numberPrefix: string;
	parseNumber: boolean;
	parseFrom: string;
	negativeRule: boolean;
	negativeWhen: ConditionDraft[];
	settings?: ReviewField["settings"];
};

export function emptyFieldDraft( id: string, lookupId = "" ): FieldDraft {
	return {
		id,
		label: "",
		type: "text",
		lookupId,
		choiceSource: "options",
		optionsText: "",
		numberPrefix: "",
		parseNumber: false,
		parseFrom: "",
		negativeRule: false,
		negativeWhen: [],
	};
}

export function fieldDraftFrom( field: ReviewField ): FieldDraft {
	return {
		id: field.id,
		label: field.label,
		type: field.type,
		lookupId: field.lookupId ?? "",
		choiceSource: field.lookupId ? "lookup" : "options",
		optionsText: field.options?.join( "\n" ) ?? "",
		numberPrefix: field.numberPrefix ?? "",
		parseNumber: !!field.parseFrom,
		parseFrom: field.parseFrom ?? "",
		negativeRule: !!field.negativeWhen,
		negativeWhen: field.negativeWhen?.map( conditionDraft ) ?? [],
		settings: field.settings,
	};
}

export function optionsFromDraft( draft: FieldDraft ) {
	return draft.optionsText
		.split( /\r?\n/ )
		.map( ( option ) => option.trim() )
		.filter( Boolean );
}

export function fieldFromDraft(
	draft: FieldDraft,
	datasetId: string,
	options: string[],
	negativeWhen: ReviewField["negativeWhen"] | null
): ReviewField {
	return {
		id: draft.id,
		datasetId,
		label: draft.label.trim(),
		type: draft.type,
		..._choiceSettings( draft, options ),
		...( draft.type === "number" && draft.numberPrefix.trim()
			? { numberPrefix: draft.numberPrefix.trim() }
			: {} ),
		...( draft.type === "number" && draft.parseNumber ? { parseFrom: draft.parseFrom } : {} ),
		...( negativeWhen ? { negativeWhen } : {} ),
	};
}

function _choiceSettings( draft: FieldDraft, options: string[] ) {
	if ( draft.type !== "lookup" && draft.type !== "multiple" ) {
		return {};
	}
	if ( draft.choiceSource !== "lookup" ) {
		return { options };
	}
	if ( draft.type !== "lookup" ) {
		return { lookupId: draft.lookupId };
	}
	const settings =
		draft.settings?.lookupId === draft.lookupId ? draft.settings : defaultLookupSettings( draft.lookupId );
	return { lookupId: draft.lookupId, settings };
}

// The saved Negative when conditions, or null while a row is incomplete.
export function negativeRuleOf( draft: FieldDraft, ruleFields: PreFilterField[] ) {
	return negativeRuleFrom(
		draft.negativeWhen.map( ( row ) => conditionOf( row, ruleFields ) ),
		ruleFields
	);
}

export const fieldTypes: ReviewField["type"][] = [ "lookup", "multiple", "text", "number", "boolean", "date" ];

// No mode yet: the settings editor picks the list's rules when Smart Lookup is first turned on.
export function defaultLookupSettings( lookupId: string ): NonNullable<ReviewField["settings"]> {
	return { lookupId, enabled: false, sourceFieldIds: [], rules: [] };
}
