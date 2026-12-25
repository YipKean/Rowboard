"use client";

import { exportLookupListJson, parseLookupListJson } from "@/lib/review/lookupListJson";
import { lookupOptions } from "@/lib/review/state";
import type { LookupDefinition, LookupSuggestionRule, LookupSuggestionSettings } from "@/lib/review/types";
import LookupRulesEditor from "./LookupRulesEditor";
import styles from "./sharedLookupLibrary.module.css";

// The Smart Lookup rules of a list, which every field on its shared rules uses.
// Shown open, for the list editor that keeps them as a draft until Save list.
export function LookupListRules( {
	lookup,
	onSave,
}: {
	lookup: LookupDefinition;
	onSave: ( lookupId: string, rules: LookupSuggestionRule[], newValues: string[] ) => void;
} ) {
	const options                            = lookupOptions( lookup );
	const settings: LookupSuggestionSettings = {
		lookupId: lookup.id,
		enabled: true,
		sourceFieldIds: [],
		rules: lookup.rules ?? [],
	};
	const parseImport                        = ( json: string ) => {
		const parsed = parseLookupListJson( json, lookup );
		return {
			imported: parsed.imported,
			newValues: parsed.newValues,
			options: lookupOptions( { ...lookup, values: [ ...lookup.values, ...parsed.newValues ] } ),
		};
	};
	const save                               = ( next: LookupSuggestionSettings, newValues: string[] ) =>
		onSave( lookup.id, next.rules, newValues );

	return (
		<div className={ styles.listRules }>
			<LookupRulesEditor
				settings   ={ settings }
				label      ={ lookup.name }
				options    ={ options }
				placeholder={ '{"version":1,"name":"Categories","rules":[]}' }
				parseImport={ parseImport }
				exportJson ={ () => exportLookupListJson( lookup ) }
				onChange   ={ save }
				defaultOpen
			/>
		</div>
	);
}
