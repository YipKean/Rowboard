"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import SingleChoiceDropdown from "@/components/dropdown/SingleChoiceDropdown";
import ChoiceDropdown from "@/components/dropdown/ChoiceDropdown";
import { Modal } from "@/components/ui/dialog/Modal";
import { ModalPresence } from "@/components/ui/dialog/ModalPresence";
import { useUnsavedEditor } from "@/components/ui/unsaved/unsavedEditors";
import SettingsDisclosure from "@/components/ui/disclosure/SettingsDisclosure";
import ParsedNumberChoice from "./review/components/ParsedNumberChoice";
import { lookupOptions, MAX_LOOKUP_VALUES } from "./useDashboardReview";
import type { DashboardReview, ReviewField, ReviewValue } from "./useDashboardReview";
import type { ReviewResolution } from "./review/model/reviewState";
import styles from "./dashboardReviewCell.module.css";
import fieldStyles from "./reviewFields.module.css";

function inputDate( value: ReviewValue ) {
	if ( typeof value !== "string" && typeof value !== "number" ) {
		return "";
	}
	const date = new Date( value );
	return Number.isFinite( date.getTime() ) ? date.toISOString().slice( 0, 10 ) : "";
}

// A choice is only worth offering when the parser found more than one number.
function _numberChoices( resolution: ReviewResolution ) {
	const numbers = resolution.numbers;
	return numbers && numbers.length > 1 ? { ...resolution, numbers } : null;
}

export function useReviewValueLabel() {
	const t      = useTranslations( "review.cell" );
	const format = useFormatter();
	return ( value: ReviewValue, field: ReviewField ) => {
		if ( value === null ) {
			return t( "unassigned" );
		}
		if ( Array.isArray( value ) ) {
			return format.list( value, { type: "unit" } ) || t( "unassigned" );
		}
		if ( field.type === "boolean" ) {
			return t( value ? "yes" : "no" );
		}
		if ( typeof value === "number" ) {
			return ( field.numberPrefix ?? "" ) + format.number( value, { maximumFractionDigits: 20 } );
		}
		return String( value );
	};
}

