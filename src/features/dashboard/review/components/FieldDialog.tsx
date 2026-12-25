"use client";
import { Button } from "@/components/ui/button/Button";
import { useEffect, useId, useRef, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Modal } from "@/components/ui/dialog/Modal";
import SingleChoiceDropdown from "@/components/dropdown/SingleChoiceDropdown";
import ChartFilterEditor from "@/components/charts/ChartFilterEditor";
import { newCondition } from "@/lib/dashboard/filterDraft";
import type { PreFilterField } from "@/lib/dashboard/preFilters";
import LookupSuggestionSettingsEditor from "@/components/review/LookupSuggestionSettingsEditor";
import editorStyles from "@/components/review/reviewEditor.module.css";
import { lookupOptions, type DashboardReview } from "../../useDashboardReview";
import { defaultLookupSettings, fieldTypes, type FieldDraft } from "../model/fieldDraft";
import type { ReviewField } from "../model/reviewState";
import styles from "../../reviewFields.module.css";

export type FieldDialogError = {
	message: string;
	field?: "name" | "list" | "options" | "parser" | "negative";
};

export default function FieldDialog( {
	draft,
	editing,
	lookups,
	optionsByLookup,
	sourceFields,
	parseSources,
	ruleFields,
	opener,
	onChange,
	onClose,
	onBack,
	onCancel,
	onManageLookups,
	onSave,
	error,
}: {
	draft: FieldDraft;
	editing: boolean;
	lookups: DashboardReview["lookups"];
	optionsByLookup: { id: string; options: ReturnType<typeof lookupOptions> }[];
	sourceFields: { id: string; label: string }[];
	parseSources: { id: string; label: string }[];
	ruleFields: PreFilterField[];
	opener: HTMLElement | null;
	onChange: ( changes: Partial<FieldDraft> ) => void;
	onClose: () => void;
	onBack?: () => void;
	onCancel: () => void;
	onManageLookups?: () => void;
	onSave: ( event: FormEvent<HTMLFormElement> ) => void;
	error: FieldDialogError | null;
} ) {
	const t                = useTranslations( "review.fieldEditor" );
	const fieldSortCopy    = useTranslations( "review.fieldSort" );
	const labelId          = useId();
	const formId           = `${ labelId }-form`;
	const errorId          = `${ labelId }-error`;
	const labelInputRef    = useRef<HTMLInputElement>( null );
	const optionsInputRef  = useRef<HTMLTextAreaElement>( null );
	const listSourceRef    = useRef<HTMLDivElement>( null );
	const parserSourceRef  = useRef<HTMLDivElement>( null );
	const negativeRuleRef  = useRef<HTMLDivElement>( null );
	const selectedLookup   = lookups.find( ( lookup ) => lookup.id === draft.lookupId );
	const selectedOptions  = optionsByLookup.find( ( item ) => item.id === draft.lookupId )?.options ?? [];
	const usesChoices      = draft.type === "lookup" || draft.type === "multiple";
	const usesLookup       = usesChoices && draft.choiceSource === "lookup";
	const savedLookupType  = "saved-lookup";
	const fieldTypeValue   = draft.type === "lookup" && usesLookup ? savedLookupType : draft.type;
	const fieldTypeOptions = fieldTypes.flatMap( ( value ) =>
		value === "lookup"
			? [
					{ value, label: t( value ) },
					{ value: savedLookupType, label: fieldSortCopy( "lookup" ) },
				]
			: [ { value, label: t( value ) } ]
	);
	const smartSettings    =
		usesLookup && draft.type === "lookup" && selectedLookup
			? draft.settings?.lookupId === draft.lookupId
				? draft.settings
				: defaultLookupSettings( draft.lookupId )
			: null;

	useEffect( () => {
		if ( !error ) {
			return;
		}
		const targets = {
			name: labelInputRef.current,
			options: optionsInputRef.current,
			list: listSourceRef.current?.querySelector<HTMLButtonElement>( "button" ),
			parser: parserSourceRef.current?.querySelector<HTMLButtonElement>( "button" ),
			negative: negativeRuleRef.current?.querySelector<HTMLButtonElement>( "button" ),
		};
		targets[ error.field ?? "name" ]?.focus( { preventScroll: true } );
	}, [ error ] );

	// Turning the rule on starts with one condition to fill in.
	function toggleNegativeRule( negativeRule: boolean ) {
		if ( !negativeRule || draft.negativeWhen.length > 0 || ruleFields.length === 0 ) {
			onChange( { negativeRule } );
			return;
		}
		onChange( { negativeRule, negativeWhen: [ newCondition( ruleFields[ 0 ] ) ] } );
	}

	return (
		<Modal
			title    ={ t( editing ? "edit" : "add" ) }
			opener   ={ opener }
			onClose  ={ onClose }
			back     ={ onBack ? { label: t( "backToEditTable" ), onClick: onBack } : undefined }
			className={ smartSettings ? styles.fieldEditorDialogWide : styles.fieldEditorDialog }
			footer   ={
				<>
					<Button type="button" onClick={ onCancel }>
						{ t( "cancel" ) }
					</Button>
					<Button variant="primary" type="submit" form={ formId }>
						{ t( editing ? "save" : "add" ) }
					</Button>
				</>
			}
		>
			<div
				className={
					smartSettings
						? `${ styles.fieldDialogContent } ${ styles.fieldDialogContentWide }`
						: styles.fieldDialogContent
				}
			>
				<form id={ formId } onSubmit={ onSave } className={ styles.fieldForm }>
					<p className={ styles.fieldScope }>{ t( "scope" ) }</p>
					<label>
						{ t( "name" ) }
						<input
							ref             ={ labelInputRef }
							data-modal-focus
							value           ={ draft.label }
							maxLength       ={ 100 }
							aria-invalid    ={ Boolean( error ) || undefined }
							aria-describedby={ error ? errorId : undefined }
							onChange        ={ ( event ) => onChange( { label: event.target.value } ) }
						/>
					</label>
					<SingleChoiceDropdown
						label   ={ t( "type" ) }
						value   ={ fieldTypeValue }
						disabled={ editing }
						onChange={ ( selectedType ) => {
							const type =
								selectedType === savedLookupType
									? "lookup"
									: ( selectedType as ReviewField["type"] );
							onChange( {
								type,
								...( selectedType === savedLookupType
									? { choiceSource: "lookup" as const }
									: type === "lookup"
										? { choiceSource: "options" as const }
										: {} ),
								settings:
									type === "lookup" && draft.lookupId
										? defaultLookupSettings( draft.lookupId )
										: undefined,
							} );
						} }
						options ={ fieldTypeOptions }
					/>
					{ draft.type === "number" && (
						<label>
							{ t( "numberPrefix" ) }
							<input
								value      ={ draft.numberPrefix }
								maxLength  ={ 20 }
								placeholder={ t( "numberExample" ) }
								onChange   ={ ( event ) => onChange( { numberPrefix: event.target.value } ) }
							/>
						</label>
					) }
					{ draft.type === "number" && (
						<div className={ styles.parserSetting }>
							<label className={ editorStyles.suggestionToggle }>
								<input
									type    ="checkbox"
									checked ={ draft.parseNumber && parseSources.length > 0 }
									disabled={ parseSources.length === 0 }
									onChange={ ( event ) => onChange( { parseNumber: event.target.checked } ) }
								/>
								<span>{ t( "allowParser" ) }</span>
							</label>
							{ draft.parseNumber && parseSources.length > 0 && (
								<div ref={ parserSourceRef }>
									<SingleChoiceDropdown
										label      ={ t( "parseFrom" ) }
										value      ={ draft.parseFrom }
										placeholder={ t( "chooseParseSource" ) }
										options    ={ parseSources.map( ( field ) => ( {
											value: field.id,
											label: field.label,
										} ) ) }
										onChange   ={ ( parseFrom ) => onChange( { parseFrom } ) }
									/>
								</div>
							) }
							<small>{ t( parseSources.length ? "parserNote" : "parserNoSources" ) }</small>
						</div>
					) }
					{ draft.type === "number" && draft.parseNumber && parseSources.length > 0 && (
						<div ref={ negativeRuleRef } className={ styles.parserSetting }>
							<label className={ editorStyles.suggestionToggle }>
								<input
									type    ="checkbox"
									checked ={ draft.negativeRule }
									disabled={ ruleFields.length === 0 && !draft.negativeRule }
									onChange={ ( event ) => toggleNegativeRule( event.target.checked ) }
								/>
								<span>{ t( "negativeRule" ) }</span>
							</label>
							{ draft.negativeRule ? (
								<ChartFilterEditor
									copy      ="review.negativeRule"
									fields    ={ ruleFields }
									conditions={ draft.negativeWhen }
									onChange  ={ ( negativeWhen ) => onChange( { negativeWhen } ) }
								/>
							) : (
								ruleFields.length === 0 && <small>{ t( "negativeRuleNoFields" ) }</small>
							) }
						</div>
					) }
					{ usesChoices && (
						<>
							<SingleChoiceDropdown
								label   ={ t( "choiceSource" ) }
								value   ={ draft.choiceSource }
								onChange={ ( value ) =>
									onChange( { choiceSource: value as FieldDraft["choiceSource"] } )
								}
								options ={ [
									{ value: "options", label: t( "ownOptions" ) },
									{ value: "lookup", label: t( "savedList" ) },
								] }
							/>
							{ usesLookup ? (
								<div ref={ listSourceRef }>
									<SingleChoiceDropdown
										label      ={ t( "savedList" ) }
										value      ={ draft.lookupId }
										placeholder={ t( "chooseList" ) }
										onChange   ={ ( lookupId ) =>
											onChange( {
												lookupId,
												settings:
													draft.type === "lookup"
														? defaultLookupSettings( lookupId )
														: undefined,
											} )
										}
										options    ={ lookups.map( ( lookup ) => ( {
											value: lookup.id,
											label: lookup.name,
										} ) ) }
									/>
								</div>
							) : (
								<label>
									{ t( "options" ) }
									<textarea
										ref             ={ optionsInputRef }
										value           ={ draft.optionsText }
										rows            ={ 5 }
										maxLength       ={ 1800 }
										aria-invalid    ={ Boolean( error ) || undefined }
										aria-describedby={ error ? errorId : undefined }
										placeholder     ={ t( "optionExample" ) }
										onChange        ={ ( event ) => onChange( { optionsText: event.target.value } ) }
									/>
									<small>{ t( "optionLimit" ) }</small>
								</label>
							) }
							{ usesLookup && ( !selectedLookup || selectedOptions.length === 0 ) && (
								<div className={ styles.lookupEmpty }>
									<p>
										{ lookups.length === 0
											? t( "noLists" )
											: selectedLookup
												? t( "emptyList" )
												: t( "listHint" ) }
									</p>
									{ onManageLookups && (
										<Button variant="quiet" type="button" onClick={ onManageLookups }>
											{ t( "openLookups" ) }
										</Button>
									) }
								</div>
							) }
						</>
					) }
					{ error && (
						<p id={ errorId } className={ styles.error } role="alert">
							{ error.message }
						</p>
					) }
				</form>
				{ smartSettings && (
					<div className={ styles.smartSettingsPane }>
						<LookupSuggestionSettingsEditor
							settings       ={ smartSettings }
							fieldLabel     ={ draft.label.trim() || t( "newField" ) }
							options        ={ selectedOptions }
							sourceFields   ={ sourceFields }
							list           ={ selectedLookup }
							onManageLookups={ onManageLookups }
							onChange       ={ ( settings ) => onChange( { settings } ) }
						/>
					</div>
				) }
			</div>
		</Modal>
	);
}
