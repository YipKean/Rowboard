import {
	LookupRuleError,
	parseRuleEntries,
	readRulesJson,
	ruleFor,
	type ParsedRuleImport,
} from "./smartLookup";
import {
	lookupOptions,
	MAX_LOOKUP_NAME_LENGTH,
	MAX_LOOKUP_VALUE_LENGTH,
	MAX_LOOKUP_VALUES,
	optionIdFor,
} from "./state";
import type { LookupDefinition } from "./types";

// A lookup list file uses the rule file format with an optional list name. Each rule's
// option is a value of the list. sourceFields is ignored, because a list does not know
// any dataset's columns, so a field's rule export also imports as a list.
export type LookupListImport = {
	name: string;
	// Values the list does not have yet, in file order.
	newValues: string[];
	// Rules keyed by the list's option IDs; a value without keywords gets no rule.
	imported: ParsedRuleImport;
};

export function parseLookupListJson(
	input: string,
	lookup: Pick<LookupDefinition, "id" | "values">
): LookupListImport {
	const value                                     = readRulesJson( input );
	const name                                      = value.name ?? "";
	if ( typeof name !== "string" || name.trim().length > MAX_LOOKUP_NAME_LENGTH ) {
		throw new LookupRuleError(
			{ code: "invalidName" },
			`name must be text of up to ${ MAX_LOOKUP_NAME_LENGTH } characters.`
		);
	}
	const newValues: string[]                       = [];
	const optionFor                                 = ( label: string, position: number ) => {
		const text     = label.trim();
		if ( !text || text.length > MAX_LOOKUP_VALUE_LENGTH ) {
			throw new LookupRuleError(
				{ code: "valueLabel", position },
				`Rule ${ position } names a blank value or one longer than ${ MAX_LOOKUP_VALUE_LENGTH } characters.`
			);
		}
		// Values are unique ignoring case, so "food" reuses an existing "Food".
		const existing = [ ...lookup.values, ...newValues ].find(
			( item ) => item.toLocaleLowerCase() === text.toLocaleLowerCase()
		);
		if ( !existing ) {
			newValues.push( text );
		}
		return { id: optionIdFor( lookup.id, existing ?? text ), label: existing ?? text };
	};
	const { entries, duplicateKeywords, conflicts } = parseRuleEntries(
		value.rules,
		MAX_LOOKUP_VALUES,
		optionFor
	);
	if ( entries.length === 0 ) {
		throw new LookupRuleError( { code: "noRules" }, "Add at least one rule." );
	}
	if ( lookup.values.length + newValues.length > MAX_LOOKUP_VALUES ) {
		throw new LookupRuleError(
			{ code: "valueLimit" },
			`A lookup can contain up to ${ MAX_LOOKUP_VALUES } values.`
		);
	}
	return {
		name: name.trim(),
		newValues,
		imported: {
			settings: {
				enabled: true,
				sourceFieldIds: [],
				rules: entries.filter( ( entry ) => entry.keywords.length > 0 ).map( ruleFor ),
			},
			duplicateKeywords,
			conflicts,
		},
	};
}

// Every value of the list, with its keywords or none, so the file rebuilds the whole list.
export function exportLookupListJson( lookup: LookupDefinition ) {
	const keywords = new Map( ( lookup.rules ?? [] ).map( ( rule ) => [ rule.optionId, rule.keywords ] ) );
	return JSON.stringify(
		{
			version: 1,
			name: lookup.name,
			rules: lookupOptions( lookup ).map( ( option ) => ( {
				option: option.label,
				keywords: keywords.get( option.id ) ?? [],
				match: "contains",
			} ) ),
		},
		null,
		2
	);
}
