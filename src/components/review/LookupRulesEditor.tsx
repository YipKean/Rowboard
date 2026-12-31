"use client";

import { Button } from "@/components/ui/button/Button";
import SettingsDisclosure from "@/components/ui/disclosure/SettingsDisclosure";
import ExpandingActionButton from "@/components/ui/expanding-button/ExpandingActionButton";
import { useUnsavedEditor } from "@/components/ui/unsaved/unsavedEditors";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import type { LookupOption, LookupSuggestionSettings } from "@/lib/review/types";
import {
	LookupRuleError,
	MAX_RULE_JSON_LENGTH,
	MAX_RULE_KEYWORDS,
	normalizeMatchText,
	previewLookupRuleImport,
	type ParsedRuleImport,
	type RuleImportOutcome,
} from "@/lib/review/smartLookup";
import { MAX_LOOKUP_NAME_LENGTH, MAX_LOOKUP_VALUE_LENGTH, MAX_LOOKUP_VALUES } from "@/lib/review/state";
import styles from "./reviewEditor.module.css";

// What an import would add: its rules, values the list lacks, and every option after it.
export type RulesImport = { imported: ParsedRuleImport; newValues: string[]; options: LookupOption[] };

export function useRuleIssueMessage( options: LookupOption[] ) {
	const t = useTranslations( "review.suggestionSettings" );
	return ( issue: LookupRuleError["issue"] ) => {
		switch ( issue.code ) {
			case "size":
				return t( issue.code, { max: MAX_RULE_JSON_LENGTH } );
			case "unknownSource":
				return t( issue.code, { label: issue.label } );
			case "mergeLimit":
				return t( issue.code, {
					label: options.find( ( option ) => option.id === issue.label )?.label ?? issue.label,
					max: MAX_RULE_KEYWORDS,
				} );
			case "repeatedOption":
				return t( issue.code, { position: issue.position, label: issue.label } );
			case "keywordCount":
				return t( issue.code, { position: issue.position, max: MAX_RULE_KEYWORDS } );
			case "invalidName":
				return t( issue.code, { max: MAX_LOOKUP_NAME_LENGTH } );
			case "valueLabel":
				return t( issue.code, { position: issue.position, max: MAX_LOOKUP_VALUE_LENGTH } );
			case "valueLimit":
				return t( issue.code, { max: MAX_LOOKUP_VALUES } );
			default:
				return "position" in issue ? t( issue.code, { position: issue.position } ) : t( issue.code );
		}
	};
}

