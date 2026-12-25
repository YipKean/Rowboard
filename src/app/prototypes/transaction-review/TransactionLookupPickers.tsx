"use client";
import { Button } from "@/components/ui/button/Button";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";
import { MAX_LOOKUP_VALUE_LENGTH, type Category, type Transaction, type FieldDefinition } from "./model";
import { matchLookupSuggestion } from "@/lib/review/smartLookup";
import type { LookupResolution } from "./reviewValues";
import type { LookupOption } from "@/lib/review/types";
import { Modal } from "@/components/ui/dialog/Modal";
import SettingsDisclosure from "@/components/ui/disclosure/SettingsDisclosure";
import SingleChoiceDropdown from "@/components/dropdown/SingleChoiceDropdown";
import ExpandingActionButton from "@/components/ui/expanding-button/ExpandingActionButton";
import ActionIcon from "@/components/ui/icons/ActionIcon";
import styles from "./prototype.module.css";
import editorStyles from "@/components/review/reviewEditor.module.css";

function AdvancedActions( { children }: { children: ReactNode } ) {
	const t = useTranslations( "review.cell" );
	return (
		<SettingsDisclosure title={ t( "advanced" ) } className={ styles.advancedLookupActions }>
			<div className={ styles.advancedActionsBody }>{ children }</div>
		</SettingsDisclosure>
	);
}