export default function DashboardReviewCell( {
	field,
	record,
	recordId,
	recordLabel,
	review,
	pendingReview,
}: {
	field: ReviewField;
	record: Record<string, unknown>;
	recordId: string;
	recordLabel: string;
	review: DashboardReview;
	pendingReview: boolean;
} ) {
	const t                                 = useTranslations( "review.cell" );
	const valueLabel                        = useReviewValueLabel();
	const [ pickerOpener, setPickerOpener ] = useState<HTMLElement | null>( null );
	const lookupValueRef                    = useRef<HTMLButtonElement>( null );
	const hintId                            = useId();
	const resolution                        = review.resolve( field, recordId, record );
	const value                             = resolution.value;
	const names                             = { field: field.label, record: recordLabel };
	const label                             = t( "label", names );
	const lookup                            = review.lookups.find( ( item ) => item.id === field.lookupId );
	const options                           = lookup ? lookupOptions( lookup ) : [];
	const choiceOptions                     = field.options ?? options.map( ( option ) => option.label );
	const smartLookup                       = field.type === "lookup" && field.settings?.enabled === true;
	const selectedValues                    = Array.isArray( value )
		? value.filter( ( item ): item is string => typeof item === "string" )
		: typeof value === "string" && value
			? [ value ]
			: [];
	const baseStatusLabel                   = resolution.status === "none" ? "" : t( resolution.status );
	const statusLabel                       = resolution.negative
		? t( "madeNegative", { status: baseStatusLabel } )
		: baseStatusLabel;
	const savedLookup                       = field.type === "lookup" && !!field.lookupId;
	const canReset                          =
		resolution.status === "manual" ||
		resolution.status === "confirmed" ||
		resolution.status === "dismissed";
	const numberChoices                     = _numberChoices( resolution );
	const currentInputValue                 =
		field.type === "date"
			? inputDate( value )
			: typeof value === "string" || typeof value === "number"
				? String( value )
				: "";
	// The box saves when it is left, so until then a changed one holds text nothing has stored.
	const inputKey                          = `${ field.id }-${ recordId }-${ String( value ?? "" ) }`;
	const [ changedKey, setChangedKey ]     = useState<string | null>( null );
	useUnsavedEditor( changedKey === inputKey );

	return (
		<div className={ fieldStyles.reviewCell }>
			{ smartLookup ? (
				<div className={ styles.smartLookupCell }>
					<button
						ref             ={ lookupValueRef }
						type            ="button"
						className       ={ styles.smartLookupValue }
						data-tour       ="category"
						data-tour-record={ recordId }
						data-tour-status={ resolution.status }
						aria-label      ={ t( "change", { ...names, value: valueLabel( value, field ) } ) }
						aria-haspopup   ="dialog"
						title           ={ t( "chooseForRecord", names ) }
						onClick         ={ ( event ) => setPickerOpener( event.currentTarget ) }
					>
						<span>{ valueLabel( value, field ) }</span>
						<svg viewBox="0 0 18 18" aria-hidden="true">
							<path d="m4 7 5 5 5-5" />
						</svg>
					</button>
					{ resolution.status === "suggested" && value !== null && (
						<button
							type      ="button"
							className ={ styles.confirmSuggestion }
							aria-label={ t( "confirmForRecord", names ) }
							title     ={ t( "confirmField", { field: field.label } ) }
							onClick   ={ () => {
								review.confirm( field, recordId, value );
								window.requestAnimationFrame( () => {
									if ( document.activeElement !== document.body ) {
										return;
									}
									lookupValueRef.current?.focus( { preventScroll: true } );
								} );
							} }
						>
							<svg viewBox="0 0 16 16" aria-hidden="true">
								<path d="m3.5 8.2 3 3 6-6.4" />
							</svg>
						</button>
					) }
					{ resolution.status === "suggested" && (
						<span className={ styles.smartLookupStatus } data-status="suggested">
							{ t( "needsReview" ) }
						</span>
					) }
					{ resolution.status === "conflict" && (
						<span className={ styles.smartLookupStatus } data-status="conflict">
							{ t( "conflict" ) }
						</span>
					) }
					{ ( resolution.status === "manual" ||
						resolution.status === "confirmed" ||
						resolution.status === "dismissed" ) && (
						<span className={ styles.smartLookupStatus }>{ statusLabel }</span>
					) }
					<ModalPresence>
						{ pickerOpener && (
							<SmartLookupPicker
								field        ={ field }
								recordId     ={ recordId }
								recordLabel  ={ recordLabel }
								value        ={ value }
								resolution   ={ resolution }
								options      ={ options }
								review       ={ review }
								pendingReview={ pendingReview }
								record       ={ record }
								opener       ={ pickerOpener }
								onClose      ={ () => setPickerOpener( null ) }
							/>
						) }
					</ModalPresence>
				</div>
			) : field.type === "lookup" || field.type === "multiple" ? (
				<ChoiceDropdown
					label      ={ label }
					placeholder={ t( "choose" ) }
					options    ={ choiceOptions }
					values     ={ selectedValues }
					multiple   ={ field.type === "multiple" }
					onChange   ={ ( next ) =>
						review.assign( field, recordId, field.type === "multiple" ? next : ( next[ 0 ] ?? null ) )
					}
				/>
			) : field.type === "boolean" ? (
				<SingleChoiceDropdown
					label    ={ label }
					showLabel={ false }
					value    ={ String( value ?? "" ) }
					options  ={ [
						{ value: "", label: t( "notSet" ) },
						{ value: "true", label: t( "yes" ) },
						{ value: "false", label: t( "no" ) },
					] }
					onChange ={ ( next ) => review.assign( field, recordId, next === "" ? null : next === "true" ) }
				/>
			) : (
				<div className={ styles.reviewInputWrap }>
					{ field.type === "number" && field.numberPrefix && (
						<span aria-hidden="true">{ field.numberPrefix }</span>
					) }
					<input
						key             ={ inputKey }
						className       ={ fieldStyles.reviewInput }
						aria-label      ={ label }
						aria-describedby={ hintId }
						type            ={ field.type }
						step            ={ field.type === "number" ? "any" : undefined }
						defaultValue    ={ currentInputValue }
						onChange        ={ ( event ) =>
							setChangedKey( event.target.value === currentInputValue ? null : inputKey )
						}
						onBlur          ={ ( event ) => {
							setChangedKey( null );
							const raw  = event.currentTarget.value;
							if ( field.type === "number" ) {
								const next          = raw.trim() ? Number( raw ) : null;
								const currentNumber = typeof value === "number" ? value : null;
								if ( next === currentNumber || ( next !== null && !Number.isFinite( next ) ) ) {
									return;
								}
								review.assign( field, recordId, next );
								return;
							}
							if ( field.type === "date" ) {
								if ( raw === currentInputValue ) {
									return;
								}
								const next = raw.trim() || null;
								review.assign( field, recordId, next );
								return;
							}
							const next = raw.trim();
							if ( next === currentInputValue ) {
								return;
							}
							review.assign( field, recordId, next || null );
						} }
					/>
					<span id={ hintId } className={ styles.visuallyHidden }>
						{ field.type === "number"
							? field.numberPrefix
								? t( "optionalNumberPrefix", { prefix: field.numberPrefix } )
								: t( "optionalNumber" )
							: field.type === "date"
								? t( "optionalDate" )
								: t( "optionalText" ) }
					</span>
				</div>
			) }
			{ !savedLookup && resolution.status !== "none" && (
				<span className={ fieldStyles.reviewStatus } data-status={ resolution.status }>
					{ statusLabel }
				</span>
			) }
			{ !savedLookup && ( numberChoices || canReset ) && (
				<div className={ fieldStyles.reviewActions }>
					{ numberChoices && (
						<ParsedNumberChoice
							field      ={ field }
							recordId   ={ recordId }
							recordLabel={ recordLabel }
							resolution ={ numberChoices }
							review     ={ review }
						/>
					) }
					{ canReset && (
						<button
							type      ="button"
							aria-label={ t( "resetForRecord", names ) }
							onClick   ={ () => review.reset( field, recordId ) }
						>
							{ t( "reset" ) }
						</button>
					) }
				</div>
			) }
		</div>
	);
}

