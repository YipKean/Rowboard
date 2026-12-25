export type LookupOption             = { id: string; label: string };
export type LookupSuggestionRule     = { id: string; optionId: string; keywords: string[]; match: "contains" };
export type LookupSuggestionSettings = {
	lookupId: string;
	enabled: boolean;
	sourceFieldIds: string[];
	// Own rules; empty while the field matches with its list's rules.
	rules: LookupSuggestionRule[];
	// "list" uses the rules saved on the list, "field" its own. Missing means its own:
	// fields saved before the choice existed, and fields that never turned Smart Lookup on.
	rulesFrom?: "list" | "field";
};

// Rules here are shared by every field that uses the list with rulesFrom "list".
export type LookupDefinition = { id: string; name: string; values: string[]; rules?: LookupSuggestionRule[] };

// One save of the list editor: the new name, values to remove, new values one per line,
// and the list's Smart Lookup rules.
export type LookupEdit = { name: string; removed: string[]; added: string; rules: LookupSuggestionRule[] };