export function CategoryPicker( {
	transaction,
	category,
	categories,
	options,
	match,
	reviewStatus,
	opener,
	onClose,
	onAssign,
	onClear,
	onAutomatic,
	onConfirmSuggestion,
	onDismissSuggestion,
	onReviewStatusChange,
}: {
	transaction: Transaction;
	category: Category | null;
	categories: Category[];
	options: LookupOption[];
	match: ReturnType<typeof matchLookupSuggestion>;
	reviewStatus: "needs-review" | "reviewed";
	opener: HTMLElement | null;
	onClose: () => void;
	onAssign: ( category: Category, saveRule: boolean ) => void;
	onClear: () => void;
	onAutomatic: () => void;
	onConfirmSuggestion: () => void;
	onDismissSuggestion: () => void;
	onReviewStatusChange: ( status: "needs-review" | "reviewed" ) => void;
} ) {
	const t                         = useTranslations( "prototypes.transactionReview" );
	const cell                      = useTranslations( "review.cell" );
	const format                    = useFormatter();
	const [ search, setSearch ]     = useState( "" );
	const [ error, setError ]       = useState( "" );
	const [ saveRule, setSaveRule ] = useState( false );
	const filtered                  = categories.filter( ( item ) =>
		item.toLocaleLowerCase().includes( search.trim().toLocaleLowerCase() )
	);
	const trimmedSearch             = search.trim();
	const searchMatchesCategory     = categories.some(
		( item ) => item.toLocaleLowerCase() === trimmedSearch.toLocaleLowerCase()
	);
	const searchId                  = useId();
	const createAndAssign           = ( value: string ) => {
		const trimmed = value.trim();
		if ( !trimmed ) {
			setError( t( "categoryNameRequired" ) );
			return;
		}
		if ( trimmed.length > 40 ) {
			setError( t( "categoryNameLength" ) );
			return;
		}
		if ( categories.some( ( item ) => item.toLocaleLowerCase() === trimmed.toLocaleLowerCase() ) ) {
			setError( t( "categoryDuplicate" ) );
			return;
		}
		if ( categories.length >= 30 ) {
			setError( t( "categoryLimit" ) );
			return;
		}
		onAssign( trimmed, saveRule );
	};

	return (
		<Modal title={ t( "chooseCategory" ) } opener={ opener } onClose={ onClose } className={ styles.categoryModal }>
			<p className={ editorStyles.modalIntro }>
				{ cell( "pickerContext", {
					record: transaction.merchant,
					value: category ?? t( "uncategorised" ),
				} ) }
			</p>
			{ match.kind === "single" && (
				<section className={ styles.smartSuggestionPanel } aria-label={ t( "suggestedCategory" ) }>
					<div>
						<strong>{ options.find( ( option ) => option.id === match.optionId )?.label }</strong>
						<span>{ cell( "match", { term: match.term } ) }</span>
					</div>
					<Button variant="primary" type="button" onClick={ onConfirmSuggestion }>
						{ cell( "confirm" ) }
					</Button>
				</section>
			) }
			{ match.kind === "multiple" && (
				<p className={ styles.multipleSuggestions } role="status">
					{ t( "categoryConflicts", {
						values: format.list(
							match.optionIds
								.map( ( id ) => options.find( ( option ) => option.id === id )?.label )
								.filter( ( label ): label is string => Boolean( label ) ),
							{ type: "unit" }
						),
					} ) }
				</p>
			) }
			<label className={ styles.searchLabel } htmlFor={ searchId }>
				{ t( "searchCategories" ) }
			</label>
			<div className={ styles.categorySearchRow }>
				<input
					id          ={ searchId }
					data-modal-focus
					className   ={ styles.searchInput }
					value       ={ search }
					placeholder ={ t( "findCategory" ) }
					maxLength   ={ 40 }
					onChange    ={ ( event ) => {
						setSearch( event.target.value );
						setError( "" );
					} }
					autoComplete="off"
				/>
				<ExpandingActionButton
					label        ={ t( "createCategory" ) }
					icon         ={ <ActionIcon action="add" /> }
					expandedWidth={ 172 }
					disabled     ={ !trimmedSearch || searchMatchesCategory }
					onClick      ={ () => createAndAssign( trimmedSearch ) }
				/>
			</div>
			{ error && (
				<p className={ editorStyles.formError } role="alert">
					{ error }
				</p>
			) }
			<div className={ styles.categoryChoices } aria-label={ t( "categories" ) }>
				{ filtered.map( ( item ) => (
					<button
						key         ={ item }
						type        ="button"
						className   ={ styles.categoryChoice }
						aria-pressed={ category === item }
						onClick     ={ () => onAssign( item, saveRule ) }
					>
						{ item }
					</button>
				) ) }
				{ filtered.length === 0 && <p className={ editorStyles.subtle }>{ t( "noCategories" ) }</p> }
			</div>
			{ transaction.suggestion && match.kind !== "single" && (
				<button
					type     ="button"
					className={ styles.suggestionButton }
					onClick  ={ () => onAssign( transaction.suggestion!, saveRule ) }
				>
					{ t( "useSuggestedCategory", { category: transaction.suggestion } ) }
				</button>
			) }
			<SingleChoiceDropdown
				className={ styles.reviewStatusControl }
				label    ={ cell( "recordStatus" ) }
				value    ={ reviewStatus }
				options  ={ [
					{ value: "needs-review", label: cell( "needsReview" ) },
					{ value: "reviewed", label: cell( "reviewed" ) },
				] }
				onChange ={ ( value ) => onReviewStatusChange( value as "needs-review" | "reviewed" ) }
			/>
			<AdvancedActions>
				{ match.kind !== "none" && (
					<Button variant="quiet" type="button" onClick={ onDismissSuggestion }>
						{ cell( "dismiss" ) }
					</Button>
				) }
				<fieldset className={ styles.ruleOption }>
					<legend>{ t( "optionalRule" ) }</legend>
					<label>
						<input
							type    ="checkbox"
							checked ={ saveRule }
							onChange={ ( event ) => setSaveRule( event.target.checked ) }
						/>
						{ t( "saveRuleForMerchant", { merchant: transaction.merchant } ) }
					</label>
					<p>{ t( "ruleConfirmationHint" ) }</p>
				</fieldset>
			</AdvancedActions>
			<div className={ styles.modalActions }>
				<Button variant="quiet" type="button" onClick={ onClear }>
					{ t( "clearCategory" ) }
				</Button>
				<Button variant="quiet" type="button" onClick={ onAutomatic }>
					{ t( "useAutomaticCategory" ) }
				</Button>
			</div>
		</Modal>
	);
}