function SmartLookupPicker( {
	field,
	recordId,
	recordLabel,
	value,
	resolution,
	options,
	review,
	pendingReview,
	record,
	opener,
	onClose,
}: {
	field: ReviewField;
	recordId: string;
	recordLabel: string;
	value: ReviewValue;
	resolution: ReturnType<DashboardReview["resolve"]>;
	options: ReturnType<typeof lookupOptions>;
	review: DashboardReview;
	pendingReview: boolean;
	record: Record<string, unknown>;
	opener: HTMLElement | null;
	onClose: () => void;
} ) {
	const t                         = useTranslations( "review.cell" );
	const locale                    = useLocale();
	const valueLabel                = useReviewValueLabel();
	const names                     = { field: field.label, record: recordLabel };
	const [ search, setSearch ]     = useState( "" );
	const [ error, setError ]       = useState( "" );
	const [ saveRule, setSaveRule ] = useState( false );
	const searchId                  = useId();
	const trimmedSearch             = search.trim();
	const visibleOptions            = options.filter( ( option ) =>
		option.label.toLocaleLowerCase().includes( trimmedSearch.toLocaleLowerCase() )
	);
	const duplicate                 = options.some(
		( option ) => option.label.toLocaleLowerCase() === trimmedSearch.toLocaleLowerCase()
	);
	const explicitStatus            = review.getReviewStatus( field.datasetId, recordId );
	const selectedReviewStatus      = explicitStatus ?? ( pendingReview ? "needs-review" : "" );
	const ruleSources               = review.lookupRuleSources( field, recordId, record );
	const hasRuleSourceText         = ruleSources.some( ( source ) => source.text.trim() );
	const isAssigned                = resolution.status === "manual" || resolution.status === "confirmed";
	const currentRuleValue          =
		isAssigned && typeof value === "string" && value.trim()
			? options.find( ( option ) => option.label === value )?.label
			: undefined;
	const saveRuleOnPick            = !currentRuleValue && saveRule;
	const canSaveRule               = review.canSaveLookupRule && hasRuleSourceText;
	const canOfferSaveRule          = ( field.settings?.sourceFieldIds.length ?? 0 ) > 0;
	const canReset                  =
		resolution.status === "manual" ||
		resolution.status === "confirmed" ||
		resolution.status === "dismissed";

	const createOption = () => {
		if ( !trimmedSearch ) {
			return;
		}
		if ( options.length >= MAX_LOOKUP_VALUES ) {
			setError( t( "optionLimit", { count: MAX_LOOKUP_VALUES } ) );
			return;
		}
		const message = review.createAndAssignOption( field, recordId, trimmedSearch );
		if ( message ) {
			setError( message );
			return;
		}
		if ( saveRuleOnPick && opener ) {
			review.openLookupRule( field, recordId, trimmedSearch, record, opener );
		}
		onClose();
	};

	const chooseOption = ( optionLabel: string ) => {
		const assigned = review.assign( field, recordId, optionLabel );
		if ( assigned && saveRuleOnPick && opener ) {
			review.openLookupRule( field, recordId, optionLabel, record, opener );
		}
		onClose();
	};

	function createRuleFromRecord() {
		if ( !canSaveRule || !currentRuleValue || !opener ) {
			return;
		}
		review.openLookupRule( field, recordId, currentRuleValue, record, opener );
		onClose();
	}

	function ruleHint() {
		if ( !review.canSaveLookupRule ) {
			return t( "saveRuleRestricted" );
		}
		if ( !hasRuleSourceText ) {
			return t( "saveRuleNoSourceText", {
				sources: ruleSources.map( ( source ) => source.label ).join( ", " ),
			} );
		}
		return currentRuleValue ? "" : t( "saveRuleFromRecordHint" );
	}

	const saveRuleHint = ruleHint();

	return (
		<Modal
			title    ={ t( "chooseField", { field: field.label } ) }
			opener   ={ opener }
			onClose  ={ onClose }
			className={ styles.smartLookupDialog }
		>
			<p className={ styles.smartLookupIntro }>
				{ t( "pickerContext", { record: recordLabel, value: valueLabel( value, field ) } ) }
			</p>
			{ resolution.status === "suggested" && (
				<section className={ styles.smartLookupSuggestion } aria-label={ t( "suggestedValue" ) }>
					<div>
						<strong>{ valueLabel( value, field ) }</strong>
						<span>
							{ resolution.term ? t( "match", { term: resolution.term } ) : t( "suggested" ) }
						</span>
					</div>
					<button
						type     ="button"
						className={ styles.confirmButton }
						onClick  ={ () => {
							review.confirm( field, recordId, value );
							onClose();
						} }
					>
						{ t( "confirm" ) }
					</button>
				</section>
			) }
			{ resolution.status === "conflict" && (
				<section className={ styles.smartLookupConflict } role="status">
					<strong>{ t( "conflict" ) }</strong>
					<p>{ t( "matchedTerms", { terms: resolution.term || t( "noMatch" ) } ) }</p>
					{ resolution.candidates?.length ? (
						<ul>
							{ resolution.candidates.map( ( candidate ) => (
								<li key={ candidate }>{ candidate }</li>
							) ) }
						</ul>
					) : (
						<p>{ t( "chooseFromList" ) }</p>
					) }
				</section>
			) }
			<label className={ styles.smartLookupSearch } htmlFor={ searchId }>
				{ t( "search", { field: field.label.toLocaleLowerCase( locale ) } ) }
				<div>
					<input
						id          ={ searchId }
						data-modal-focus
						value       ={ search }
						maxLength   ={ 40 }
						autoComplete="off"
						placeholder ={ t( "findOrCreate" ) }
						onChange    ={ ( event ) => {
							setSearch( event.target.value );
							setError( "" );
						} }
					/>
					<button
						type     ="button"
						className={ styles.createButton }
						data-tour="create-category"
						disabled ={ !trimmedSearch || duplicate || options.length >= MAX_LOOKUP_VALUES }
						onClick  ={ createOption }
					>
						{ t( "createAndAssign" ) }
					</button>
				</div>
			</label>
			{ error && (
				<p className={ styles.error } role="alert">
					{ error }
				</p>
			) }
			<div
				className ={ styles.smartLookupOptions }
				role      ="group"
				aria-label={ t( "options", { field: field.label } ) }
			>
				{ visibleOptions.map( ( option ) => (
					<button
						key         ={ option.id }
						type        ="button"
						data-tour-option
						aria-pressed={ value === option.label }
						onClick     ={ () => chooseOption( option.label ) }
					>
						{ option.label }
					</button>
				) ) }
				{ visibleOptions.length === 0 && <p>{ t( "noResults" ) }</p> }
			</div>
			<div className={ styles.reviewStatusControl }>
				<SingleChoiceDropdown
					label   ={ t( "recordStatus" ) }
					value   ={ selectedReviewStatus }
					options ={ [
						{ value: "", label: t( "noOverride" ) },
						{ value: "needs-review", label: t( "needsReview" ) },
						{ value: "reviewed", label: t( "reviewed" ) },
					] }
					onChange={ ( next ) =>
						review.setReviewStatus(
							field.datasetId,
							recordId,
							next === "" ? undefined : ( next as "needs-review" | "reviewed" )
						)
					}
				/>
				<small>
					{ pendingReview && explicitStatus === undefined ? t( "inferredStatus" ) : t( "statusScope" ) }
				</small>
			</div>
			<SettingsDisclosure
				title    ={ t( "advanced" ) }
				hint     ={ t( "advancedHint" ) }
				className={ styles.smartLookupAdvanced }
			>
				<div className={ styles.smartLookupAdvancedActions }>
					{ ( resolution.status === "suggested" || resolution.status === "conflict" ) &&
						resolution.fingerprint && (
							<button
								type      ="button"
								aria-label={ t( "dismissForRecord", names ) }
								onClick   ={ () => review.dismiss( field, recordId, resolution.fingerprint! ) }
							>
								{ t( "dismiss" ) }
							</button>
						) }
					<button
						type      ="button"
						aria-label={ t( "clearForRecord", names ) }
						onClick   ={ () => review.assign( field, recordId, null ) }
					>
						{ t( "clear" ) }
					</button>
					{ canReset && (
						<button
							type      ="button"
							aria-label={ t( "resetAutomaticForRecord", names ) }
							onClick   ={ () => review.reset( field, recordId ) }
						>
							{ t( "resetAutomatic" ) }
						</button>
					) }
					{ canOfferSaveRule && (
						<div className={ styles.saveRuleChoice }>
							{ currentRuleValue ? (
								<button
									type         ="button"
									disabled     ={ !canSaveRule }
									aria-haspopup="dialog"
									onClick      ={ createRuleFromRecord }
								>
									{ t( "createRuleFromRecord" ) }
								</button>
							) : (
								<label>
									<input
										type     ="checkbox"
										data-tour="with-rule"
										checked  ={ saveRule }
										disabled ={ !canSaveRule }
										onChange ={ ( event ) => setSaveRule( event.target.checked ) }
									/>
									<span>{ t( "saveRuleFromRecord" ) }</span>
								</label>
							) }
							{ saveRuleHint && <p>{ saveRuleHint }</p> }
						</div>
					) }
				</div>
			</SettingsDisclosure>
		</Modal>
	);
}
