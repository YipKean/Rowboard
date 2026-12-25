"use client";

import { Button } from "@/components/ui/button/Button";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
	allTransactions,
	allLookups,
	BASE_FIELDS,
	CATEGORY_FIELD,
	orderedFieldIdsForTable,
	CATEGORY_LOOKUP_FIELD_ID,
	createLookupOptionRegistry,
	deleteCustomField,
	fieldOptions,
	preFilterFields,
	MAX_ADDED_TRANSACTIONS,
	MAX_LOOKUP_VALUE_LENGTH,
	MAX_LOOKUP_VALUES,
	PROJECTS_LOOKUP_ID,
	TRANSACTION_CATEGORIES_LOOKUP_ID,
} from "./model";
import type {
	Category,
	FieldDefinition,
	MerchantRule,
	PrototypeState,
	Transaction,
	LookupAssignment,
} from "./model";
import type { LookupOption, LookupSuggestionSettings } from "@/lib/review/types";
import ChoiceDropdown from "@/components/dropdown/ChoiceDropdown";
import ActionIcon from "@/components/ui/icons/ActionIcon";
import { Modal } from "@/components/ui/dialog/Modal";
import ExpandingActionButton from "@/components/ui/expanding-button/ExpandingActionButton";
import ExpandingButton from "@/components/ui/expanding-button/ExpandingButton";
import DisclosurePanel from "@/components/ui/disclosure/DisclosurePanel";
import SettingsDisclosure from "@/components/ui/disclosure/SettingsDisclosure";
import TableFieldsEditor from "@/components/review/TableFieldsEditor";
import FieldDialog, { type FieldDraft } from "./TransactionFieldDialog";
import { CategoryPicker, SmartLookupPicker } from "./TransactionLookupPickers";
import {
	amountLabel,
	categoryFor,
	fieldLookupResolution,
	getFieldValue,
	prefixedNumber,
	recordHasSuggestion,
	sourceFieldsFor,
	type LookupResolution,
} from "./reviewValues";
import { arrayMove } from "@dnd-kit/sortable";
import PreFilterSettingsEditor from "@/components/review/PreFilterSettingsEditor";
import { matchesPreFilter, type PreFilter } from "./preFilters";
import SingleChoiceDropdown from "@/components/dropdown/SingleChoiceDropdown";
import NumberSetting from "@/features/dashboard/NumberSetting";
import Pager from "@/components/ui/pager/Pager";
import { usePaging } from "@/components/ui/pager/usePaging";
import styles from "./prototype.module.css";
import editorStyles from "@/components/review/reviewEditor.module.css";

import {
	DEFAULT_PAGE_SIZE,
	MAX_MOBILE_PINS,
	MAX_PAGE_SIZE,
	MIN_PAGE_SIZE,
	type PrototypeTable,
	type ViewKey,
} from "./tableLayouts";
type FilterKey                          = string;
const dateCreatedField: FieldDefinition = {
	id: "date",
	label: "Date created",
	type: "date",
	options: [],
	optionsFromCategories: false,
};
function emptyFilterMessage( filter?: PreFilter ) {
	const condition = filter?.conditions[ 0 ];
	if (
		filter?.conditions.length !== 1 ||
		condition?.fieldId !== "status" ||
		condition.operator !== "in" ||
		condition.values.length !== 1
	) {
		return "noMatch";
	}
	if ( condition.values[ 0 ] === "Needs review" ) {
		return "noNeedsReview";
	}
	if ( condition.values[ 0 ] === "Uncategorised" ) {
		return "noUncategorised";
	}
	return condition.values[ 0 ] === "Suggested" ? "noSuggested" : "noMatch";
}

type LookupPickerTarget = { transactionId: string; fieldId: string; opener: HTMLElement };

function emptyFieldDraft(): FieldDraft {
	return {
		label: "",
		type: "text",
		optionsText: "",
		prefix: "",
		choiceSource: "custom",
		lookupId: PROJECTS_LOOKUP_ID,
	};
}

function assignmentForOption(
	option: LookupOption | undefined,
	origin: LookupAssignment["origin"],
	confirmation: LookupAssignment["confirmation"]
): LookupAssignment {
	return { optionId: option?.id ?? null, origin, confirmation };
}

function FieldEditor( {
	state,
	transaction,
	field,
	onChange,
	lookupResolution,
	onLookupOpen,
	onConfirmSuggestion,
}: {
	state: PrototypeState;
	transaction: Transaction;
	field: FieldDefinition;
	onChange: ( value: unknown ) => void;
	lookupResolution?: LookupResolution;
	onLookupOpen?: ( opener: HTMLElement ) => void;
	onConfirmSuggestion?: () => void;
} ) {
	const t         = useTranslations( "prototypes.transactionReview" );
	const cell      = useTranslations( "review.cell" );
	const dropdown  = useTranslations( "common.dropdown" );
	const locale    = useLocale();
	const value     = getFieldValue( state, transaction, field );
	const names     = { field: field.label, record: transaction.merchant };
	const label     = cell( "label", names );
	const fieldName = field.label.toLocaleLowerCase( locale );
	const options   = fieldOptions( field, state );
	if ( field.type === "boolean" ) {
		return (
			<label className={ styles.booleanInput }>
				<input
					type      ="checkbox"
					aria-label={ label }
					checked   ={ value === true }
					onChange  ={ ( event ) => onChange( event.target.checked ) }
				/>
				<span className={ styles.visuallyHidden }>{ field.label }</span>
			</label>
		);
	}
	if ( field.type === "multi-select" || field.type === "single-select" || field.type === "lookup" ) {
		const multiple = field.type === "multi-select";
		const values   = Array.isArray( value )
			? ( value as string[] )
			: typeof value === "string" && value
				? [ value ]
				: [];
		if ( field.type === "lookup" && lookupResolution && onLookupOpen ) {
			const suggested = lookupResolution.match.kind === "single" && !lookupResolution.confirmed;
			return (
				<div className={ styles.smartLookupCell }>
					<button
						type      ="button"
						className ={ styles.categoryButton }
						aria-label={ t( "changeField", {
							...names,
							value: lookupResolution.value || cell( "unassigned" ),
						} ) }
						onClick   ={ ( event ) => onLookupOpen( event.currentTarget ) }
					>
						{ lookupResolution.value || dropdown( "chooseOption", { label: fieldName } ) }
						<span aria-hidden="true">⌄</span>
					</button>
					{ suggested && lookupResolution.value && (
						<div className={ styles.smartLookupMeta }>
							<span
								className={ styles.suggestedTag }
								title    ={ t( "matched", {
									term:
										lookupResolution.match.kind === "single"
											? lookupResolution.match.term
											: "",
								} ) }
							>
								{ cell( "needsReview" ) }
							</span>
							<button
								type      ="button"
								className ={ styles.confirmSuggestion }
								aria-label={ t( "confirmValue", {
									value: lookupResolution.value,
									record: transaction.merchant,
								} ) }
								onClick   ={ onConfirmSuggestion }
							>
								<svg
									width      ="14"
									height     ="14"
									viewBox    ="0 0 16 16"
									fill       ="none"
									aria-hidden="true"
								>
									<path
										d             ="m3.5 8.2 3 3 6-6.4"
										stroke        ="currentColor"
										strokeWidth   ="1.8"
										strokeLinecap ="round"
										strokeLinejoin="round"
									/>
								</svg>
							</button>
						</div>
					) }
					{ lookupResolution.match.kind === "multiple" && !lookupResolution.confirmed && (
						<span className={ styles.multipleSuggestionTag }>{ cell( "needsReview" ) }</span>
					) }
				</div>
			);
		}
		return (
			<ChoiceDropdown
				label      ={ label }
				placeholder={ dropdown( "chooseOption", { label: fieldName } ) }
				options    ={ options }
				values     ={ values }
				multiple   ={ multiple }
				onChange   ={ ( next ) => onChange( multiple ? next : ( next[ 0 ] ?? "" ) ) }
			/>
		);
	}
	if ( field.type === "number" ) {
		const input = (
			<input
				className  ={ styles.fieldInput }
				type       ="number"
				step       ="any"
				placeholder={ t( "numberExample" ) }
				aria-label ={ label }
				value      ={ typeof value === "number" ? value : "" }
				onChange   ={ ( event ) => onChange( event.target.value === "" ? null : Number( event.target.value ) ) }
			/>
		);
		return field.prefix ? (
			<div className={ styles.prefixedInput }>
				<span>{ field.prefix }</span>
				{ input }
			</div>
		) : (
			input
		);
	}
	if ( field.type === "date" ) {
		return (
			<input
				className ={ styles.fieldInput }
				type      ="date"
				aria-label={ label }
				value     ={ typeof value === "string" ? value : "" }
				onChange  ={ ( event ) => onChange( event.target.value || null ) }
			/>
		);
	}
	return (
		<input
			className  ={ styles.fieldInput }
			type       ="text"
			aria-label ={ label }
			value      ={ typeof value === "string" ? value : "" }
			maxLength  ={ 2000 }
			placeholder={ field.id === "notes" ? t( "notePlaceholder" ) : t( "enterField", { field: fieldName } ) }
			onChange   ={ ( event ) => onChange( event.target.value ) }
		/>
	);
}