export function SmartLookupPicker( {
	transaction,
	field,
	options,
	resolution,
	reviewStatus,
	opener,
	onClose,
	onAssign,
	onCreate,
	onConfirm,
	onClear,
	onDismiss,
	onAutomatic,
	onReviewStatusChange,
}: {
	transaction: Transaction;
	field: FieldDefinition;
	options: LookupOption[];
	resolution: LookupResolution;
	reviewStatus: "needs-review" | "reviewed";
	opener: HTMLElement | null;
	onClose: () => void;
	onAssign: ( option: LookupOption ) => void;
	onCreate: ( label: string ) => string | null;
	onConfirm: () => void;
	onClear: () => void;
	onDismiss: () => void;
	onAutomatic: () => void;
	onReviewStatusChange: ( status: "needs-review" | "reviewed" ) => void;
} ) {
	const t                           = useTranslations( "prototypes.transactionReview" );
	const cell                        = useTranslations( "review.cell" );
	const locale                      = useLocale();
	const [ search, setSearch ]       = useState( "" );
	const [ newOption, setNewOption ] = useState( "" );
	const [ error, setError ]         = useState( "" );
	const match                       = resolution.match;
	const suggestedOption             =
		match.kind === "single" ? options.find( ( option ) => option.id === match.optionId )?.label : undefined;
	const visibleOptions              = options.filter( ( option ) =>
		option.label.toLocaleLowerCase().includes( search.trim().toLocaleLowerCase() )
	);
	return (
		<Modal
			title    ={ cell( "chooseField", { field: field.label } ) }
			opener   ={ opener }
			onClose  ={ onClose }
			className={ styles.categoryModal }
		>
			<p className={ editorStyles.modalIntro }>
				{ cell( "pickerContext", {
					record: transaction.merchant,
					value: resolution.value || cell( "unassigned" ),
				} ) }
			</p>
			{ match.kind === "single" && !resolution.confirmed && (
				<section className={ styles.smartSuggestionPanel } aria-label={ t( "suggestedLookup" ) }>
					<div>
						<strong>{ suggestedOption }</strong>
						<span>{ cell( "match", { term: match.term } ) }</span>
					</div>
					<Button variant="primary" type="button" onClick={ onConfirm }>
						{ cell( "confirm" ) }
					</Button>
				</section>
			) }
			{ match.kind === "multiple" && (
				<p className={ styles.multipleSuggestions } role="status">
					{ t( "lookupConflicts" ) }
				</p>
			) }
			<label className={ styles.searchLabel }>
				{ cell( "search", { field: field.label.toLocaleLowerCase( locale ) } ) }
				<input
					className   ={ styles.searchInput }
					data-modal-focus
					value       ={ search }
					onChange    ={ ( event ) => setSearch( event.target.value ) }
					autoComplete="off"
				/>
			</label>
			<div className={ styles.categoryChoices } aria-label={ cell( "options", { field: field.label } ) }>
				{ visibleOptions.map( ( option ) => (
					<button
						key         ={ option.id }
						type        ="button"
						className   ={ styles.categoryChoice }
						aria-pressed={ resolution.value === option.label }
						onClick     ={ () => onAssign( option ) }
					>
						{ option.label }
					</button>
				) ) }
				{ visibleOptions.length === 0 && <p className={ editorStyles.subtle }>{ t( "noOptions" ) }</p> }
			</div>
			<details className={ styles.newCategory }>
				<summary>{ t( "createOption" ) }</summary>
				<form
					className={ styles.newCategoryForm }
					onSubmit ={ ( event ) => {
						event.preventDefault();
						const message = onCreate( newOption );
						setError( message ?? "" );
						if ( !message ) {
							setNewOption( "" );
						}
					} }
				>
					<label>
						{ t( "optionName" ) }
						<input
							value    ={ newOption }
							onChange ={ ( event ) => {
								setNewOption( event.target.value );
								setError( "" );
							} }
							maxLength={ MAX_LOOKUP_VALUE_LENGTH }
						/>
					</label>
					<Button variant="primary" type="submit">
						{ cell( "createAndAssign" ) }
					</Button>
				</form>
			</details>
			{ error && (
				<p className={ editorStyles.formError } role="alert">
					{ error }
				</p>
			) }
			<SingleChoiceDropdown
				className={ styles.reviewStatusControl }
				label    ={ cell( "recordStatus" ) }
				value    ={ reviewStatus }
				options  ={ [
					{ value: "needs-review", label: cell( "needsReview" ) },
					{ value: "reviewed", label: cell( "reviewed" ) },
				] }
				onChange ={ ( value ) => onReviewStatusChange( value as "needs-review" | "reviewed" ) }
			/>
			<AdvancedActions>
				{ resolution.match.kind !== "none" && !resolution.confirmed && (
					<Button variant="quiet" type="button" onClick={ onDismiss }>
						{ cell( "dismiss" ) }
					</Button>
				) }
				<Button variant="quiet" type="button" onClick={ onClear }>
					{ cell( "clear" ) }
				</Button>
				<Button variant="quiet" type="button" onClick={ onAutomatic }>
					{ t( "useAutomaticSuggestion" ) }
				</Button>
			</AdvancedActions>
		</Modal>
	);
}