// The keyword groups of a field's or a list's Smart Lookup rules, with JSON import and export.
export default function LookupRulesEditor( {
	settings,
	label,
	options,
	placeholder,
	parseImport,
	exportJson,
	onChange,
	defaultOpen = false,
}: {
	defaultOpen?: boolean;
	settings: LookupSuggestionSettings;
	label: string;
	options: LookupOption[];
	placeholder: string;
	parseImport: ( json: string ) => RulesImport;
	exportJson: () => string;
	// Returns an error message when the change could not be saved.
	onChange: ( settings: LookupSuggestionSettings, newValues: string[] ) => string | null | void;
} ) {
	const t                                 = useTranslations( "review.suggestionSettings" );
	const format                            = useFormatter();
	const jsonId                            = useId();
	const fileRef                           = useRef<HTMLInputElement>( null );
	const ruleIssueMessage                  = useRuleIssueMessage( options );
	const [ keywords, setKeywords ]         = useState<Record<string, string>>( {} );
	const [ optionSearch, setOptionSearch ] = useState( "" );
	const [ errors, setErrors ]             = useState<Record<string, string>>( {} );
	const [ json, setJson ]                 = useState( "" );
	const [ message, setMessage ]           = useState<{ text: string; error: boolean } | null>( null );
	const [ pending, setPending ]           = useState<RulesImport | null>( null );
	const preview                           = pending ? previewLookupRuleImport( settings, pending.imported, pending.options ) : null;
	const [ copyStatus, setCopyStatus ]     = useState( "" );
	// The export shown for copying by hand is not something the user wrote.
	const [ shownExport, setShownExport ]   = useState( "" );
	useUnsavedEditor(
		Object.values( keywords ).some( ( keyword ) => keyword.trim() ) || ( !!json.trim() && json !== shownExport )
	);
	// Returns whether the change was saved; a failure is shown beside that option.
	const updateRule                        = ( option: LookupOption, edit: ( current: string[] ) => string[] ) => {
		const rules        = settings.rules.filter( ( rule ) => rule.optionId !== option.id );
		const current      = settings.rules.find( ( rule ) => rule.optionId === option.id );
		const nextKeywords = edit( current?.keywords ?? [] );
		if ( nextKeywords.length ) {
			rules.push( {
				id: current?.id ?? `rule-${ option.id }`,
				optionId: option.id,
				keywords: nextKeywords,
				match: "contains",
			} );
		}
		const error        = onChange( { ...settings, rules }, [] ) || "";
		setErrors( ( values ) => ( { ...values, [ option.id ]: error } ) );
		return !error;
	};
	const keywordError                      = ( value: string, current: string[] ) => {
		if ( !value ) {
			return t( "keywordRequired" );
		}
		if ( value.length > 100 ) {
			return t( "keywordLength" );
		}
		if ( !normalizeMatchText( value ) ) {
			return t( "keywordText" );
		}
		if ( current.some( ( item ) => normalizeMatchText( item ) === normalizeMatchText( value ) ) ) {
			return t( "keywordDuplicate" );
		}
		return current.length >= MAX_RULE_KEYWORDS ? t( "keywordLimit", { count: MAX_RULE_KEYWORDS } ) : "";
	};
	const submitKeyword                     = ( event: FormEvent<HTMLFormElement>, option: LookupOption ) => {
		event.preventDefault();
		const value   = ( keywords[ option.id ] ?? "" ).trim();
		const current = settings.rules.find( ( rule ) => rule.optionId === option.id )?.keywords ?? [];
		const error   = keywordError( value, current );
		setErrors( ( values ) => ( { ...values, [ option.id ]: error } ) );
		if ( error ) {
			return;
		}
		if ( updateRule( option, ( currentKeywords ) => [ ...currentKeywords, value ] ) ) {
			setKeywords( ( values ) => ( { ...values, [ option.id ]: "" } ) );
		}
	};
	const editKeyword                       = ( optionId: string, value: string ) => {
		setKeywords( ( values ) => ( { ...values, [ optionId ]: value } ) );
		setErrors( ( values ) => ( { ...values, [ optionId ]: "" } ) );
	};
	const removeKeyword                     = ( option: LookupOption, index: number ) => {
		updateRule( option, ( current ) => current.filter( ( item, itemIndex ) => itemIndex !== index ) );
	};
	const outcomeError                      = ( outcome: RuleImportOutcome ) =>
		outcome.issue ? ruleIssueMessage( outcome.issue ) : t( "mergeFailed" );
	// What Merge or Replace would do, then the result.
	const outcomeSummary                    = ( mode: "merge" | "replace", outcome: RuleImportOutcome ) => {
		const result  = t( "result", { groups: outcome.optionGroups, keywords: outcome.keywordCount } );
		if ( mode === "merge" ) {
			const merge = t( "mergeSummary", {
				added: outcome.newKeywords,
				existing: outcome.existingKeywords,
				duplicates: outcome.duplicateKeywordsRemoved,
			} );
			return `${ merge } ${ result }`;
		}
		const replace = t( "replaceSummary", {
			imported: outcome.keywordCount,
			added: outcome.newKeywords,
			existing: outcome.existingKeywords,
			removed: outcome.currentKeywordsRemoved,
		} );
		return `${ replace } ${ result }`;
	};
	const outcomeConflicts                  = ( mode: "merge" | "replace", outcome: RuleImportOutcome ) =>
		outcome.conflicts.length > 0
			? t( "conflicts", { mode, conflicts: format.list( outcome.conflicts, { type: "unit" } ) } )
			: t( "noConflicts", { mode } );
	const search                            = optionSearch.trim().toLocaleLowerCase();
	const visibleOptions                    = options.filter( ( option ) => option.label.toLocaleLowerCase().includes( search ) );
	const keywordCount                      = settings.rules.reduce( ( count, rule ) => count + rule.keywords.length, 0 );
	const readImport                        = ( value: string ) => {
		setJson( value );
		setPending( null );
		setMessage( null );
	};
	const showError                         = ( text: string ) => setMessage( { text, error: true } );
	const previewImport                     = () => {
		try {
			setPending( parseImport( json ) );
			setMessage( null );
		} catch ( error ) {
			setPending( null );
			showError( error instanceof LookupRuleError ? ruleIssueMessage( error.issue ) : t( "unreadable" ) );
		}
	};
	const applyImport                       = ( mode: "merge" | "replace" ) => {
		const outcome = preview?.[ mode ];
		if ( !outcome?.settings || !pending ) {
			return;
		}
		try {
			const error = onChange( outcome.settings, pending.newValues );
			if ( error ) {
				showError( error );
				return;
			}
			setPending( null );
			setJson( "" );
			setMessage( { text: t( mode === "merge" ? "merged" : "replaced" ), error: false } );
		} catch {
			showError( t( "applyFailed" ) );
		}
	};
	const copyJson                          = async () => {
		const output = exportJson();
		try {
			await navigator.clipboard.writeText( output );
			setCopyStatus( t( "copied" ) );
		} catch {
			setJson( output );
			setShownExport( output );
			setCopyStatus( t( "clipboardFailed" ) );
		}
	};
	// A newly chosen file replaces the text, so a preview of the old text can no longer be applied.
	const readFile                          = async ( file: File | undefined ) => {
		if ( !file ) {
			return;
		}
		readImport( "" );
		if ( file.size > MAX_RULE_JSON_LENGTH ) {
			showError( t( "size", { max: MAX_RULE_JSON_LENGTH } ) );
			return;
		}
		readImport( await file.text() );
	};
	// Cleared after reading, so choosing the same file again still reads it.
	const chooseFile                        = ( event: ChangeEvent<HTMLInputElement> ) => {
		const file         = event.target.files?.[ 0 ];
		event.target.value = "";
		void readFile( file );
	};

	return (
		<SettingsDisclosure
			className  ={ styles.suggestionRules }
			title      ={ t( "rules", { count: keywordCount } ) }
			defaultOpen={ defaultOpen }
		>
			<div className={ styles.suggestionRuleGroups }>
				{ options.length >= 10 && (
					<input
						className  ={ styles.ruleSearch }
						aria-label ={ t( "search", { field: label } ) }
						value      ={ optionSearch }
						onChange   ={ ( event ) => setOptionSearch( event.target.value ) }
						placeholder={ t( "find" ) }
					/>
				) }
				{ visibleOptions.map( ( option ) => {
					const rule = settings.rules.find( ( item ) => item.optionId === option.id );
					return (
						<SettingsDisclosure
							key      ={ option.id }
							className={ styles.suggestionRuleGroup }
							title    ={ option.label }
							hint     ={ t( "keywordTotal", { count: rule?.keywords.length ?? 0 } ) }
						>
							<div className={ styles.ruleGroupBody }>
								{ rule?.keywords.length ? (
									<ul className={ styles.keywordTags }>
										{ rule.keywords.map( ( keyword, index ) => (
											<li key={ `${ keyword }-${ index }` }>
												{ keyword }
												<button
													type      ="button"
													aria-label={ t( "removeKeyword", {
														keyword,
														option: option.label,
													} ) }
													onClick   ={ () => removeKeyword( option, index ) }
												>
													×
												</button>
											</li>
										) ) }
									</ul>
								) : (
									<p className={ styles.subtle }>{ t( "noKeywords" ) }</p>
								) }
								<form
									className={ styles.keywordForm }
									onSubmit ={ ( event ) => submitKeyword( event, option ) }
								>
									<input
										aria-label ={ t( "addKeyword", { option: option.label } ) }
										value      ={ keywords[ option.id ] ?? "" }
										maxLength  ={ 120 }
										onChange   ={ ( event ) => editKeyword( option.id, event.target.value ) }
										placeholder={ t( "keywordExample" ) }
									/>
									<Button type="submit">{ t( "add" ) }</Button>
								</form>
								{ errors[ option.id ] && (
									<p className={ styles.formError } role="alert">
										{ errors[ option.id ] }
									</p>
								) }
							</div>
						</SettingsDisclosure>
					);
				} ) }
			</div>
			<div className={ styles.ruleImport }>
				<label htmlFor={ jsonId }>{ t( "paste" ) }</label>
				<textarea
					id         ={ jsonId }
					value      ={ json }
					onChange   ={ ( event ) => readImport( event.target.value ) }
					maxLength  ={ MAX_RULE_JSON_LENGTH }
					rows       ={ 5 }
					placeholder={ placeholder }
				/>
				<input
					ref     ={ fileRef }
					hidden
					type    ="file"
					accept  =".json,application/json"
					onChange={ chooseFile }
				/>
				<div className={ styles.ruleImportBar }>
					<ExpandingActionButton
						label        ={ t( "file" ) }
						expandedWidth={ 176 }
						icon         ={
							<svg aria-hidden="true" viewBox="0 0 24 24">
								<path d="M12 15V4M7 9l5-5 5 5M5 15v5h14v-5" />
							</svg>
						}
						onClick      ={ () => fileRef.current?.click() }
					/>
					<div className={ styles.ruleImportActions }>
						<Button type="button" onClick={ previewImport }>
							{ t( "preview" ) }
						</Button>
						<Button type="button" onClick={ copyJson }>
							{ t( "copy" ) }
						</Button>
					</div>
				</div>
				{ preview && pending && (
					<div className={ styles.importPreview } role="status">
						<p>
							{ t( "previewTotals", {
								groups: preview.imported.settings.rules.length,
								keywords: preview.imported.settings.rules.reduce(
									( count, rule ) => count + rule.keywords.length,
									0
								),
								duplicates: preview.imported.duplicateKeywords,
							} ) }
						</p>
						{ pending.newValues.length > 0 && (
							<p>
								{ t( "newValues", {
									count: pending.newValues.length,
									values: format.list( pending.newValues, { type: "unit" } ),
								} ) }
							</p>
						) }
						{ ( [ "merge", "replace" ] as const ).map( ( mode ) => {
							const outcome = preview[ mode ];
							return (
								<section key={ mode }>
									<strong>{ t( mode === "merge" ? "mergeEffect" : "replaceEffect" ) }</strong>
									{ outcome.error ? (
										<p>{ outcomeError( outcome ) }</p>
									) : (
										<>
											<p>{ outcomeSummary( mode, outcome ) }</p>
											<p>{ outcomeConflicts( mode, outcome ) }</p>
										</>
									) }
									<div className={ styles.ruleImportActions }>
										<Button
											type    ="button"
											disabled={ !outcome.settings }
											onClick ={ () => applyImport( mode ) }
										>
											{ t( mode ) }
										</Button>
									</div>
								</section>
							);
						} ) }
						<Button type="button" onClick={ () => setPending( null ) }>
							{ t( "cancel" ) }
						</Button>
					</div>
				) }
				{ message?.error && (
					<p className={ styles.formError } role="alert">
						{ message.text }
					</p>
				) }
				{ message && !message.error && (
					<p className={ styles.importNotice } role="status">
						{ message.text }
					</p>
				) }
				{ copyStatus && (
					<p className={ styles.importNotice } role="status">
						{ copyStatus }
					</p>
				) }
			</div>
		</SettingsDisclosure>
	);
}