type TransactionTableProps = {
	state: PrototypeState;
	activeView: ViewKey;
	table: PrototypeTable;
	onChange: ( update: ( current: PrototypeState ) => PrototypeState, undoable?: boolean ) => void;
	onManageLookups: () => void;
	onReset: () => boolean;
	onUndo: () => void;
	canUndo: boolean;
	onTableChange: ( changes: Partial<Omit<PrototypeTable, "id">> ) => void;
	onRemove: ( () => void ) | undefined;
	sortHandle: ReactNode;
};

export default function TransactionTable( {
	state,
	activeView,
	table,
	onChange,
	onManageLookups,
	onReset,
	onUndo: undo,
	canUndo,
	onTableChange,
	onRemove,
	sortHandle,
}: TransactionTableProps ) {
	const t                                              = useTranslations( "prototypes.transactionReview" );
	const tableCopy                                      = useTranslations( "dashboard.table" );
	const settings                                       = useTranslations( "dashboard.settings" );
	const fieldsCopy                                     = useTranslations( "review.tableFields" );
	const fieldCopy                                      = useTranslations( "review.fieldEditor" );
	const cell                                           = useTranslations( "review.cell" );
	const format                                         = useFormatter();
	const [ filter, setFilter ]                          = useState<FilterKey>( "all" );
	const [ pickerId, setPickerId ]                      = useState<string | null>( null );
	const [ pickerOpener, setPickerOpener ]              = useState<HTMLElement | null>( null );
	const [ lookupPickerTarget, setLookupPickerTarget ]  = useState<LookupPickerTarget | null>( null );
	const [ ruleDraft, setRuleDraft ]                    = useState<{
		merchant: string;
		category: Category;
		opener: HTMLElement | null;
	} | null>( null );
	const [ addFieldOpen, setAddFieldOpen ]              = useState( false );
	const [ editingField, setEditingField ]              = useState<FieldDefinition | null>( null );
	const [ editTableOpen, setEditTableOpen ]            = useState( false );
	const [ tableOpener, setTableOpener ]                = useState<HTMLElement | null>( null );
	const [ fieldOpener, setFieldOpener ]                = useState<HTMLElement | null>( null );
	const [ fieldDraft, setFieldDraft ]                  = useState<FieldDraft>( emptyFieldDraft );
	const [ expandedRecord, setExpandedRecord ]          = useState<string | null>( null );
	const recordDetailsId                                = useId();
	const pageSizeHintId                                 = useId();
	const [ notice, setNotice ]                          = useState( "" );
	const [ actionPreview, setActionPreview ]            = useState<"add" | "undo" | null>( null );
	const settingsId                                     = table.id === activeView ? "transaction-settings" : `transaction-settings-${ table.id }`;
	const transactions                                   = allTransactions( state );
	const changeState: TransactionTableProps["onChange"] = ( update, undoable ) => {
		onChange( update, undoable );
		setNotice( "" );
	};
	const allFields                                      = [ ...BASE_FIELDS, ...state.fields ];
	const orderedFields                                  = orderedFieldIdsForTable( state, table.id ).map( ( id ) =>
		id === CATEGORY_LOOKUP_FIELD_ID ? CATEGORY_FIELD : allFields.find( ( field ) => field.id === id )!
	);
	const visibleFields                                  = orderedFields.filter(
		( field ) => field.id === CATEGORY_LOOKUP_FIELD_ID || state.visibility[ table.id ].includes( field.id )
	);
	const showDate                                       = table.showDate !== false;
	const showAmount                                     = table.showAmount !== false;
	const amountField: FieldDefinition                   = {
		id: "amount",
		label: "Amount",
		type: "number",
		options: [],
		optionsFromCategories: false,
		prefix: table.amountPrefix ?? "RM",
	};
	const mobileLayout                                   = table.mobileLayout ?? "detail";
	const sourceFields                                   = [ ...( showDate ? [ dateCreatedField ] : [] ), ...( showAmount ? [ amountField ] : [] ) ];
	const desktopFields                                  = [ ...sourceFields, ...visibleFields ];
	const pinOptions                                     = desktopFields.filter( ( field ) => field.id !== "date" );
	const pinnedFields                                   = ( table.mobilePinnedFields ?? [ "amount" ] ).flatMap( ( id ) =>
		pinOptions.filter( ( field ) => field.id === id )
	);
	const expandedMobileFields                           = [ ...visibleFields, ...( showAmount ? [ amountField ] : [] ) ];
	const mobileFields                                   = expandedMobileFields.filter(
		( field ) => field.id !== "amount" || !pinnedFields.some( ( pin ) => pin.id === "amount" )
	);
	const filterFields                                   = preFilterFields( state );
	const tablePreFilters                                = state.preFilters[ table.id ].filter( ( preset ) => preset.enabled );
	const activePreFilter                                = tablePreFilters.find( ( preset ) => preset.id === filter );
	const activeFilterId                                 = activePreFilter?.id ?? "all";
	const valueForFilter                                 = ( transaction: Transaction, fieldId: string ): unknown => {
		const category = categoryFor( state, transaction );
		if ( fieldId === "status" ) {
			return [
				category.needsReview ? "Needs review" : "Reviewed",
				category.uncategorised ? "Uncategorised" : "",
				category.source === "Auto" ? "Auto" : "",
				recordHasSuggestion( state, transaction, allFields ) ? "Suggested" : "",
			];
		}
		if ( fieldId === "category" ) {
			return category.category;
		}
		if ( fieldId === "date" || fieldId === "amount" ) {
			return transaction[ fieldId ];
		}
		const field    = allFields.find( ( candidate ) => candidate.id === fieldId );
		if ( !field ) {
			return undefined;
		}
		if ( field.type === "lookup" && state.suggestionSettings[ fieldId ]?.enabled ) {
			return fieldLookupResolution( state, transaction, field ).value;
		}
		return getFieldValue( state, transaction, field );
	};
	const matching: Record<string, Transaction[]>        = { all: transactions };
	for ( const preset of tablePreFilters ) {
		matching[ preset.id ] = transactions.filter( ( transaction ) =>
			matchesPreFilter( preset, ( fieldId ) => valueForFilter( transaction, fieldId ) )
		);
	}
	const visible                                        = matching[ activeFilterId ];
	const pageSize                                       = table.pageSize ?? DEFAULT_PAGE_SIZE;
	// The key covers what the pre-filter matches, not the matching records, so
	// editing a record keeps the page.
	const pagingKey                                      = JSON.stringify( [ activeFilterId, activePreFilter?.conditions ?? null, pageSize ] );
	const tableScrollRef                                 = useRef<HTMLDivElement>( null );
	const {
		pagerRef,
		currentPage,
		pageCount,
		firstIndex,
		announcement,
		goToPage: showPage,
	} = usePaging( { itemCount: visible.length, pageSize, resetKey: pagingKey } );
	const shownRecords                                   = visible.slice( firstIndex, firstIndex + pageSize );
	const goToPage                                       = ( page: number ) => {
		const moved = showPage(
			page,
			t( "pageAnnouncement", {
				page,
				count: pageCount,
				from: ( page - 1 ) * pageSize + 1,
				to: Math.min( page * pageSize, visible.length ),
				matching: visible.length,
			} )
		);
		if ( moved && tableScrollRef.current ) {
			tableScrollRef.current.scrollTop = 0;
		}
	};
	const pickerTransaction                              = transactions.find( ( row ) => row.id === pickerId ) ?? null;
	const lookupPickerTransaction                        = lookupPickerTarget
		? ( transactions.find( ( row ) => row.id === lookupPickerTarget.transactionId ) ?? null )
		: null;
	const lookupPickerField                              = lookupPickerTarget
		? ( allFields.find( ( item ) => item.id === lookupPickerTarget.fieldId ) ?? null )
		: null;
	const lookupPickerResolution                         =
		lookupPickerTransaction && lookupPickerField
			? fieldLookupResolution( state, lookupPickerTransaction, lookupPickerField )
			: null;
	const lookupPickerOptions                            = lookupPickerField?.lookupId
		? ( state.lookupOptions[ lookupPickerField.lookupId ] ?? [] )
		: [];
	const reviewStatusFor                                = ( transaction: Transaction ) =>
		state.reviewStatusOverrides[ transaction.id ] ??
		( categoryFor( state, transaction ).needsReview ? "needs-review" : "reviewed" );
	const openPicker                                     = ( transaction: Transaction, opener: HTMLElement ) => {
		setPickerId( transaction.id );
		setPickerOpener( opener );
	};
	const openLookupPicker                               = ( transactionId: string, fieldId: string, opener: HTMLElement ) =>
		setLookupPickerTarget( { transactionId, fieldId, opener } );
	const saveLookupValue                                = (
		transaction: Transaction,
		field: FieldDefinition,
		label: string,
		assignment: LookupAssignment
	) => {
		const fieldId = field.id;
		changeState(
			( current ) => ( {
				...current,
				annotations: {
					...current.annotations,
					[ transaction.id ]: { ...current.annotations[ transaction.id ], [ fieldId ]: label },
				},
				lookupAssignments: {
					...current.lookupAssignments,
					[ transaction.id ]: { ...current.lookupAssignments[ transaction.id ], [ fieldId ]: assignment },
				},
			} ),
			true
		);
	};
	const assignLookupOption                             = ( option: LookupOption ) => {
		if ( !lookupPickerTransaction || !lookupPickerField ) {
			return;
		}
		saveLookupValue(
			lookupPickerTransaction,
			lookupPickerField,
			option.label,
			assignmentForOption( option, "manual", "confirmed" )
		);
		setLookupPickerTarget( null );
	};
	const confirmLookupSuggestion                        = () => {
		if ( !lookupPickerTransaction || !lookupPickerField || !lookupPickerResolution ) {
			return;
		}
		const match  = lookupPickerResolution.match;
		if ( match.kind !== "single" ) {
			return;
		}
		const option = lookupPickerOptions.find( ( item ) => item.id === match.optionId );
		if ( !option ) {
			return;
		}
		saveLookupValue( lookupPickerTransaction, lookupPickerField, option.label, {
			optionId: option.id,
			origin: "suggestion",
			confirmation: "confirmed",
			matchedRuleId: match.ruleId,
			matchedTerm: match.term,
			sourceFingerprint: match.fingerprint,
		} );
		setLookupPickerTarget( null );
	};
	const clearLookupValue                               = () => {
		if ( !lookupPickerTransaction || !lookupPickerField ) {
			return;
		}
		saveLookupValue(
			lookupPickerTransaction,
			lookupPickerField,
			"",
			assignmentForOption( undefined, "manual", "confirmed" )
		);
		setLookupPickerTarget( null );
	};
	const dismissLookupSuggestion                        = () => {
		if ( !lookupPickerTransaction || !lookupPickerField || !lookupPickerResolution ) {
			return;
		}
		const { transactionId, fieldId } = lookupPickerTarget!;
		changeState(
			( current ) => ( {
				...current,
				annotations: {
					...current.annotations,
					[ transactionId ]: { ...current.annotations[ transactionId ], [ fieldId ]: "" },
				},
				lookupAssignments: {
					...current.lookupAssignments,
					[ transactionId ]: {
						...current.lookupAssignments[ transactionId ],
						[ fieldId ]: {
							optionId: null,
							origin: null,
							confirmation: null,
							suppressedFingerprint: lookupPickerResolution.match.fingerprint,
						},
					},
				},
			} ),
			true
		);
		setLookupPickerTarget( null );
	};
	const useAutomaticLookup                             = () => {
		if ( !lookupPickerTransaction || !lookupPickerField || !lookupPickerTarget ) {
			return;
		}
		const { transactionId, fieldId } = lookupPickerTarget;
		changeState( ( current ) => {
			const annotations                  = { ...current.annotations };
			const row                          = { ...annotations[ transactionId ] };
			delete row[ fieldId ];
			annotations[ transactionId ]       = row;
			const lookupAssignments            = { ...current.lookupAssignments };
			const assignments                  = { ...lookupAssignments[ transactionId ] };
			delete assignments[ fieldId ];
			lookupAssignments[ transactionId ] = assignments;
			return { ...current, annotations, lookupAssignments };
		}, true );
		setLookupPickerTarget( null );
	};
	const createLookupOptionAndAssign                    = ( labelInput: string ) => {
		if ( !lookupPickerTransaction || !lookupPickerField?.lookupId ) {
			return t( "lookupUnavailable" );
		}
		const label       = labelInput.trim();
		if ( !label ) {
			return t( "optionRequired" );
		}
		if ( label.length > MAX_LOOKUP_VALUE_LENGTH ) {
			return t( "optionLength", { max: MAX_LOOKUP_VALUE_LENGTH } );
		}
		const current     = state;
		const lookupId    = lookupPickerField.lookupId;
		const existing    = ( current.lookupOptions[ lookupId ] ?? [] ).find(
			( item ) => item.label.toLocaleLowerCase() === label.toLocaleLowerCase()
		);
		if ( existing ) {
			assignLookupOption( existing );
			return null;
		}
		const list        = allLookups( current ).find( ( item ) => item.id === lookupId );
		if ( !list || list.values.length >= MAX_LOOKUP_VALUES ) {
			return t( "optionLimit", { max: MAX_LOOKUP_VALUES } );
		}
		const categories  =
			lookupId === TRANSACTION_CATEGORIES_LOOKUP_ID
				? [ ...current.categories, label ]
				: current.categories;
		const lookups     =
			lookupId === TRANSACTION_CATEGORIES_LOOKUP_ID
				? current.lookups
				: current.lookups.map( ( item ) =>
						item.id === lookupId ? { ...item, values: [ ...item.values, label ] } : item
					);
		const registry    = createLookupOptionRegistry( { categories, lookups }, current.lookupOptions );
		const option      = registry[ lookupId ].find( ( item ) => item.label === label );
		if ( !option ) {
			return t( "optionSaveFailed" );
		}
		const transaction = lookupPickerTransaction;
		const field       = lookupPickerField;
		changeState(
			( previous ) => ( {
				...previous,
				categories,
				lookups,
				lookupOptions: registry,
				annotations: {
					...previous.annotations,
					[ transaction.id ]: { ...previous.annotations[ transaction.id ], [ field.id ]: label },
				},
				lookupAssignments: {
					...previous.lookupAssignments,
					[ transaction.id ]: {
						...previous.lookupAssignments[ transaction.id ],
						[ field.id ]: assignmentForOption( option, "manual", "confirmed" ),
					},
				},
			} ),
			true
		);
		setLookupPickerTarget( null );
		return null;
	};
	const updateReviewStatus                             = ( transactionId: string, status: "needs-review" | "reviewed" ) =>
		changeState(
			( current ) => ( {
				...current,
				reviewStatusOverrides: { ...current.reviewStatusOverrides, [ transactionId ]: status },
			} ),
			true
		);
	const confirmLookupInline                            = ( transaction: Transaction, field: FieldDefinition ) => {
		const current    = state;
		const resolution = fieldLookupResolution( current, transaction, field );
		const match      = resolution.match;
		if ( match.kind !== "single" || !field.lookupId ) {
			return;
		}
		const option     = current.lookupOptions[ field.lookupId ]?.find( ( item ) => item.id === match.optionId );
		if ( !option ) {
			return;
		}
		saveLookupValue( transaction, field, option.label, {
			optionId: option.id,
			origin: "suggestion",
			confirmation: "confirmed",
			matchedRuleId: match.ruleId,
			matchedTerm: match.term,
			sourceFingerprint: match.fingerprint,
		} );
		setNotice( t( "fieldSuggestionConfirmed", { field: field.label, merchant: transaction.merchant } ) );
	};
	const confirmCategoryInline                          = ( transaction: Transaction ) => {
		const current = state;
		const match   = categoryFor( current, transaction ).suggestionMatch;
		if ( match.kind !== "single" ) {
			return;
		}
		const option  = current.lookupOptions[ TRANSACTION_CATEGORIES_LOOKUP_ID ]?.find(
			( item ) => item.id === match.optionId
		);
		if ( !option ) {
			return;
		}
		changeState(
			( state ) => ( {
				...state,
				manualOverrides: { ...state.manualOverrides, [ transaction.id ]: option.label },
				lookupAssignments: {
					...state.lookupAssignments,
					[ transaction.id ]: {
						...state.lookupAssignments[ transaction.id ],
						[ CATEGORY_LOOKUP_FIELD_ID ]: {
							optionId: option.id,
							origin: "suggestion",
							confirmation: "confirmed",
							matchedRuleId: match.ruleId,
							matchedTerm: match.term,
							sourceFingerprint: match.fingerprint,
						},
					},
				},
			} ),
			true
		);
		setNotice(
			t( "categorySuggestionConfirmed", { category: option.label, merchant: transaction.merchant } )
		);
	};
	const openFieldDialog                                = ( opener: HTMLElement ) => {
		setEditingField( null );
		setFieldOpener( opener );
		setAddFieldOpen( true );
	};
	const backToTable                                    = () => {
		setAddFieldOpen( false );
		if ( editingField ) {
			setFieldDraft( emptyFieldDraft() );
			setEditTableOpen( true );
		}
	};
	const closeFieldDialog                               = () => {
		setAddFieldOpen( false );
		setEditTableOpen( false );
		if ( editingField ) {
			setFieldDraft( emptyFieldDraft() );
		}
	};
	const removeField                                    = ( field: FieldDefinition, opener: HTMLElement ) => {
		if ( !state.fields.some( ( item ) => item.id === field.id ) ) {
			return;
		}
		if ( !window.confirm( t( "deleteFieldPrompt", { field: field.label } ) ) ) {
			return;
		}
		changeState( ( current ) => deleteCustomField( current, field.id ), true );
		setFilter( "all" );
		opener.closest( "dialog" )?.querySelector<HTMLElement>( "h2" )?.focus();
		setNotice( t( "deletedField", { field: field.label } ) );
	};

	const editField                 = ( field: FieldDefinition ) => {
		setEditingField( field );
		setFieldDraft( {
			label: field.label,
			type: field.type,
			optionsText: field.options.join( "\n" ),
			prefix: field.prefix ?? "",
			choiceSource: field.lookupId || field.optionsFromCategories ? "lookup" : "custom",
			lookupId:
				field.lookupId ??
				( field.optionsFromCategories ? TRANSACTION_CATEGORIES_LOOKUP_ID : PROJECTS_LOOKUP_ID ),
			suggestionSettings: state.suggestionSettings[ field.id ],
		} );
		setFieldOpener( tableOpener );
		setEditTableOpen( false );
		setAddFieldOpen( true );
	};
	const openLookupsFromField      = () => {
		setAddFieldOpen( false );
		onManageLookups();
		setNotice( t( "draftKept" ) );
	};
	const setManualCategory         = ( id: string, category: Category | null ) => {
		changeState( ( current ) => {
			const option = category
				? current.lookupOptions[ TRANSACTION_CATEGORIES_LOOKUP_ID ]?.find(
						( item ) => item.label === category
					)
				: undefined;
			return {
				...current,
				manualOverrides: { ...current.manualOverrides, [ id ]: category },
				lookupAssignments: {
					...current.lookupAssignments,
					[ id ]: {
						...current.lookupAssignments[ id ],
						[ CATEGORY_LOOKUP_FIELD_ID ]: assignmentForOption( option, "manual", "confirmed" ),
					},
				},
			};
		}, true );
	};
	const assignFromPicker          = ( category: Category, saveRule: boolean ) => {
		if ( !pickerTransaction ) {
			return;
		}
		const selectedTransaction = pickerTransaction;
		const exists              = state.categories.some( ( item ) => item.toLowerCase() === category.toLowerCase() );
		const selectedCategory    =
			state.categories.find( ( item ) => item.toLowerCase() === category.toLowerCase() ) ?? category;
		changeState( ( current ) => {
			const categories    = exists ? current.categories : [ ...current.categories, category ];
			const lookupOptions = createLookupOptionRegistry(
				{ categories, lookups: current.lookups },
				current.lookupOptions
			);
			const option        = lookupOptions[ TRANSACTION_CATEGORIES_LOOKUP_ID ].find(
				( item ) => item.label === selectedCategory
			);
			return {
				...current,
				categories,
				lookupOptions,
				manualOverrides: { ...current.manualOverrides, [ selectedTransaction.id ]: selectedCategory },
				lookupAssignments: {
					...current.lookupAssignments,
					[ selectedTransaction.id ]: {
						...current.lookupAssignments[ selectedTransaction.id ],
						[ CATEGORY_LOOKUP_FIELD_ID ]: assignmentForOption( option, "manual", "confirmed" ),
					},
				},
			};
		}, true );
		setPickerId( null );
		if ( saveRule ) {
			setRuleDraft( { merchant: selectedTransaction.merchant, category, opener: pickerOpener } );
		} else {
			setNotice( t( "manualCategory", { merchant: selectedTransaction.merchant, category } ) );
		}
	};
	const clearManualCategory       = () => {
		if ( !pickerTransaction ) {
			return;
		}
		setManualCategory( pickerTransaction.id, null );
		setPickerId( null );
		setNotice( t( "manualUncategorised", { merchant: pickerTransaction.merchant } ) );
	};
	const confirmCategorySuggestion = () => {
		if ( !pickerTransaction ) {
			return;
		}
		const match  = categoryFor( state, pickerTransaction ).suggestionMatch;
		if ( match.kind !== "single" ) {
			return;
		}
		const option = state.lookupOptions[ TRANSACTION_CATEGORIES_LOOKUP_ID ]?.find(
			( item ) => item.id === match.optionId
		);
		if ( !option ) {
			return;
		}
		changeState(
			( current ) => ( {
				...current,
				manualOverrides: { ...current.manualOverrides, [ pickerTransaction.id ]: option.label },
				lookupAssignments: {
					...current.lookupAssignments,
					[ pickerTransaction.id ]: {
						...current.lookupAssignments[ pickerTransaction.id ],
						[ CATEGORY_LOOKUP_FIELD_ID ]: {
							optionId: option.id,
							origin: "suggestion",
							confirmation: "confirmed",
							matchedRuleId: match.ruleId,
							matchedTerm: match.term,
							sourceFingerprint: match.fingerprint,
						},
					},
				},
			} ),
			true
		);
		setPickerId( null );
		setNotice( t( "confirmedSuggestion", { merchant: pickerTransaction.merchant, category: option.label } ) );
	};
	const dismissCategorySuggestion = () => {
		if ( !pickerTransaction ) {
			return;
		}
		const match = categoryFor( state, pickerTransaction ).suggestionMatch;
		if ( match.kind === "none" ) {
			return;
		}
		changeState(
			( current ) => ( {
				...current,
				manualOverrides: { ...current.manualOverrides, [ pickerTransaction.id ]: null },
				lookupAssignments: {
					...current.lookupAssignments,
					[ pickerTransaction.id ]: {
						...current.lookupAssignments[ pickerTransaction.id ],
						[ CATEGORY_LOOKUP_FIELD_ID ]: {
							optionId: null,
							origin: null,
							confirmation: null,
							suppressedFingerprint: match.fingerprint,
						},
					},
				},
			} ),
			true
		);
		setPickerId( null );
		setNotice( t( "dismissedSuggestion", { merchant: pickerTransaction.merchant } ) );
	};
	const useAutomatic              = () => {
		if ( !pickerTransaction ) {
			return;
		}
		const id       = pickerTransaction.id;
		const merchant = pickerTransaction.merchant;
		changeState( ( current ) => {
			const manualOverrides   = { ...current.manualOverrides };
			delete manualOverrides[ id ];
			const lookupAssignments = { ...current.lookupAssignments };
			const assignments       = { ...lookupAssignments[ id ] };
			delete assignments[ CATEGORY_LOOKUP_FIELD_ID ];
			lookupAssignments[ id ] = assignments;
			return { ...current, manualOverrides, lookupAssignments };
		}, true );
		setPickerId( null );
		setNotice( t( "restoredAutomatic", { merchant } ) );
	};
	const runRules                  = ( rules: MerchantRule[], rows: Transaction[], current: PrototypeState ) => {
		const assignments: Record<string, Category> = {};
		for ( const row of rows ) {
			if ( Object.prototype.hasOwnProperty.call( current.manualOverrides, row.id ) ) {
				continue;
			}
			const rule = rules.find( ( item ) => item.merchant === row.merchant );
			if ( rule ) {
				assignments[ row.id ] = rule.category;
			}
		}
		return assignments;
	};
	const confirmRule               = () => {
		if ( !ruleDraft ) {
			return;
		}
		const draft = ruleDraft;
		changeState( ( current ) => {
			const rules = [
				...current.rules.filter( ( rule ) => rule.merchant !== draft.merchant ),
				{ merchant: draft.merchant, category: draft.category },
			];
			return { ...current, rules, ruleAssignments: runRules( rules, allTransactions( current ), current ) };
		}, true );
		setRuleDraft( null );
		setNotice( t( "savedRule", { merchant: draft.merchant, category: draft.category } ) );
	};
	const rerunCategorisation       = () => {
		changeState(
			( current ) => ( {
				...current,
				ruleAssignments: runRules( current.rules, allTransactions( current ), current ),
			} ),
			true
		);
		setNotice( t( "reranDemo" ) );
	};
	const addDemoTransaction        = () => {
		const current                  = state;
		if ( current.addedTransactions.length >= MAX_ADDED_TRANSACTIONS ) {
			setNotice( t( "maxSamples", { max: MAX_ADDED_TRANSACTIONS } ) );
			return;
		}
		const match                    = current.rules[ 0 ]?.merchant;
		const id                       = `added-${ current.addedTransactions.length + 1 }`;
		const transaction: Transaction = {
			id,
			merchant: match ?? "Central Market Sample",
			amount: 21.5,
			date: "2026-10-12",
			automaticCategory: null,
			suggestion: match ? null : "Food",
		};
		changeState( ( previous ) => {
			const addedTransactions = [ ...previous.addedTransactions, transaction ];
			const withAdded         = { ...previous, addedTransactions };
			return {
				...withAdded,
				ruleAssignments: runRules( withAdded.rules, allTransactions( withAdded ), withAdded ),
			};
		}, true );
		setNotice( match ? t( "addedSample", { merchant: match } ) : t( "addedUncategorised" ) );
	};
	const saveField                 = ( field: FieldDefinition, settings?: LookupSuggestionSettings ) => {
		if ( field.id === "amount" ) {
			onTableChange( { amountPrefix: field.prefix ?? "" } );
			backToTable();
			return null;
		}
		const isCategory = field.id === CATEGORY_LOOKUP_FIELD_ID;
		if ( !field.label ) {
			return fieldCopy( "nameRequired" );
		}
		if ( !editingField && state.fields.length >= 12 ) {
			return t( "fieldLimit" );
		}
		if (
			allFields.some(
				( item ) => item.id !== field.id && item.label.toLowerCase() === field.label.toLowerCase()
			) ||
			( !isCategory &&
				[ "category", "amount", "date created" ].includes( field.label.toLowerCase() ) &&
				( !editingField || editingField.label.toLowerCase() !== field.label.toLowerCase() ) )
		) {
			return t( "fieldDuplicate" );
		}
		if ( field.label.length > 40 ) {
			return t( "fieldLength" );
		}
		const lookupIds  = new Set( allLookups( state ).map( ( item ) => item.id ) );
		if ( field.lookupId && !lookupIds.has( field.lookupId ) ) {
			return t( "lookupRequired" );
		}
		if ( field.type === "lookup" && !field.lookupId ) {
			return t( "lookupRequired" );
		}
		if (
			( field.type === "single-select" || field.type === "multi-select" ) &&
			!field.optionsFromCategories &&
			!field.lookupId
		) {
			if ( field.options.length === 0 ) {
				return t( "choiceRequired" );
			}
			if ( field.options.length > 20 ) {
				return t( "choiceLimit" );
			}
			if ( field.options.some( ( option ) => option.length > 40 ) ) {
				return t( "choiceLength" );
			}
			if ( new Set( field.options.map( ( option ) => option.toLowerCase() ) ).size !== field.options.length ) {
				return t( "choiceDuplicate" );
			}
		}
		if ( settings?.enabled && settings.sourceFieldIds.length === 0 ) {
			return t( "sourceRequired" );
		}
		changeState( ( current ) => ( {
			...current,
			fields: isCategory
				? current.fields
				: editingField
					? current.fields.map( ( item ) => ( item.id === field.id ? field : item ) )
					: [ ...current.fields, field ],
			suggestionSettings: settings
				? { ...current.suggestionSettings, [ field.id ]: settings }
				: current.suggestionSettings,
			visibility: {
				...current.visibility,
				[ table.id ]: editingField
					? current.visibility[ table.id ]
					: [ ...current.visibility[ table.id ], field.id ],
			},
		} ) );
		backToTable();
		setFieldDraft( emptyFieldDraft() );
		setNotice(
			editingField
				? t( "updatedField", { field: field.label } )
				: t( "addedField", { field: field.label, view: t( activeView ) } )
		);
		return null;
	};
	const updateAnnotation          = ( transactionId: string, fieldId: string, value: unknown ) => {
		const field = allFields.find( ( item ) => item.id === fieldId );
		changeState( ( current ) => {
			const next: PrototypeState = {
				...current,
				annotations: {
					...current.annotations,
					[ transactionId ]: { ...current.annotations[ transactionId ], [ fieldId ]: value },
				},
			};
			if ( field?.type === "lookup" && field.lookupId ) {
				const option           =
					typeof value === "string"
						? current.lookupOptions[ field.lookupId ]?.find( ( item ) => item.label === value )
						: undefined;
				next.lookupAssignments = {
					...current.lookupAssignments,
					[ transactionId ]: {
						...current.lookupAssignments[ transactionId ],
						[ fieldId ]: assignmentForOption( option, "manual", "confirmed" ),
					},
				};
			}
			return next;
		}, true );
	};
	const updatePreFilters          = ( preFilters: PreFilter[] ) => {
		changeState( ( current ) => ( {
			...current,
			preFilters: { ...current.preFilters, [ table.id ]: preFilters },
		} ) );
		if ( filter !== "all" && !preFilters.some( ( preset ) => preset.id === filter && preset.enabled ) ) {
			setFilter( "all" );
		}
	};

	const toggleVisibility  = ( fieldId: string, checked: boolean ) => {
		changeState( ( current ) => ( {
			...current,
			visibility: {
				...current.visibility,
				[ table.id ]: checked
					? [ ...current.visibility[ table.id ], fieldId ]
					: current.visibility[ table.id ].filter( ( id ) => id !== fieldId ),
			},
		} ) );
	};
	const reorderField      = ( sourceId: string, targetId: string ) => {
		changeState( ( current ) => {
			const ids         = orderedFieldIdsForTable( current, table.id );
			const sourceIndex = ids.indexOf( sourceId );
			const targetIndex = ids.indexOf( targetId );
			if ( sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex ) {
				return current;
			}
			return {
				...current,
				fieldOrder: { ...current.fieldOrder, [ table.id ]: arrayMove( ids, sourceIndex, targetIndex ) },
			};
		} );
	};
	const resetDemo         = () => {
		if ( !onReset() ) {
			return;
		}
		setFilter( "all" );
		setNotice( t( "resetDone" ) );
	};
	const renderCategory    = ( transaction: Transaction ) => {
		const result   = categoryFor( state, transaction );
		const category = result.category ?? t( "uncategorised" );
		return (
			<div className={ styles.categoryCell }>
				<div className={ styles.smartLookupCell }>
					<button
						type      ="button"
						className ={ styles.categoryButton }
						aria-label={ t( "changeCategory", { record: transaction.merchant, value: category } ) }
						onClick   ={ ( event ) => openPicker( transaction, event.currentTarget ) }
					>
						{ category }
						<span aria-hidden="true">⌄</span>
					</button>
					{ result.suggested && result.category && (
						<div className={ styles.smartLookupMeta }>
							<button
								type      ="button"
								className ={ styles.confirmSuggestion }
								aria-label={ t( "confirmValue", {
									record: transaction.merchant,
									value: result.category,
								} ) }
								onClick   ={ () => confirmCategoryInline( transaction ) }
							>
								<svg
									width      ="14"
									height     ="14"
									viewBox    ="0 0 16 16"
									fill       ="none"
									aria-hidden="true"
								>
									<path
										d             ="m3.5 8.2 3 3 6-6.4"
										stroke        ="currentColor"
										strokeWidth   ="1.8"
										strokeLinecap ="round"
										strokeLinejoin="round"
									/>
								</svg>
							</button>
						</div>
					) }
				</div>
				<div className={ styles.categoryMeta }>
					{ result.source && result.source !== "Suggested" && (
						<span className={ styles.sourceTag }>
							{ result.source === "Auto" ? t( "auto" ) : cell( "manual" ) }
						</span>
					) }
					{ result.needsReview && <span className={ styles.reviewTag }>{ cell( "needsReview" ) }</span> }
					{ result.uncategorised && !result.needsReview && (
						<span className={ styles.reviewTag }>{ t( "uncategorised" ) }</span>
					) }
				</div>
			</div>
		);
	};
	const renderField       = ( transaction: Transaction, field: FieldDefinition ) => (
		<FieldEditor
			key                ={ `${ transaction.id }:${ field.id }` }
			state              ={ state }
			transaction        ={ transaction }
			field              ={ field }
			onChange           ={ ( value ) => updateAnnotation( transaction.id, field.id, value ) }
			lookupResolution   ={
				field.type === "lookup" && state.suggestionSettings[ field.id ]?.enabled
					? fieldLookupResolution( state, transaction, field )
					: undefined
			}
			onLookupOpen       ={ ( opener ) => openLookupPicker( transaction.id, field.id, opener ) }
			onConfirmSuggestion={ () => confirmLookupInline( transaction, field ) }
		/>
	);
	const renderRecordField = ( transaction: Transaction, field: FieldDefinition ) => {
		if ( field.id === "date" ) {
			return (
				<time className={ styles.date } dateTime={ transaction.date }>
					{ transaction.date }
				</time>
			);
		}
		if ( field.id === "amount" ) {
			return (
				<span className={ styles.amount }>{ amountLabel( transaction.amount, amountField.prefix ) }</span>
			);
		}
		return field.id === CATEGORY_LOOKUP_FIELD_ID
			? renderCategory( transaction )
			: renderField( transaction, field );
	};
	const pinnedValue       = ( transaction: Transaction, field: FieldDefinition ) => {
		if ( field.id === "amount" ) {
			return amountLabel( transaction.amount, field.prefix );
		}
		const value = valueForFilter( transaction, field.id );
		if ( typeof value === "number" ) {
			return prefixedNumber( String( value ), field.prefix );
		}
		if ( typeof value === "boolean" ) {
			return cell( value ? "yes" : "no" );
		}
		if ( Array.isArray( value ) ) {
			return format.list( value, { type: "unit" } ) || "—";
		}
		return (
			( typeof value === "string" && value ) ||
			( field.id === CATEGORY_LOOKUP_FIELD_ID ? t( "uncategorised" ) : "—" )
		);
	};

	return (
		<>
			<section
				className ={ styles.reviewSection }
				aria-label={
					table.id === activeView
						? t( "recordRegion" )
						: tableCopy( "recordRegion", { title: table.title } )
				}
			>
				<div className={ styles.sectionHeading }>
					<p className={ styles.eyebrow }>
						{ t( activeView === "daily" ? "dailyEyebrow" : "monthlyEyebrow" ) }
					</p>
					<div className={ styles.tableTitle }>
						{ sortHandle }
						<h2>{ table.title }</h2>
					</div>
					<div className={ styles.sectionActions }>
						<ExpandingActionButton
							label          ={ fieldCopy( "add" ) }
							icon           ={ <ActionIcon action="add" /> }
							expandedWidth  ={ 132 }
							preview        ={ actionPreview === "add" }
							onPreviewChange={ ( preview ) =>
								setActionPreview( ( current ) =>
									preview ? "add" : current === "add" ? null : current
								)
							}
							onClick        ={ ( event ) => openFieldDialog( event.currentTarget ) }
						/>
						<Button
							iconOnly
							type      ="button"
							aria-label={ tableCopy( "edit" ) }
							title     ={ tableCopy( "edit" ) }
							onClick   ={ ( event ) => {
								setTableOpener( event.currentTarget );
								setEditTableOpen( true );
							} }
						>
							<ActionIcon action="edit" />
						</Button>
						<ExpandingActionButton
							label          ={ tableCopy( "undo" ) }
							icon           ={ <ActionIcon action="undo" /> }
							expandedWidth  ={ 208 }
							preview        ={ actionPreview === "undo" }
							onPreviewChange={ ( preview ) =>
								setActionPreview( ( current ) =>
									preview ? "undo" : current === "undo" ? null : current
								)
							}
							disabled       ={ !canUndo }
							onClick        ={ undo }
						/>
					</div>
				</div>
				<div className={ styles.toolbar }>
					<div className={ styles.filters } role="tablist" aria-label={ t( "filters" ) }>
						{ (
							[
								[ "all", tableCopy( "all" ), matching.all.length ],
								...tablePreFilters.map(
									( preset ) => [ preset.id, preset.label, matching[ preset.id ].length ] as const
								),
							] as const
						).map( ( [ key, label, count ] ) => (
							<button
								key          ={ key }
								type         ="button"
								role         ="tab"
								aria-selected={ activeFilterId === key }
								className    ={ styles.filterTab }
								onClick      ={ () => setFilter( key ) }
							>
								{ label }
								<span>{ format.number( count ) }</span>
							</button>
						) ) }
					</div>
					<div className={ styles.sampleNote }>
						{ t( "sampleNote", {
							count: state.addedTransactions.length,
							max: MAX_ADDED_TRANSACTIONS,
						} ) }
					</div>
				</div>
				<div className={ styles.desktopTable }>
					<div ref={ tableScrollRef } className={ styles.tableScroll }>
						<table
							aria-label={ t( "transactionsRegion", {
								view: table.id === activeView ? t( activeView ) : table.title,
							} ) }
						>
							<thead>
								<tr>
									<th scope="col">{ t( "merchant" ) }</th>
									{ desktopFields.map( ( field ) => (
										<th key={ field.id } scope="col">
											{ field.id === CATEGORY_LOOKUP_FIELD_ID
												? t( "categoryAndSource" )
												: field.label }
										</th>
									) ) }
								</tr>
							</thead>
							<tbody>
								{ shownRecords.map( ( transaction ) => (
									<tr key={ transaction.id } data-transaction-id={ transaction.id }>
										<th scope="row" className={ styles.merchant }>
											{ transaction.merchant }
										</th>
										{ desktopFields.map( ( field ) => (
											<td key={ field.id }>{ renderRecordField( transaction, field ) }</td>
										) ) }
									</tr>
								) ) }
								{ visible.length === 0 && (
									<tr>
										<td className={ styles.emptyCell } colSpan={ 1 + desktopFields.length }>
											<strong>
												{ t(
													activeFilterId === "all"
														? "empty"
														: emptyFilterMessage( activePreFilter )
												) }
											</strong>
											<p>
												{ t(
													activeFilterId === "all" ? "addSampleHint" : "filterEmpty"
												) }
											</p>
										</td>
									</tr>
								) }
							</tbody>
						</table>
					</div>
				</div>
				<div className={ styles.mobileRecords }>
					{ shownRecords.map( ( transaction ) => {
						const expanded       = expandedRecord === transaction.id;
						const detailsVisible = mobileLayout === "detail" || expanded;
						const detailsId      = `${ recordDetailsId }-${ transaction.id }`;
						return (
							<article
								className            ={ styles.mobileRecord }
								key                  ={ transaction.id }
								data-mobile-record-id={ transaction.id }
								data-mobile-layout   ={ mobileLayout }
								data-expanded        ={ expanded }
							>
								<div className={ styles.mobileRecordHeading }>
									<div className={ styles.mobileMerchant }>
										<h3>{ transaction.merchant }</h3>
										{ showDate && (
											<time className={ styles.date } dateTime={ transaction.date }>
												{ transaction.date }
											</time>
										) }
									</div>
									{ pinnedFields.length > 0 && (
										<ul
											className ={ styles.mobilePins }
											aria-label={ tableCopy( "pinnedFields" ) }
										>
											{ pinnedFields.map( ( field ) => {
												const value = pinnedValue( transaction, field );
												return (
													<li key={ field.id } title={ `${ field.label }: ${ value }` }>
														<span>{ field.label }</span>
														<strong>{ value }</strong>
													</li>
												);
											} ) }
										</ul>
									) }
									<ExpandingButton
										className    ={ styles.mobileExpand }
										expanded     ={ expanded }
										label        ={ tableCopy( "details" ) }
										aria-label   ={ t( expanded ? "hideDetails" : "showDetails", {
											record: transaction.merchant,
										} ) }
										aria-expanded={ expanded }
										aria-controls={ detailsId }
										onClick      ={ () => setExpandedRecord( expanded ? null : transaction.id ) }
										icon         ={
											<svg viewBox="0 0 16 16" aria-hidden="true">
												<path d="M4 6l4 4 4-4" />
											</svg>
										}
									/>
								</div>
								<DisclosurePanel
									id       ={ detailsId }
									className={ styles.mobileDetailPanel }
									open     ={ detailsVisible }
								>
									<dl
										className ={ styles.mobileFields }
										aria-label={ t( "recordFields" ) }
										tabIndex  ={ mobileLayout === "detail" && !expanded ? 0 : undefined }
									>
										{ ( expanded ? expandedMobileFields : mobileFields ).map( ( field ) => (
											<div key={ field.id }>
												<dt>{ field.label }</dt>
												<dd>{ renderRecordField( transaction, field ) }</dd>
											</div>
										) ) }
									</dl>
								</DisclosurePanel>
							</article>
						);
					} ) }
					{ visible.length === 0 && (
						<div className={ styles.mobileEmpty }>
							<strong>
								{ t( activeFilterId === "all" ? "empty" : emptyFilterMessage( activePreFilter ) ) }
							</strong>
							<p>{ t( "switchToAll" ) }</p>
						</div>
					) }
				</div>
				{ pageCount > 1 && (
					<Pager
						ref        ={ pagerRef }
						label      ={ t( "pagerLabel", { table: table.title } ) }
						currentPage={ currentPage }
						pageCount  ={ pageCount }
						onPage     ={ goToPage }
					/>
				) }
				<footer className={ styles.tableFooter }>
					<span>
						{ visible.length === 0
							? t( "showingNone", { total: transactions.length } )
							: t( "showing", {
									from: firstIndex + 1,
									to: firstIndex + shownRecords.length,
									matching: visible.length,
									total: transactions.length,
								} ) }
					</span>
					<span>{ t( "automatic" ) }</span>
				</footer>
				<span
					className  ={ styles.visuallyHidden }
					role       ="status"
					aria-atomic="true"
					data-page-announcement
				>
					{ announcement }
				</span>
			</section>
			<SettingsDisclosure
				id   ={ settingsId }
				title={ t( "sampleControls" ) }
				hint ={ t( "sampleControlsHint" ) }
				data-prototype-settings
			>
				<div className={ styles.settingsBody }>
					<div>
						<h3>{ t( "fieldsShown", { table: table.title } ) }</h3>
						<p>{ t( "fieldScope" ) }</p>
					</div>
					<div className={ styles.fieldVisibility }>
						{ orderedFields
							.filter( ( field ) => field.id !== CATEGORY_LOOKUP_FIELD_ID )
							.map( ( field ) => (
								<label key={ field.id }>
									<input
										type    ="checkbox"
										checked ={ state.visibility[ table.id ].includes( field.id ) }
										onChange={ ( event ) => toggleVisibility( field.id, event.target.checked ) }
									/>
									{ field.label }
								</label>
							) ) }
					</div>
					<div className={ styles.sampleActions }>
						<Button type="button" onClick={ rerunCategorisation }>
							{ t( "rerun" ) }
						</Button>
						<Button
							type    ="button"
							onClick ={ addDemoTransaction }
							disabled={ state.addedTransactions.length >= MAX_ADDED_TRANSACTIONS }
						>
							{ t( "addTransaction" ) }
						</Button>
						<small>
							{ t( "samplesAdded", {
								count: state.addedTransactions.length,
								max: MAX_ADDED_TRANSACTIONS,
							} ) }
						</small>
						<Button variant="destructive" type="button" onClick={ resetDemo }>
							{ t( "reset" ) }
						</Button>
					</div>
					{ state.rules.length > 0 && (
						<div className={ styles.rulesList }>
							<h3>{ t( "savedMerchantRules" ) }</h3>
							<ul>
								{ state.rules.map( ( rule ) => (
									<li key={ rule.merchant }>
										<span>
											<strong>{ rule.merchant }</strong> → { rule.category }
										</span>
										<small>{ t( "exactMatch" ) }</small>
									</li>
								) ) }
							</ul>
						</div>
					) }
				</div>
			</SettingsDisclosure>
			<p className={ styles.notice } role="status" aria-live="polite">
				{ notice }
			</p>
			{ pickerTransaction && (
				<CategoryPicker
					transaction         ={ pickerTransaction }
					category            ={ categoryFor( state, pickerTransaction ).category }
					categories          ={ state.categories }
					options             ={ state.lookupOptions[ TRANSACTION_CATEGORIES_LOOKUP_ID ] ?? [] }
					match               ={ categoryFor( state, pickerTransaction ).suggestionMatch }
					reviewStatus        ={ reviewStatusFor( pickerTransaction ) }
					opener              ={ pickerOpener }
					onClose             ={ () => setPickerId( null ) }
					onAssign            ={ assignFromPicker }
					onClear             ={ clearManualCategory }
					onAutomatic         ={ useAutomatic }
					onConfirmSuggestion ={ confirmCategorySuggestion }
					onDismissSuggestion ={ dismissCategorySuggestion }
					onReviewStatusChange={ ( status ) => updateReviewStatus( pickerTransaction.id, status ) }
				/>
			) }
			{ lookupPickerTransaction && lookupPickerField && lookupPickerResolution && lookupPickerTarget && (
				<SmartLookupPicker
					transaction         ={ lookupPickerTransaction }
					field               ={ lookupPickerField }
					options             ={ lookupPickerOptions }
					resolution          ={ lookupPickerResolution }
					reviewStatus        ={ reviewStatusFor( lookupPickerTransaction ) }
					opener              ={ lookupPickerTarget.opener }
					onClose             ={ () => setLookupPickerTarget( null ) }
					onAssign            ={ assignLookupOption }
					onCreate            ={ createLookupOptionAndAssign }
					onConfirm           ={ confirmLookupSuggestion }
					onClear             ={ clearLookupValue }
					onDismiss           ={ dismissLookupSuggestion }
					onAutomatic         ={ useAutomaticLookup }
					onReviewStatusChange={ ( status ) => updateReviewStatus( lookupPickerTransaction.id, status ) }
				/>
			) }
			{ ruleDraft && (
				<Modal
					title    ={ t( "confirmRule" ) }
					opener   ={ ruleDraft.opener }
					onClose  ={ () => setRuleDraft( null ) }
					className={ styles.confirmModal }
				>
					<p>
						{ t.rich( "rulePrompt", {
							merchant: ruleDraft.merchant,
							category: ruleDraft.category,
							value: ( chunks ) => <strong>{ chunks }</strong>,
						} ) }
					</p>
					<p className={ editorStyles.subtle }>{ t( "ruleHint" ) }</p>
					<div className={ styles.modalActions }>
						<Button variant="primary" type="button" onClick={ confirmRule }>
							{ t( "saveRule" ) }
						</Button>
						<Button type="button" onClick={ () => setRuleDraft( null ) }>
							{ t( "notNow" ) }
						</Button>
					</div>
				</Modal>
			) }
			{ editTableOpen && (
				<Modal
					title    ={ tableCopy( "edit" ) }
					opener   ={ tableOpener }
					onClose  ={ () => setEditTableOpen( false ) }
					className={ editorStyles.tableConfigModal }
					footer   ={
						<Button variant="primary" type="button" onClick={ () => setEditTableOpen( false ) }>
							{ tableCopy( "done" ) }
						</Button>
					}
				>
					<p className={ editorStyles.modalIntro }>{ t( "editTableIntro", { table: table.title } ) }</p>

					<div className={ editorStyles.tableLayoutSettings }>
						<label>
							{ settings( "title" ) }
							<input
								key         ={ table.title }
								defaultValue={ table.title }
								maxLength   ={ 80 }
								onBlur      ={ ( event ) => {
									const title = event.currentTarget.value.trim();
									if ( !title ) {
										event.currentTarget.value = table.title;
										return;
									}
									if ( title !== table.title ) {
										onTableChange( { title } );
									}
								} }
							/>
						</label>
						<SingleChoiceDropdown
							label   ={ settings( "width" ) }
							value   ={ table.span }
							options ={ [
								{ value: "half", label: settings( "half" ) },
								{ value: "full", label: settings( "full" ) },
							] }
							onChange={ ( value ) => onTableChange( { span: value === "full" ? "full" : "half" } ) }
						/>
						<label>
							{ t( "recordsPerPage" ) }
							<NumberSetting
								min        ={ MIN_PAGE_SIZE }
								max        ={ MAX_PAGE_SIZE }
								value      ={ pageSize }
								describedBy={ pageSizeHintId }
								onCommit   ={ ( next ) => {
									if ( next !== pageSize ) {
										onTableChange( { pageSize: next } );
									}
								} }
							/>
						</label>
						{ onRemove && (
							<Button variant="destructive" type="button" onClick={ onRemove }>
								{ settings( "removeTable" ) }
							</Button>
						) }
						<small>{ settings( "layoutHint" ) }</small>
						<small id={ pageSizeHintId }>{ t( "recordsPerPageHint", { max: MAX_PAGE_SIZE } ) }</small>
					</div>
					<div className={ editorStyles.tableLayoutSettings }>
						<SingleChoiceDropdown
							label   ={ fieldsCopy( "mobileView" ) }
							value   ={ mobileLayout }
							options ={ [
								{ value: "detail", label: fieldsCopy( "detail" ) },
								{ value: "summary", label: fieldsCopy( "summary" ) },
							] }
							onChange={ ( value ) =>
								onTableChange( { mobileLayout: value === "summary" ? "summary" : "detail" } )
							}
						/>
						{ Array.from(
							{ length: Math.min( MAX_MOBILE_PINS, pinnedFields.length + 1 ) },
							( _, index ) => {
								const pin = pinnedFields[ index ];
								return (
									<SingleChoiceDropdown
										key     ={ index }
										label   ={ fieldsCopy( "mobilePin", { position: index + 1 } ) }
										value   ={ pin?.id ?? "none" }
										options ={ [
											{ value: "none", label: fieldsCopy( "none" ) },
											...pinOptions
												.filter(
													( field ) =>
														field.id === pin?.id || !pinnedFields.includes( field )
												)
												.map( ( field ) => ( { value: field.id, label: field.label } ) ),
										] }
										onChange={ ( value ) => {
											const pins = pinnedFields.map( ( field ) => field.id );
											pins.splice( index, 1, ...( value === "none" ? [] : [ value ] ) );
											onTableChange( { mobilePinnedFields: pins } );
										} }
									/>
								);
							}
						) }
					</div>
					<div className={ editorStyles.tableConfigLayout }>
						<section
							className ={ editorStyles.tableConfigFields }
							aria-label={ fieldsCopy( "tableFields" ) }
						>
							<h3>{ fieldsCopy( "fields" ) }</h3>
							<div className={ editorStyles.sourceFields }>
								<label>
									<input
										type    ="checkbox"
										checked ={ showDate }
										onChange={ ( event ) =>
											onTableChange( { showDate: event.target.checked } )
										}
									/>
									{ t( "dateCreated" ) }
								</label>
								<div>
									<label>
										<input
											type    ="checkbox"
											checked ={ showAmount }
											onChange={ ( event ) =>
												onTableChange( { showAmount: event.target.checked } )
											}
										/>
										{ t( "amount" ) }
									</label>
									<Button
										iconOnly
										type      ="button"
										aria-label={ t( "editAmount" ) }
										title     ={ t( "editAmount" ) }
										onClick   ={ () => editField( amountField ) }
									>
										<ActionIcon action="edit" />
									</Button>
								</div>
							</div>
							<TableFieldsEditor
								fixedField={ {
									id: CATEGORY_LOOKUP_FIELD_ID,
									label: t( "category" ),
									description: t( "categoryDescription" ),
									deleteLabel: t( "categoryDelete" ),
								} }
								fields    ={ orderedFields }
								visibleIds={ state.visibility[ table.id ] }
								customIds ={ state.fields.map( ( field ) => field.id ) }
								onToggle  ={ toggleVisibility }
								onEdit    ={ editField }
								onDelete  ={ removeField }
								onReorder ={ reorderField }
							/>
						</section>
						<PreFilterSettingsEditor
							fields  ={ filterFields }
							filters ={ state.preFilters[ table.id ] }
							onChange={ updatePreFilters }
						/>
					</div>
				</Modal>
			) }
			{ addFieldOpen && (
				<FieldDialog
					opener         ={ fieldOpener }
					lookups        ={ allLookups( state ) }
					lookupOptions  ={ state.lookupOptions }
					sourceFields   ={ sourceFieldsFor( allFields ) }
					editingField   ={ editingField }
					draft          ={ fieldDraft }
					onDraftChange  ={ ( changes ) => setFieldDraft( ( current ) => ( { ...current, ...changes } ) ) }
					onClose        ={ closeFieldDialog }
					onBack         ={ editingField ? backToTable : undefined }
					onDiscard      ={ () => {
						backToTable();
						setFieldDraft( emptyFieldDraft() );
					} }
					onManageLookups={ openLookupsFromField }
					onSave         ={ saveField }
					onAddAmount    ={
						!editingField && !showAmount
							? () => {
									onTableChange( { showAmount: true } );
									setFieldDraft( emptyFieldDraft() );
									setAddFieldOpen( false );
								}
							: undefined
					}
				/>
			) }
		</>
	);
}
