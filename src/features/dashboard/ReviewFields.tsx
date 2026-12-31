"use client";

import type { Coverage } from "@/lib/dashboard/coverage";
import { Button } from "@/components/ui/button/Button";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import type { FormEvent, MouseEvent, ReactNode } from "react";
import { arrayMove } from "@dnd-kit/sortable";
import type { DatasetField } from "@/lib/datasets/contracts";
import type { PreFilter, PreFilterField } from "@/lib/dashboard/preFilters";
import { defaultTableField, type DashboardTableConfig } from "@/lib/dashboard/contracts";
import { negativeRuleFields } from "@/lib/review/negativeWhen";
import PreFilterSettingsEditor from "@/components/review/PreFilterSettingsEditor";
import ExpandingActionButton from "@/components/ui/expanding-button/ExpandingActionButton";
import ActionIcon from "@/components/ui/icons/ActionIcon";
import { Modal } from "@/components/ui/dialog/Modal";
import { ModalPresence } from "@/components/ui/dialog/ModalPresence";
import { useUnsavedEditor } from "@/components/ui/unsaved/unsavedEditors";
import SingleChoiceDropdown from "@/components/dropdown/SingleChoiceDropdown";
import TableFieldsEditor from "@/components/review/TableFieldsEditor";
import { lookupOptions } from "./useDashboardReview";
import type { DashboardReview, ReviewField } from "./useDashboardReview";
import styles from "./reviewFields.module.css";
import editorStyles from "@/components/review/reviewEditor.module.css";
import FieldDialog, { type FieldDialogError } from "./review/components/FieldDialog";
import ReviewFilterBar, { type ReviewFilterTab } from "./review/components/ReviewFilterBar";
import {
	emptyFieldDraft,
	fieldDraftFrom,
	fieldFromDraft,
	negativeRuleOf,
	optionsFromDraft,
	type FieldDraft,
} from "./review/model/fieldDraft";
export type { ReviewFilterTab } from "./review/components/ReviewFilterBar";
import { newId } from "@/lib/newId";

type Props = {
	datasetId: string;
	sourceFields: DatasetField[];
	preFilterFields: PreFilterField[];
	review: DashboardReview;
	table: DashboardTableConfig;
	filterTabs: ReviewFilterTab[];
	activeFilterId: string;
	unavailableFilterCount: number;
	coverage: Coverage;
	hasMore: boolean;
	isShowingLookups?: boolean;
	mobilePinSourceIds?: string[];
	addActionPreview?: boolean;
	onAddActionPreviewChange?: ( preview: boolean ) => void;
	onManageLookups?: () => void;
	onFilterChange: ( id: string ) => void;
	onUpdate: ( patch: Partial<DashboardTableConfig> ) => void;
	children: ( slots: {
		addFieldButton: ReactNode;
		filterBar: ReactNode;
		settingsContent: ReviewTableSettings;
	} ) => ReactNode;
};

export type ReviewTableSettings = { mobile: ReactNode; fieldsAndFilters: ReactNode };

type PendingDelete = { field: ReviewField; opener: HTMLElement };

