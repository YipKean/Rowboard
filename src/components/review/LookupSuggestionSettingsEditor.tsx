"use client";

import { Button } from "@/components/ui/button/Button";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type {
	LookupDefinition,
	LookupOption,
	LookupSuggestionRule,
	LookupSuggestionSettings,
} from "@/lib/review/types";
import { exportLookupRulesJson, parseLookupRulesJson } from "@/lib/review/smartLookup";
import { copyRules } from "@/lib/review/state";
import LookupRulesEditor from "./LookupRulesEditor";
import styles from "./reviewEditor.module.css";

type SourceField = { id: string; label: string };

function _keywordCount( rules: LookupSuggestionRule[] ) {
	return rules.reduce( ( count, rule ) => count + rule.keywords.length, 0 );
}

function _withRules(
	settings: LookupSuggestionSettings,
	rules: LookupSuggestionRule[],
	rulesFrom: "list" | "field"
): LookupSuggestionSettings {
	return {
		lookupId: settings.lookupId,
		enabled: settings.enabled,
		sourceFieldIds: settings.sourceFieldIds,
		rules,
		rulesFrom,
	};
}

export default function LookupSuggestionSettingsEditor( {
	settings,
	fieldLabel,
	options,
	sourceFields,
	onChange,
	list,
	onManageLookups,
}: {
	settings: LookupSuggestionSettings;
	fieldLabel: string;
	options: LookupOption[];
	sourceFields: SourceField[];
	onChange: ( settings: LookupSuggestionSettings ) => void;
	// The field's saved list. With it, the field can match with the list's rules instead of its own.
	list?: LookupDefinition;
	onManageLookups?: () => void;
} ) {
	const t                         = useTranslations( "review.suggestionSettings" );
	// Custom rules set aside while Shared is chosen, so switching back in this dialog loses
	// nothing. They belong to the list they were made for, and an empty set is still a set.
	const [ setAside, setSetAside ] = useState<{ lookupId: string; rules: LookupSuggestionRule[] } | null>(
		null
	);
	const aside                     = setAside?.lookupId === settings.lookupId ? setAside.rules : null;
	const sharedList                = settings.rulesFrom === "list" ? list : undefined;
	const listRules                 = list?.rules ?? [];
	// An unchanged copy of the list's rules loses nothing when the field goes back to them.
	const discarded                 = aside && JSON.stringify( aside ) !== JSON.stringify( listRules ) ? _keywordCount( aside ) : 0;
	// The mode is written when Smart Lookup is first turned on, so a plain Lookup field stays
	// readable by older builds. A field with keywords of its own stays Custom, and a chosen
	// mode survives turning Smart Lookup off and on.
	const toggle                    = ( enabled: boolean ) => {
		const sourceFieldIds =
			settings.sourceFieldIds.length || !sourceFields.length
				? settings.sourceFieldIds
				: [ sourceFields[ 0 ].id ];
		const firstUse       =
			enabled && list !== undefined && settings.rulesFrom === undefined && settings.rules.length === 0;
		onChange( {
			...settings,
			enabled,
			sourceFieldIds,
			...( firstUse ? { rulesFrom: "list" as const } : {} ),
		} );
	};
	const toggleSource              = ( id: string, checked: boolean ) => {
		const sourceFieldIds = checked
			? [ ...settings.sourceFieldIds, id ]
			: settings.sourceFieldIds.filter( ( item ) => item !== id );
		onChange( { ...settings, sourceFieldIds } );
	};
	const chooseShared              = () => {
		setSetAside( { lookupId: settings.lookupId, rules: settings.rules } );
		onChange( _withRules( settings, [], "list" ) );
	};
	const chooseCustom              = () => {
		onChange( _withRules( settings, aside ?? copyRules( listRules ), "field" ) );
	};
	const parseImport               = ( json: string ) => ( {
		imported: parseLookupRulesJson(
			json,
			options,
			sourceFields.map( ( field ) => field.id )
		),
		newValues: [],
		options,
	} );

	return (
		<section className={ styles.smartSettings } aria-label={ t( "settings", { field: fieldLabel } ) }>
			<label className={ styles.suggestionToggle }>
				<input
					type    ="checkbox"
					checked ={ settings.enabled }
					onChange={ ( event ) => toggle( event.target.checked ) }
				/>
				<span>{ t( "enable" ) }</span>
			</label>
			{ settings.enabled && sourceFields.length === 0 && (
				<p className={ styles.formError } role="alert">
					{ t( "addSource" ) }
				</p>
			) }
			{ settings.enabled && sourceFields.length > 0 && (
				<fieldset className={ styles.suggestionSources }>
					<legend>{ t( "matchAgainst" ) }</legend>
					{ sourceFields.map( ( field ) => (
						<label key={ field.id }>
							<input
								type    ="checkbox"
								checked ={ settings.sourceFieldIds.includes( field.id ) }
								onChange={ ( event ) => toggleSource( field.id, event.target.checked ) }
							/>
							{ field.label }
						</label>
					) ) }
				</fieldset>
			) }
			{ settings.enabled && list && (
				<fieldset className={ styles.suggestionSources }>
					<legend>{ t( "keywordSource" ) }</legend>
					<label>
						<input type="radio" checked={ sharedList !== undefined } onChange={ chooseShared } />
						{ t( "sharedRules", { list: list.name } ) }
					</label>
					<label>
						<input type="radio" checked={ sharedList === undefined } onChange={ chooseCustom } />
						{ t( "customRules" ) }
					</label>
				</fieldset>
			) }
			{ settings.enabled && sharedList && (
				<div className={ styles.sharedRules } role="status">
					<p>
						{ listRules.length
							? t( "sharedSummary", {
									list: sharedList.name,
									keywords: _keywordCount( listRules ),
									values: listRules.length,
								} )
							: t( "sharedNone", { list: sharedList.name } ) }
					</p>
					{ discarded > 0 && <p>{ t( "customDiscarded", { count: discarded } ) }</p> }
					{ onManageLookups && (
						<Button variant="quiet" type="button" onClick={ onManageLookups }>
							{ t( "editInLookups" ) }
						</Button>
					) }
				</div>
			) }
			{ settings.enabled && !sharedList && (
				<LookupRulesEditor
					settings   ={ settings }
					label      ={ fieldLabel }
					options    ={ options }
					placeholder={ '{"version":1,"sourceFields":["merchant"],"rules":[]}' }
					parseImport={ parseImport }
					exportJson ={ () => exportLookupRulesJson( settings, options ) }
					onChange   ={ onChange }
				/>
			) }
		</section>
	);
}
