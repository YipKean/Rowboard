"use client";
import { Button } from "@/components/ui/button/Button";
import { useId, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import {
	CATEGORY_LOOKUP_FIELD_ID,
	PROJECTS_LOOKUP_ID,
	type FieldDefinition,
	type FieldType,
	type PrototypeState,
} from "./model";
import type { LookupDefinition, LookupSuggestionSettings } from "@/lib/review/types";
import { Modal } from "@/components/ui/dialog/Modal";
import SingleChoiceDropdown from "@/components/dropdown/SingleChoiceDropdown";
import LookupSuggestionSettingsEditor from "@/components/review/LookupSuggestionSettingsEditor";
import { MAX_NUMBER_PREFIX_LENGTH } from "./tableLayouts";
import { defaultSuggestionSettings, sourceFieldsFor } from "./reviewValues";
import styles from "./prototype.module.css";
import editorStyles from "@/components/review/reviewEditor.module.css";

export type FieldDraft = {
	label: string;
	type: FieldType;
	optionsText: string;
	prefix: string;
	choiceSource: "custom" | "lookup";
	lookupId: string;
	suggestionSettings?: LookupSuggestionSettings;
};
export default function FieldDialog( {
	opener,
	lookups,
	lookupOptions,
	sourceFields,
	editingField,
	draft,
	onDraftChange,
	onClose,
	onBack,
	onDiscard,
	onManageLookups,
	onSave,
	onAddAmount,
}: {
	opener: HTMLElement | null;
	lookups: LookupDefinition[];
	draft: FieldDraft;
	onDraftChange: ( changes: Partial<FieldDraft> ) => void;
	onClose: () => void;
	onBack?: () => void;
	onDiscard: () => void;
	onManageLookups: () => void;
	onSave: ( field: FieldDefinition, settings?: LookupSuggestionSettings ) => string | null;
	lookupOptions: PrototypeState["lookupOptions"];
	sourceFields: ReturnType<typeof sourceFieldsFor>;
	editingField: FieldDefinition | null;
	onAddAmount?: () => void;
} ) {
	const t                   = useTranslations( "review.fieldEditor" );
	const prototype           = useTranslations( "prototypes.transactionReview" );
	const [ error, setError ] = useState( "" );
	const id                  = useId();
	const needsOptions        = draft.type === "single-select" || draft.type === "multi-select";
	const selectedLookup      = lookups.find( ( lookup ) => lookup.id === draft.lookupId );

	return (
		<Modal
			title    ={ t( editingField ? "edit" : "add" ) }
			opener   ={ opener }
			onClose  ={ onClose }
			back     ={ onBack ? { label: t( "backToEditTable" ), onClick: onBack } : undefined }
			className={ draft.type === "lookup" ? editorStyles.lookupFieldModal : styles.fieldModal }
			footer   ={
				<>
					<Button type="button" onClick={ onDiscard }>
						{ t( "cancel" ) }
					</Button>
					<Button variant="primary" type="submit" form={ `${ id }-form` }>
						{ t( editingField ? "save" : "add" ) }
					</Button>
				</>
			}
		>
			<div className={ draft.type === "lookup" ? editorStyles.fieldEditorLayout : styles.fieldForm }>
				<div className={ styles.fieldForm }>
					<form
						id       ={ `${ id }-form` }
						className={ styles.fieldForm }
						onSubmit ={ ( event: FormEvent<HTMLFormElement> ) => {
							event.preventDefault();
							const usesLookup             =
								draft.type === "lookup" || ( needsOptions && draft.choiceSource === "lookup" );
							const field: FieldDefinition = {
								id: editingField?.id ?? `field-${ Date.now().toString( 36 ) }`,
								label: draft.label.trim(),
								type: draft.type,
								options:
									needsOptions && !usesLookup
										? draft.optionsText
												.split( /\r?\n/ )
												.map( ( item ) => item.trim() )
												.filter( Boolean )
										: [],
								optionsFromCategories: false,
								...( draft.type === "number" ? { prefix: draft.prefix.trim() } : {} ),
								...( usesLookup ? { lookupId: draft.lookupId } : {} ),
							};
							const result                 = onSave(
								field,
								draft.type === "lookup" ? draft.suggestionSettings : undefined
							);
							if ( result ) {
								setError( result );
							}
						} }
					>
						<label htmlFor={ `${ id }-label` }>
							{ t( "name" ) }
							<input
								id         ={ `${ id }-label` }
								data-modal-focus
								readOnly   ={
									editingField?.id === CATEGORY_LOOKUP_FIELD_ID ||
									editingField?.id === "amount"
								}
								value      ={ draft.label }
								placeholder={ prototype( "nameExample" ) }
								onChange   ={ ( event ) => {
									onDraftChange( { label: event.target.value } );
									setError( "" );
								} }
								maxLength  ={ 40 }
								required
							/>
						</label>
						<SingleChoiceDropdown
							label   ={ t( "type" ) }
							disabled={ Boolean( editingField ) }
							value   ={ draft.type }
							onChange={ ( value ) => {
								const type = value as FieldType;
								onDraftChange( {
									type,
									choiceSource: "custom",
									...( type === "lookup" && !draft.lookupId
										? { lookupId: PROJECTS_LOOKUP_ID }
										: {} ),
								} );
								setError( "" );
							} }
							options ={ [
								{ value: "single-select", label: t( "lookup" ) },
								{ value: "multi-select", label: prototype( "multiSelect" ) },
								{ value: "boolean", label: t( "boolean" ) },
								{ value: "text", label: t( "text" ) },
								{ value: "number", label: t( "number" ) },
								{ value: "date", label: t( "date" ) },
								{ value: "lookup", label: prototype( "lookup" ) },
							] }
						/>
						{ draft.type === "number" && (
							<label>
								{ t( "numberPrefix" ) }
								<input
									value      ={ draft.prefix }
									placeholder={ t( "numberExample" ) }
									maxLength  ={ MAX_NUMBER_PREFIX_LENGTH }
									onChange   ={ ( event ) => onDraftChange( { prefix: event.target.value } ) }
								/>
							</label>
						) }
						{ onAddAmount && (
							<Button type="button" onClick={ onAddAmount }>
								{ prototype( "addAmount" ) }
							</Button>
						) }
						{ ( needsOptions || draft.type === "lookup" ) && (
							<>
								<SingleChoiceDropdown
									disabled={ Boolean( editingField ) }
									label   ={
										draft.type === "lookup" ? prototype( "lookupList" ) : t( "choiceSource" )
									}
									value   ={
										needsOptions && draft.choiceSource === "custom"
											? "custom"
											: draft.lookupId
									}
									onChange={ ( value ) => {
										if ( value === "custom" ) {
											onDraftChange( { choiceSource: "custom" } );
										} else {
											onDraftChange( {
												choiceSource: "lookup",
												lookupId: value,
												suggestionSettings: undefined,
											} );
										}
										setError( "" );
									} }
									options ={ [
										...( needsOptions
											? [ { value: "custom", label: t( "ownOptions" ) } ]
											: [] ),
										...lookups.map( ( lookup ) => ( {
											value: lookup.id,
											label: prototype( "values", {
												name: lookup.name,
												count: lookup.values.length,
											} ),
										} ) ),
									] }
								/>
								{ needsOptions && draft.choiceSource === "custom" ? (
									<label htmlFor={ `${ id }-options` }>
										{ prototype( "optionsOnePerLine" ) }
										<textarea
											id         ={ `${ id }-options` }
											value      ={ draft.optionsText }
											placeholder={ prototype( "optionsExample" ) }
											onChange   ={ ( event ) =>
												onDraftChange( { optionsText: event.target.value } )
											}
											rows       ={ 4 }
											readOnly   ={ Boolean( editingField ) }
										/>
									</label>
								) : (
									<div className={ styles.lookupNotice }>
										<strong>{ selectedLookup?.name ?? prototype( "savedLookup" ) }</strong>
										<span>
											{ selectedLookup?.values.length
												? selectedLookup.values.join( " · " )
												: prototype( "noLookupValues" ) }
										</span>
										<span>{ prototype( "linkedValues" ) }</span>
									</div>
								) }
								{ !editingField && (
									<div className={ styles.fieldManageHelp }>
										<p>{ prototype( "manageLookups" ) }</p>
										<Button variant="quiet" type="button" onClick={ onManageLookups }>
											{ t( "openLookups" ) }
										</Button>
									</div>
								) }
							</>
						) }
					</form>
					{ editingField && <p className={ editorStyles.subtle }>{ prototype( "fixedType" ) }</p> }
				</div>
				{ draft.type === "lookup" && (
					<LookupSuggestionSettingsEditor
						key         ={ draft.lookupId }
						fieldLabel  ={ draft.label.trim() || prototype( "lookup" ) }
						settings    ={ draft.suggestionSettings ?? defaultSuggestionSettings( draft.lookupId ) }
						options     ={ lookupOptions[ draft.lookupId ] ?? [] }
						sourceFields={ sourceFields }
						onChange    ={ ( suggestionSettings ) => onDraftChange( { suggestionSettings } ) }
					/>
				) }
				{ error && (
					<p className={ editorStyles.formError } role="alert">
						{ error }
					</p>
				) }
			</div>
		</Modal>
	);
}