export default function ReviewFields( {
	datasetId,
	sourceFields,
	preFilterFields,
	review,
	table,
	isShowingLookups = false,
	mobilePinSourceIds,
	addActionPreview,
	onAddActionPreviewChange,
	onManageLookups,
	filterTabs,
	activeFilterId,
	unavailableFilterCount,
	coverage,
	hasMore,
	onFilterChange,
	onUpdate,
	children,
}: Props ) {
	const t                                               = useTranslations( "review.tableFields" );
	const fieldCopy                                       = useTranslations( "review.fieldEditor" );
	const [ draft, setDraft ]                             = useState<FieldDraft | null>( null );
	// The draft as the dialog opened it. Both outlive the dialog while the user visits Lookups.
	const [ openedDraft, setOpenedDraft ]                 = useState<FieldDraft | null>( null );
	useUnsavedEditor( !!draft && JSON.stringify( draft ) !== JSON.stringify( openedDraft ) );
	const [ fieldDialogOpen, setFieldDialogOpen ]         = useState( false );
	const [ editingId, setEditingId ]                     = useState<string | null>( null );
	const [ fieldError, setFieldError ]                   = useState<FieldDialogError | null>( null );
	const [ openerElement, setOpenerElement ]             = useState<HTMLElement | null>( null );
	const [ pendingDelete, setPendingDelete ]             = useState<PendingDelete | null>( null );
	const [ deleteError, setDeleteError ]                 = useState( "" );
	const [ returnToFieldDialog, setReturnToFieldDialog ] = useState( false );
	const lookupReturnSeen                                = useRef( false );
	const fieldHeadingRef                                 = useRef<HTMLHeadingElement>( null );
	const fields                                          = review.fields.filter( ( field ) => field.datasetId === datasetId );
	const visibleIds                                      = ( table.reviewFieldIds ?? [] ).filter( ( id ) => fields.some( ( field ) => field.id === id ) );
	const lookups                                         = review.lookups;
	const savedFieldOrder                                 = table.reviewFieldOrder ?? [];
	const orderedFields                                   = ( () => {
		const byId    = new Map( fields.map( ( field ) => [ field.id, field ] ) );
		const ordered = savedFieldOrder.flatMap( ( id ) => {
			const field = byId.get( id );
			if ( !field ) {
				return [];
			}
			byId.delete( id );
			return [ field ];
		} );
		return [ ...ordered, ...byId.values() ];
	} )();
	const orderedFieldIds                                 = orderedFields.map( ( field ) => field.id );
	const visibleReviewFields                             = orderedFields.filter( ( field ) => visibleIds.includes( field.id ) );
	const sourceColumnIds                                 = table.fields.map( ( column ) => column.fieldId );
	const sourceColumns                                   = table.fields.flatMap( ( column ) => {
		const field = sourceFields.find( ( item ) => item.id === column.fieldId );
		return field ? [ { ...field, label: column.label || field.label } ] : [];
	} );
	const hiddenSourceFields                              = sourceFields.filter( ( field ) => !sourceColumnIds.includes( field.id ) );
	const mobilePinSourceIdSet                            = mobilePinSourceIds ? new Set( mobilePinSourceIds ) : null;
	const mobileFieldOptions                              = [
		...table.fields
			.filter( ( field ) => !mobilePinSourceIdSet || mobilePinSourceIdSet.has( field.fieldId ) )
			.map( ( field ) => ( { id: field.fieldId, label: field.label } ) ),
		...visibleReviewFields.map( ( field ) => ( { id: field.id, label: field.label } ) ),
	];
	const validMobilePins                                 = ( table.mobilePinnedFieldIds ?? [] ).filter(
		( id, index, all ) => mobileFieldOptions.some( ( field ) => field.id === id ) && all.indexOf( id ) === index
	);
	const suggestionSources                               = [
		...sourceFields
			.filter( ( field ) => field.type === "text" || field.type === "json" )
			.map( ( field ) => ( { id: field.id, label: field.label } ) ),
		...fields
			.filter( ( field ) => field.type === "text" )
			.map( ( field ) => ( { id: field.id, label: t( "reviewLabel", { field: field.label } ) } ) ),
	];
	const parseSources                                    = [
		...suggestionSources,
		...sourceFields
			.filter( ( field ) => field.type === "number" )
			.map( ( field ) => ( { id: field.id, label: field.label } ) ),
	];
	const ruleFields                                      = negativeRuleFields( datasetId, sourceFields, fields, draft?.id ?? "", lookups ).map(
		( field ) =>
			fields.some( ( item ) => item.id === field.id )
				? { ...field, label: t( "reviewLabel", { field: field.label } ) }
				: field
	);
	const fieldEditorDefinitions                          = orderedFields.map( ( field ) => ( {
		id: field.id,
		label: field.label,
		type: field.type === "multiple" ? "multi-select" : field.type,
	} ) );

	const _openDraft = ( next: FieldDraft ) => {
		setDraft( next );
		setOpenedDraft( next );
		setFieldDialogOpen( true );
	};

	const openNewField = ( event: MouseEvent<HTMLButtonElement> ) => {
		setOpenerElement( event.currentTarget );
		setEditingId( null );
		setFieldError( null );
		_openDraft( emptyFieldDraft( newId( "review-field" ), lookups[ 0 ]?.id ?? "" ) );
	};

	const openEditField = ( field: ReviewField ) => {
		const activeElement = document.activeElement;
		setOpenerElement( activeElement instanceof HTMLElement ? activeElement : null );
		setEditingId( field.id );
		setFieldError( null );
		_openDraft( fieldDraftFrom( field ) );
	};

	const closeFieldDialog = () => {
		setFieldDialogOpen( false );
		setDraft( null );
		setEditingId( null );
		setFieldError( null );
		setReturnToFieldDialog( false );
	};

	const saveField = ( event: FormEvent<HTMLFormElement> ) => {
		event.preventDefault();
		if ( !draft ) {
			return;
		}
		const label         = draft.label.trim();
		if ( !label ) {
			setFieldError( { message: fieldCopy( "nameRequired" ), field: "name" } );
			return;
		}
		const isChoiceField = draft.type === "lookup" || draft.type === "multiple";
		const usesLookup    = isChoiceField && draft.choiceSource === "lookup";
		const options       = optionsFromDraft( draft );
		const parsesNumber  = draft.type === "number" && draft.parseNumber;
		if ( parsesNumber && !draft.parseFrom ) {
			setFieldError( { message: fieldCopy( "parseSourceRequired" ), field: "parser" } );
			return;
		}
		const negativeWhen  = parsesNumber && draft.negativeRule ? negativeRuleOf( draft, ruleFields ) : null;
		if ( parsesNumber && draft.negativeRule && !negativeWhen ) {
			setFieldError( { message: fieldCopy( "negativeRuleIncomplete" ), field: "negative" } );
			return;
		}
		if ( isChoiceField && usesLookup && !lookups.some( ( item ) => item.id === draft.lookupId ) ) {
			setFieldError( { message: fieldCopy( "listRequired" ), field: "list" } );
			return;
		}
		if ( isChoiceField && !usesLookup && options.length === 0 ) {
			setFieldError( { message: fieldCopy( "optionsRequired" ), field: "options" } );
			return;
		}
		if ( isChoiceField && !usesLookup && options.length > 20 ) {
			setFieldError( { message: fieldCopy( "tooManyOptions" ), field: "options" } );
			return;
		}
		if ( isChoiceField && !usesLookup && options.some( ( option ) => option.length > 40 ) ) {
			setFieldError( { message: fieldCopy( "optionTooLong" ), field: "options" } );
			return;
		}
		if (
			isChoiceField &&
			!usesLookup &&
			new Set( options.map( ( option ) => option.toLocaleLowerCase() ) ).size !== options.length
		) {
			setFieldError( { message: fieldCopy( "duplicateOptions" ), field: "options" } );
			return;
		}
		const field         = fieldFromDraft( draft, datasetId, options, negativeWhen );
		const error         = review.saveField( field );
		if ( error ) {
			setFieldError( { message: error } );
			return;
		}
		if ( !editingId ) {
			onUpdate( {
				reviewFieldIds: [ ...( table.reviewFieldIds ?? [] ), field.id ],
				reviewFieldOrder: [
					...savedFieldOrder,
					...orderedFieldIds.filter( ( id ) => !savedFieldOrder.includes( id ) ),
					field.id,
				],
			} );
		}
		closeFieldDialog();
	};

	const manageLookups = () => {
		if ( !onManageLookups ) {
			return;
		}
		lookupReturnSeen.current = false;
		setReturnToFieldDialog( true );
		setFieldDialogOpen( false );
		onManageLookups();
	};

	useEffect( () => {
		if ( isShowingLookups ) {
			lookupReturnSeen.current = true;
			return;
		}
		if ( returnToFieldDialog && lookupReturnSeen.current ) {
			lookupReturnSeen.current = false;
			window.queueMicrotask( () => {
				setReturnToFieldDialog( false );
				setFieldDialogOpen( true );
			} );
		}
	}, [ isShowingLookups, returnToFieldDialog ] );

	const updateFilters = ( filters: PreFilter[] ) => onUpdate( { preFilters: filters } );

	const reorderSourceColumn = ( sourceId: string, targetId: string ) => {
		const from = sourceColumnIds.indexOf( sourceId );
		const to   = sourceColumnIds.indexOf( targetId );
		if ( from < 0 || to < 0 || from === to ) {
			return;
		}
		onUpdate( { fields: arrayMove( table.fields, from, to ) } );
	};

	const toggleField = ( fieldId: string, enabled: boolean ) => {
		const next = enabled ? [ ...visibleIds, fieldId ] : visibleIds.filter( ( id ) => id !== fieldId );
		onUpdate( { reviewFieldIds: next } );
	};

	const reorderField = ( sourceId: string, targetId: string ) => {
		const from           = orderedFieldIds.indexOf( sourceId );
		const to             = orderedFieldIds.indexOf( targetId );
		if ( from < 0 || to < 0 || from === to ) {
			return;
		}
		const nextKnownOrder = [ ...orderedFieldIds ];
		const [ moved ]      = nextKnownOrder.splice( from, 1 );
		nextKnownOrder.splice( to, 0, moved );
		const knownIds       = new Set( orderedFieldIds );
		const completeOrder  = [
			...savedFieldOrder,
			...orderedFieldIds.filter( ( id ) => !savedFieldOrder.includes( id ) ),
		];
		let index            = 0;
		const next           = completeOrder.map( ( id ) => ( knownIds.has( id ) ? nextKnownOrder[ index++ ] : id ) );
		onUpdate( { reviewFieldOrder: next } );
	};

	const deleteField = () => {
		if ( !pendingDelete ) {
			return;
		}
		const error = review.removeField( pendingDelete.field );
		if ( error ) {
			setDeleteError( error );
			return;
		}
		setPendingDelete( null );
		setDeleteError( "" );
		window.requestAnimationFrame( () => fieldHeadingRef.current?.focus( { preventScroll: true } ) );
	};

	const openDeleteConfirmation = ( definition: { id: string }, opener: HTMLElement ) => {
		const field = fields.find( ( item ) => item.id === definition.id );
		if ( !field ) {
			return;
		}
		setDeleteError( "" );
		setPendingDelete( { field, opener } );
	};

	const filterBar                            = (
		<ReviewFilterBar
			filterTabs            ={ filterTabs }
			activeFilterId        ={ activeFilterId }
			unavailableFilterCount={ unavailableFilterCount }
			coverage              ={ coverage }
			hasMore               ={ hasMore }
			loadedCount           ={ filterTabs[ 0 ]?.count ?? 0 }
			onFilterChange        ={ onFilterChange }
		/>
	);
	const settingsContent: ReviewTableSettings = {
		mobile: (
			<div className={ editorStyles.tableLayoutSettings }>
				<SingleChoiceDropdown
					label   ={ t( "mobileView" ) }
					value   ={ table.mobileLayout ?? "detail" }
					onChange={ ( value ) =>
						onUpdate( { mobileLayout: value === "summary" ? "summary" : "detail" } )
					}
					options ={ [
						{ value: "detail", label: t( "detail" ) },
						{ value: "summary", label: t( "summary" ) },
					] }
				/>
				{ Array.from(
					{ length: Math.min( 3, mobileFieldOptions.length, validMobilePins.length + 1 ) },
					( _, index ) => {
						const pinId = validMobilePins[ index ] ?? "none";
						return (
							<SingleChoiceDropdown
								key     ={ index }
								label   ={ t( "mobilePin", { position: index + 1 } ) }
								value   ={ pinId }
								options ={ [
									{ value: "none", label: t( "none" ) },
									...mobileFieldOptions
										.filter(
											( field ) =>
												field.id === pinId || !validMobilePins.includes( field.id )
										)
										.map( ( field ) => ( { value: field.id, label: field.label } ) ),
								] }
								onChange={ ( value ) => {
									const pins = [ ...validMobilePins ];
									pins.splice( index, 1, ...( value === "none" ? [] : [ value ] ) );
									onUpdate( { mobilePinnedFieldIds: pins } );
								} }
							/>
						);
					}
				) }
			</div>
		),
		fieldsAndFilters: (
			<div className={ editorStyles.tableConfigLayout }>
				<section className={ editorStyles.tableConfigFields } aria-label={ t( "tableFields" ) }>
					<h3 ref={ fieldHeadingRef } tabIndex={ -1 }>
						{ t( "fields" ) }
					</h3>
					<h4 className={ styles.fieldGroupLabel }>{ t( "sourceColumns" ) }</h4>
					<TableFieldsEditor
						fields    ={ sourceColumns }
						visibleIds={ sourceColumnIds }
						canToggle ={ () => table.fields.length > 1 }
						onToggle  ={ ( fieldId ) =>
							onUpdate( { fields: table.fields.filter( ( column ) => column.fieldId !== fieldId ) } )
						}
						onReorder ={ reorderSourceColumn }
					/>
					{ hiddenSourceFields.length > 0 && (
						<div className={ `${ editorStyles.sourceFields } ${ styles.hiddenSourceFields }` }>
							{ hiddenSourceFields.map( ( field ) => (
								<label key={ field.id }>
									<input
										type    ="checkbox"
										checked ={ false }
										onChange={ () =>
											onUpdate( { fields: [ ...table.fields, defaultTableField( field ) ] } )
										}
									/>
									{ field.label }
								</label>
							) ) }
						</div>
					) }
					<h4 className={ styles.fieldGroupLabel }>{ t( "reviewFields" ) }</h4>
					{ !review.ready ? (
						<p className={ styles.scopeNote }>{ t( "loading" ) }</p>
					) : fields.length === 0 ? (
						<p className={ styles.empty }>{ t( "empty" ) }</p>
					) : (
						<TableFieldsEditor
							fields    ={ fieldEditorDefinitions }
							visibleIds={ visibleIds }
							customIds ={ fields.map( ( field ) => field.id ) }
							onToggle  ={ toggleField }
							onEdit    ={ ( definition ) => {
								const field = fields.find( ( item ) => item.id === definition.id );
								if ( field ) {
									openEditField( field );
								}
							} }
							onDelete  ={ openDeleteConfirmation }
							onReorder ={ reorderField }
						/>
					) }
				</section>
				<PreFilterSettingsEditor
					context              ="production"
					fields               ={ preFilterFields }
					filters              ={ table.preFilters ?? [] }
					filterNamePlaceholder={ t( "filterExample" ) }
					onChange             ={ updateFilters }
				/>
			</div>
		),
	};
	const addFieldButton                       = (
		<>
			<ExpandingActionButton
				label          ={ fieldCopy( "add" ) }
				icon           ={ <ActionIcon action="add" /> }
				expandedWidth  ={ 132 }
				anchorEnd
				preview        ={ addActionPreview }
				onPreviewChange={ onAddActionPreviewChange }
				disabled       ={ !review.ready }
				onClick        ={ openNewField }
			/>
			<ModalPresence>
				{ draft && fieldDialogOpen && (
					<FieldDialog
						draft          ={ draft }
						editing        ={ Boolean( editingId ) }
						lookups        ={ lookups }
						optionsByLookup={ review.lookups.map( ( lookup ) => ( {
							id: lookup.id,
							options: lookupOptions( lookup ),
						} ) ) }
						sourceFields   ={ suggestionSources }
						parseSources   ={ parseSources }
						ruleFields     ={ ruleFields }
						opener         ={ openerElement }
						onChange       ={ ( changes ) => {
							setFieldError( null );
							setDraft( ( current ) => ( current ? { ...current, ...changes } : current ) );
						} }
						onClose        ={ closeFieldDialog }
						onBack         ={ editingId ? closeFieldDialog : undefined }
						onCancel       ={ closeFieldDialog }
						onManageLookups={ onManageLookups ? manageLookups : undefined }
						onSave         ={ saveField }
						error          ={ fieldError }
					/>
				) }
			</ModalPresence>
			<ModalPresence>
				{ pendingDelete && (
					<Modal
						title  ={ t( "deleteField" ) }
						opener ={ pendingDelete.opener }
						onClose={ () => {
							setPendingDelete( null );
							setDeleteError( "" );
						} }
						footer ={
							<>
								<Button type="button" onClick={ () => setPendingDelete( null ) }>
									{ fieldCopy( "cancel" ) }
								</Button>
								<Button variant="dangerConfirm" type="button" onClick={ deleteField }>
									{ t( "deleteField" ) }
								</Button>
							</>
						}
					>
						<p className={ styles.deleteMessage }>
							{ t( "deleteConfirmation", { field: pendingDelete.field.label } ) }
						</p>
						{ deleteError && (
							<p className={ styles.error } role="alert">
								{ deleteError }
							</p>
						) }
					</Modal>
				) }
			</ModalPresence>
		</>
	);
	return children( { addFieldButton, filterBar, settingsContent } );
}
