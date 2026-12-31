"use client";

import { planPeriods } from "@/lib/dashboard/periods";
import { readBound, orderedWindow } from "@/lib/dashboard/orderedRead";
import { MAX_IMPORT_RECORDS } from "@/lib/datasets/contracts";
import { coverageFor } from "@/lib/dashboard/coverage";
import { dayReader } from "@/lib/dashboard/days";
import { useZone } from "@/lib/dashboard/useTimeZone";
import { Button } from "@/components/ui/button/Button";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import type { CSSProperties, MouseEvent, ReactNode } from "react";
import type {
	DatasetBinding,
	DatasetDefinition,
	FilterOptions,
	DatasetField,
	DatasetRecord,
} from "@/lib/datasets/contracts";
import { matchesPreFilter, parsePreFilter, type PreFilter } from "@/lib/dashboard/preFilters";
import { fetchLimitFor, pageSizeFor, type DashboardTableConfig } from "@/lib/dashboard/contracts";
import { useDatasetTable } from "@/lib/dashboard/useDatasetTable";
import { Modal } from "@/components/ui/dialog/Modal";
import { ModalPresence } from "@/components/ui/dialog/ModalPresence";
import Pager from "@/components/ui/pager/Pager";
import { formatTimestamp } from "@/lib/i18n/format";
import ActionIcon from "@/components/ui/icons/ActionIcon";
import ExpandingButton from "@/components/ui/expanding-button/ExpandingButton";
import editorStyles from "@/components/review/reviewEditor.module.css";
import MobileRecordCard, { type MobileRecordField } from "./MobileRecordCard";
import DesktopRecordRow from "./DesktopRecordRow";
import RecordDetailsDialog from "./RecordDetailsDialog";
import { fieldFor, tableValueFrom, filterFieldsFor, reviewValueForFilter } from "./model/tableRecords";
import ReviewFields from "./ReviewFields";
import type { ReviewFilterTab, ReviewTableSettings } from "./ReviewFields";
import DashboardReviewCell, { useReviewValueLabel } from "./DashboardReviewCell";
import type { DashboardReview, ReviewField } from "./useDashboardReview";
import { useTablePaging } from "./controllers/useTablePaging";
import styles from "./dashboard.module.css";

type DashboardTableProps = {
	adapter: DatasetBinding | undefined;
	// The definition with discovered fields; the binding keeps the base one for validating reads.
	dataset?: DatasetDefinition;
	table: DashboardTableConfig;
	onConnect?: ( event: MouseEvent<HTMLButtonElement> ) => void;
	onManageLookups?: () => void;
	onReaderPause?: ( id: string, paused: boolean ) => void;
	isShowingLookups?: boolean;
	settings?: ( options: FilterOptions, reviewSettings: ReviewTableSettings | null ) => ReactNode;
	review?: DashboardReview;
	onUpdate?: ( patch: Partial<DashboardTableConfig> ) => void;
	handle?: ReactNode;
};

type ValidFilter = { filter: PreFilter; fieldId: string };

// The ICU select arguments in the table messages take "yes" or "no".
const yesNo = ( value: boolean ) => ( value ? "yes" : "no" );

export default function DashboardTable( props: DashboardTableProps ) {
	const t = useTranslations( "dashboard.table" );
	if ( !props.adapter ) {
		return (
			<section className={ styles.tableCard }>
				<h2>{ props.table.title }</h2>
				<p className={ styles.tableError } role="alert">
					{ t( "datasetMissing" ) }
				</p>
			</section>
		);
	}
	return <LoadedDashboardTable { ...props } adapter={ props.adapter } />;
}

function LoadedDashboardTable( {
	adapter,
	dataset: effectiveDataset,
	table,
	onConnect,
	onManageLookups,
	onReaderPause,
	isShowingLookups,
	settings,
	review,
	onUpdate,
	handle,
}: Omit<DashboardTableProps, "adapter"> & { adapter: DatasetBinding } ) {
	const dataset                                   = effectiveDataset ?? adapter.dataset;
	const t                                         = useTranslations( "dashboard.table" );
	const { zone, today }                           = useZone();
	const readError                                 = useTranslations( "dashboard.readErrors" );
	const reviewValueLabel                          = useReviewValueLabel();
	const detailsId                                 = useId();
	const needsCredential                           = adapter.authentication === "read-token";
	const [ activeFilterId, setActiveFilterId ]     = useState( "all" );
	const [ reviewExpandedId, setReviewExpandedId ] = useState<string | null>( null );
	const [ popoutId, setPopoutId ]                 = useState<string | null>( null );
	const [ popoutOpener, setPopoutOpener ]         = useState<HTMLElement | null>( null );
	const [ editOpener, setEditOpener ]             = useState<HTMLButtonElement | null>( null );
	const [ addPreview, setAddPreview ]             = useState( false );
	const [ refreshPreview, setRefreshPreview ]     = useState( false );
	const [ manualRefresh, setManualRefresh ]       = useState<"idle" | "loading" | "complete">( "idle" );
	const manualRefreshing                          = manualRefresh === "loading";

	const visibleFields                           = table.fields
		.map( ( setting ) => ( { setting, field: fieldFor( dataset, setting.fieldId ) } ) )
		.filter( ( item ): item is { setting: typeof item.setting; field: DatasetField } => !!item.field );
	const primaryField                            =
		visibleFields.find( ( { field } ) => field.id === "name" || field.id === "title" ) ??
		visibleFields.find( ( { field } ) => field.type === "text" && field.id !== dataset.recordId ) ??
		visibleFields[ 0 ];
	const dateField                               = visibleFields.find( ( item ) => item !== primaryField && item.field.type === "date" );
	const mobileFields                            = visibleFields.filter( ( item ) => item !== primaryField && item !== dateField );
	const configurableSourceFields                = dataset.fields.filter(
		( field ) => !field.detailOnly && field.available !== false
	);
	const availableReviewFields                   = review
		? review.fields.filter( ( field ) => field.datasetId === dataset.id )
		: [];
	const reviewFieldById                         = new Map( availableReviewFields.map( ( field ) => [ field.id, field ] ) );
	const visibleReviewIds                        = new Set( table.reviewFieldIds ?? [] );
	const reviewFieldOrder                        = [
		...new Set( [
			...( table.reviewFieldOrder ?? table.reviewFieldIds ?? [] ),
			...( table.reviewFieldIds ?? [] ),
		] ),
	];
	const visibleReviewFields                     = reviewFieldOrder.flatMap( ( id ) => {
		if ( !visibleReviewIds.has( id ) ) {
			return [];
		}
		const field = reviewFieldById.get( id );
		return field ? [ field ] : [];
	} );
	const detailMobileFields: MobileRecordField[] = [
		...mobileFields.map( ( item ) => ( { kind: "source" as const, ...item } ) ),
		...visibleReviewFields.map( ( field ) => ( { kind: "review" as const, field } ) ),
	];
	const mobileFieldById                         = new Map( detailMobileFields.map( ( item ) => [ item.field.id, item ] ) );
	const pinnedMobileFields                      = [ ...new Set( table.mobilePinnedFieldIds ?? [] ) ].slice( 0, 3 ).flatMap( ( id ) => {
		const field = mobileFieldById.get( id );
		return field ? [ field ] : [];
	} );
	const pinnedMobileIds                         = new Set( pinnedMobileFields.map( ( item ) => item.field.id ) );
	const detailStrip                             =
		table.mobileLayout === "summary"
			? []
			: detailMobileFields.filter(
					( item ) => item.kind === "review" || !pinnedMobileIds.has( item.field.id )
				);
	const tableWidth                              =
		visibleFields.reduce( ( total, { setting } ) => total + setting.width, 0 ) +
		visibleReviewFields.length * 220 +
		( dataset.capabilities.details ? 128 : 0 );
	const descriptors                             = review
		? filterFieldsFor( configurableSourceFields, availableReviewFields, review, true )
		: [];
	const validFilters                            = { filters: [] as ValidFilter[], unavailable: 0 };
	for ( const raw of table.preFilters ?? [] ) {
		try {
			const filter = parsePreFilter( raw, descriptors );
			if ( filter.enabled ) {
				validFilters.filters.push( { filter, fieldId: filter.id } );
			}
		} catch {
			validFilters.unavailable += 1;
		}
	}

	const day                           = dayReader( zone );
	const active                        = validFilters.filters.find( ( item ) => item.fieldId === activeFilterId )?.filter;
	const periods                       = planPeriods(
		validFilters.filters.flatMap( ( item ) => item.filter.conditions ),
		today
	);
	const selectedPeriods               = new Map(
		[ ...periods ].filter( ( [ condition ] ) => active?.conditions.includes( condition ) )
	);
	const bound                         = table.sort ? undefined : readBound( adapter, active?.conditions ?? [], zone, today );
	const demandKey                     = JSON.stringify( [
		active?.id,
		active?.conditions,
		zone,
		selectedPeriods.size ? today : null,
	] );
	const state                         = useDatasetTable( adapter, table, bound, demandKey );
	const { expanded, toggleExpanded }  = state;
	const readerPaused                  =
		state.pauseReason === "viewingLaterPage" ||
		state.pauseReason === "viewingOlder" ||
		state.pauseReason === "viewingDetails" ||
		state.pauseReason === "refreshWindowFull";
	useEffect( () => {
		if ( !readerPaused || !onReaderPause ) {
			return;
		}
		onReaderPause( table.id, true );
		return () => onReaderPause( table.id, false );
	}, [ onReaderPause, readerPaused, table.id ] );
	const extent                        = state.extent;
	const order                         = orderedWindow( dataset, bound )( state.records );
	const covered                       = order === "boundary" && !extent.sourcePartial;
	const capped                        = bound && state.cursor && state.records.length >= MAX_IMPORT_RECORDS;
	function valueFor( record: DatasetRecord, fieldId: string ) {
		if ( !review ) {
			return undefined;
		}
		return reviewValueForFilter(
			review,
			availableReviewFields,
			dataset.fields,
			dataset.id,
			fieldId,
			state.recordId( record ),
			record,
			day
		);
	}
	const coverage                      = coverageFor(
		{
			...extent,
			sourcePartial: extent.sourcePartial || order === "invalid" || !!state.error,
			stop: covered ? "boundary" : capped ? "cap" : extent.stop,
		},
		state.records,
		selectedPeriods,
		{ fields: descriptors, defaultField: dataset.fields.find( ( field ) => field.type === "date" )?.id },
		valueFor
	);
	const emptyMessage                  = coverage.notReached
		? t( "notReached" )
		: coverage.incomplete
			? t( "noneLoaded" )
			: t( "empty" );
	const rowsForFilter                 = ( filterId: string ) => {
		if ( !review || filterId === "all" ) {
			return state.records;
		}
		const filter = validFilters.filters.find( ( item ) => item.fieldId === filterId )?.filter;
		if ( !filter ) {
			return state.records;
		}
		return state.records.filter( ( record ) =>
			matchesPreFilter( filter, ( fieldId ) => valueFor( record, fieldId ), periods )
		);
	};
	const filterTabs: ReviewFilterTab[] = review
		? [
				{
					id: "all",
					label: t( "all" ),
					count: state.records.length,
					incomplete: !!state.cursor || coverage.incomplete,
				},
				...validFilters.filters.map( ( { filter } ) => ( {
					id: filter.id,
					label: filter.label,
					count: rowsForFilter( filter.id ).length,
					incomplete: coverage.incomplete || ( !!state.cursor && filter.id !== active?.id ),
				} ) ),
			]
		: [];
	const activeFilterExists            =
		activeFilterId === "all" || validFilters.filters.some( ( item ) => item.fieldId === activeFilterId );
	const shownFilterId                 = activeFilterExists ? activeFilterId : "all";
	const matchingRecords               = rowsForFilter( shownFilterId );
	const pageSize                      = pageSizeFor( table );
	// The key covers what is paged, not the records, so record edits and
	// refreshes keep the page.
	const pagingKey                     = JSON.stringify( [
		shownFilterId,
		validFilters.filters.find( ( item ) => item.fieldId === shownFilterId )?.filter.conditions ?? null,
		pageSize,
		table.datasetId,
		table.filters,
		table.sort ?? null,
	] );
	const paging                        = useTablePaging( {
		itemCount: matchingRecords.length,
		pageSize,
		resetKey: pagingKey,
		loading: state.loading,
		hasOlder: !!state.cursor && dataset.capabilities.pagination,
		setTablePage: state.setTablePage,
		loadOlder: () => state.loadOlder(),
		resetManualRefresh: () => setManualRefresh( "idle" ),
	} );
	const shownRecords                  = matchingRecords.slice( paging.firstIndex, paging.firstIndex + pageSize );
	const visibleRecordKey              = JSON.stringify( shownRecords.map( state.recordId ) );

	useEffect( () => {
		const visibleIds = new Set<string>( JSON.parse( visibleRecordKey ) );
		for ( const recordId of expanded ) {
			if ( visibleIds.has( recordId ) ) {
				continue;
			}
			void toggleExpanded( recordId );
		}
	}, [ visibleRecordKey, expanded, toggleExpanded ] );

	useEffect( () => {
		if ( table.detailsMode !== "popout" || expanded.size < 2 ) {
			return;
		}
		const [ , ...otherIds ] = expanded;
		for ( const recordId of otherIds ) {
			void toggleExpanded( recordId );
		}
	}, [ table.detailsMode, expanded, toggleExpanded ] );

	const activePopoutId =
		table.detailsMode === "popout"
			? popoutId && state.expanded.has( popoutId )
				? popoutId
				: ( state.expanded.values().next().value ?? null )
			: null;
	const detailRecordId = activePopoutId;
	const detailRecord   = detailRecordId
		? ( state.details[ detailRecordId ]?.value ??
			state.records.find( ( record ) => state.recordId( record ) === detailRecordId ) ??
			null )
		: null;
	const detailTitle    = detailRecordId ? ( detailRecord ? labelFor( detailRecord ) : detailRecordId ) : "";

	const closePopout = () => {
		if ( activePopoutId && state.expanded.has( activePopoutId ) ) {
			void state.toggleExpanded( activePopoutId );
		}
		setPopoutId( null );
		setPopoutOpener( null );
	};

	const openPopout = ( recordId: string, opener: HTMLButtonElement ) => {
		if ( activePopoutId && activePopoutId !== recordId && state.expanded.has( activePopoutId ) ) {
			void state.toggleExpanded( activePopoutId );
		}
		if ( !state.expanded.has( recordId ) ) {
			void state.toggleExpanded( recordId );
		}
		setPopoutOpener( opener );
		setPopoutId( recordId );
	};

	const changeFilter = ( filterId: string ) => {
		const nextVisible = new Set( rowsForFilter( filterId ).map( state.recordId ) );
		for ( const recordId of state.expanded ) {
			if ( nextVisible.has( recordId ) ) {
				continue;
			}
			void state.toggleExpanded( recordId );
		}
		setActiveFilterId( filterId );
	};

	const needsConnection = !adapter.createSession;
	const supportsDetails = dataset.capabilities.details;
	const detailColumns   = visibleFields.length + visibleReviewFields.length + Number( supportsDetails );
	const settingsId      = `${ detailsId }-settings`;
	const initialLoading  = !state.refreshedAt && state.records.length === 0 && !state.error;
	const hasLoadedRows   = !!state.refreshedAt || state.records.length > 0;

	const refreshTable = () => {
		if ( state.loading || manualRefreshing ) {
			return;
		}
		setManualRefresh( "loading" );
		void state.refresh().then( ( refreshed ) => setManualRefresh( refreshed ? "complete" : "idle" ) );
	};

	function statusText() {
		if ( manualRefreshing ) {
			return t( "refreshing" );
		}
		if ( initialLoading || state.loading ) {
			return t( "loading" );
		}
		if ( !hasLoadedRows ) {
			return t( "unavailable" );
		}
		return t( "counts", {
			refreshed: yesNo( manualRefresh === "complete" && !state.error ),
			paged: yesNo( paging.pageCount > 1 ),
			from: paging.firstIndex + 1,
			to: paging.firstIndex + shownRecords.length,
			shown: matchingRecords.length,
			filtered: yesNo( !!review && activeFilterId !== "all" ),
			loaded: state.records.length,
			visible: table.visibleRows,
		} );
	}

	function labelFor( record: DatasetRecord ) {
		const label = primaryField
			? tableValueFrom( record, primaryField.field, primaryField.setting, zone )
			: "";
		return label && label !== "—" ? label : state.recordId( record );
	}

	function hasPendingReview( recordId: string, record: DatasetRecord ) {
		return (
			!!review &&
			availableReviewFields.some( ( field ) => {
				const status = review.resolve( field, recordId, record ).status;
				return status === "suggested" || status === "conflict";
			} )
		);
	}

	function detailPanelId( id: string, mobile: boolean ) {
		return `${ detailsId }-${ mobile ? "card" : "row" }-${ id }`;
	}

	function renderDetailsButton( id: string, mobile = false ) {
		const open        = expanded.has( id );
		const popout      = table.detailsMode === "popout";
		const record      = state.records.find( ( item ) => state.recordId( item ) === id );
		const recordLabel = record ? labelFor( record ) : id;
		const ariaLabel   = t(
			popout ? ( open ? "hidePopout" : "showPopout" ) : open ? "hideInline" : "showInline",
			{ record: recordLabel }
		);
		return (
			<ExpandingButton
				label        ={ t( mobile ? "source" : "details" ) }
				title        ={ ariaLabel }
				className    ={ styles.detailsButton }
				expanded     ={ open && !popout }
				aria-label   ={ ariaLabel }
				aria-expanded={ open }
				aria-controls={ popout ? `${ detailsId }-dialog` : open ? detailPanelId( id, mobile ) : undefined }
				aria-haspopup={ popout ? "dialog" : undefined }
				icon         ={
					<svg viewBox="0 0 24 24" aria-hidden="true">
						<path d={ popout ? "M8 16 16 8m-7 0h7v7" : "m6 9 6 6 6-6" } />
					</svg>
				}
				onClick      ={ ( event ) => {
					if ( !popout ) {
						void toggleExpanded( id );
					} else if ( activePopoutId === id ) {
						closePopout();
					} else {
						openPopout( id, event.currentTarget );
					}
				} }
			/>
		);
	}

	function detailError( error: NonNullable<typeof state.error> ) {
		return readError( error === "unavailable" ? "detailUnavailable" : error );
	}

	function renderInlineDetails( id: string, record: DatasetRecord ) {
		const detail = state.details[ id ];
		if ( detail?.loading ) {
			return <p role="status">{ t( "loadingDetails" ) }</p>;
		}
		if ( detail?.error ) {
			return (
				<p className={ styles.tableError } role="alert">
					{ detailError( detail.error ) }
				</p>
			);
		}
		return (
			<dl className={ styles.detailGrid }>
				{ dataset.fields
					.filter( ( field ) => field.available !== false )
					.map( ( field ) => (
						<div key={ field.id }>
							<dt>{ field.label }</dt>
							<dd>
								{ tableValueFrom(
									detail?.value ?? record,
									field,
									table.fields.find( ( setting ) => setting.fieldId === field.id ),
									zone
								) }
							</dd>
						</div>
					) ) }
			</dl>
		);
	}

	function renderReviewValue( field: ReviewField, record: DatasetRecord, id: string ) {
		if ( !review ) {
			return null;
		}
		return (
			<DashboardReviewCell
				field        ={ field }
				record       ={ record }
				recordId     ={ id }
				recordLabel  ={ labelFor( record ) }
				review       ={ review }
				pendingReview={ hasPendingReview( id, record ) }
			/>
		);
	}

	function renderMobileField( item: MobileRecordField, record: DatasetRecord, id: string ) {
		if ( item.kind === "review" ) {
			return (
				<div key={ item.field.id }>
					<dt>{ item.field.label }</dt>
					<dd>{ renderReviewValue( item.field, record, id ) }</dd>
				</div>
			);
		}
		return (
			<div key={ item.field.id }>
				<dt>{ item.setting.label || item.field.label }</dt>
				<dd>{ tableValueFrom( record, item.field, item.setting, zone ) }</dd>
			</div>
		);
	}

	function renderMobileRecord( record: DatasetRecord ) {
		const id = state.recordId( record );
		return (
			<MobileRecordCard
				key                 ={ id }
				id                  ={ id }
				recordLabel         ={ labelFor( record ) }
				reviewPanelId       ={ `${ detailsId }-review-${ id }` }
				date                ={
					dateField ? tableValueFrom( record, dateField.field, dateField.setting, zone ) : undefined
				}
				sourceDetailsOpen   ={ expanded.has( id ) && table.detailsMode !== "popout" }
				sourceDetailsLoading={ Boolean( state.details[ id ]?.loading ) }
				reviewFieldsOpen    ={ reviewExpandedId === id }
				detailStrip         ={ detailStrip }
				pinnedMobileFields  ={ pinnedMobileFields.map( ( item ) => ( {
					id: item.field.id,
					label: item.kind === "source" ? item.setting.label || item.field.label : item.field.label,
					value:
						item.kind === "source"
							? tableValueFrom( record, item.field, item.setting, zone )
							: reviewValueLabel(
									review?.resolve( item.field, id, record ).value ?? null,
									item.field
								),
				} ) ) }
				visibleReviewFields ={ visibleReviewFields }
				renderMobileField   ={ ( item ) => renderMobileField( item, record, id ) }
				renderReviewValue   ={ ( field ) => renderReviewValue( field, record, id ) }
				sourceDetailsButton ={ supportsDetails && renderDetailsButton( id, true ) }
				sourceDetails       ={ () => renderInlineDetails( id, record ) }
				detailPanelId       ={ detailPanelId( id, true ) }
				onToggleFields      ={ () => setReviewExpandedId( ( current ) => ( current === id ? null : id ) ) }
			/>
		);
	}

	const renderContents = (
		addFieldButton: ReactNode,
		filterBar: ReactNode,
		settingsContent: ReviewTableSettings | null
	) => (
		<section
			className        ={ `${ styles.tableCard } ${ table.span === "full" ? styles.fullSpan : "" }` }
			aria-labelledby  ={ `${ detailsId }-title` }
			data-dataset-id  ={ dataset.id }
			data-fetch-limit ={ fetchLimitFor( table ) }
			data-visible-rows={ table.visibleRows }
		>
			<header className={ styles.tableHeader }>
				<p className={ styles.tableKicker }>{ t( needsCredential ? "liveSource" : "demoDataset" ) }</p>
				<div className={ styles.tableTitle }>
					{ handle }
					<h2 id={ `${ detailsId }-title` }>{ table.title }</h2>
				</div>
				<div className={ styles.tableActions }>
					{ addFieldButton }
					{ settings && (
						<Button
							iconOnly
							type         ="button"
							aria-label   ={ t( "edit" ) }
							aria-haspopup="dialog"
							title        ={ t( "edit" ) }
							onClick      ={ ( event ) => setEditOpener( event.currentTarget ) }
						>
							<ActionIcon action="edit" />
						</Button>
					) }
					{ review && (
						<Button
							type      ="button"
							className ={ styles.undoButton }
							aria-label={ t( "undo" ) }
							title     ={ t( "undo" ) }
							disabled  ={ !review.canUndo }
							onClick   ={ review.undo }
						>
							<ActionIcon action="undo" />
							{ t( "undoShort" ) }
						</Button>
					) }
				</div>
			</header>
			{ needsConnection ? (
				<div className={ styles.connectionEmpty }>
					<p>{ t( "connectHint" ) }</p>
					{ onConnect && (
						<Button type="button" onClick={ onConnect }>
							{ t( "connect" ) }
						</Button>
					) }
				</div>
			) : (
				<>
					{ adapter.savedAt && (
						<div className={ styles.connectionEmpty } data-saved-records>
							<p>{ t( "savedSnapshot", { time: formatTimestamp( adapter.savedAt, zone ) } ) }</p>
							{ onConnect && (
								<Button type="button" onClick={ onConnect }>
									{ t( "connect" ) }
								</Button>
							) }
						</div>
					) }
					{ hasLoadedRows ? (
						filterBar
					) : (
						<p className={ styles.loadingFilters }>
							{ t( initialLoading ? "loading" : "unavailable" ) }
						</p>
					) }
					<div
						ref                ={ paging.viewportRef }
						className          ={ styles.tableViewport }
						tabIndex           ={ 0 }
						role               ="region"
						aria-label         ={ t( "recordRegion", { title: table.title } ) }
						data-table-viewport="true"
						style              ={ { "--visible-rows": table.visibleRows } as CSSProperties }
					>
						<table style={ { width: `${ tableWidth }px` } }>
							<caption className={ styles.visuallyHidden }>{ table.title }</caption>
							<thead>
								<tr>
									{ visibleFields.map( ( { setting, field } ) => (
										<th
											key      ={ field.id }
											style    ={ { width: `${ setting.width }px` } }
											scope    ="col"
											aria-sort={
												table.sort?.fieldId === field.id
													? table.sort.direction
													: undefined
											}
										>
											{ setting.label || field.label }
											{ table.sort?.fieldId === field.id && (
												<span aria-hidden="true">
													{ table.sort.direction === "ascending" ? " ↑" : " ↓" }
												</span>
											) }
										</th>
									) ) }
									{ visibleReviewFields.map( ( field ) => (
										<th key={ field.id } style={ { width: "220px" } } scope="col">
											{ field.label }
										</th>
									) ) }
									{ dataset.capabilities.details && (
										<th scope="col" className={ styles.detailsColumn }>
											{ t( "details" ) }
										</th>
									) }
								</tr>
							</thead>
							<tbody>
								{ shownRecords.map( ( record ) => {
									const id   = state.recordId( record );
									const open = expanded.has( id ) && table.detailsMode !== "popout";
									return (
										<DesktopRecordRow
											key              ={ id }
											id               ={ id }
											record           ={ record }
											fields           ={ visibleFields }
											primaryField     ={ primaryField?.field }
											reviewFields     ={ visibleReviewFields }
											renderReviewValue={ ( field ) =>
												renderReviewValue( field, record, id )
											}
											supportsDetails  ={ supportsDetails }
											detailsButton    ={ supportsDetails && renderDetailsButton( id ) }
											inlineDetails    ={
												open
													? {
															id: detailPanelId( id, false ),
															columns: detailColumns,
															content: renderInlineDetails( id, record ),
														}
													: undefined
											}
										/>
									);
								} ) }
								{ hasLoadedRows && !state.loading && shownRecords.length === 0 && (
									<tr>
										<td colSpan={ detailColumns } className={ styles.emptyCell }>
											<span className={ styles.emptyMessage }>{ emptyMessage }</span>
										</td>
									</tr>
								) }
							</tbody>
						</table>
					</div>
					{ shownRecords.length > 0 ? (
						<ul
							ref      ={ paging.cardsRef }
							className={ styles.recordCards }
							style    ={ { "--visible-rows": table.visibleRows } as CSSProperties }
						>
							{ shownRecords.map( renderMobileRecord ) }
						</ul>
					) : (
						hasLoadedRows &&
						!state.loading && <p className={ styles.mobileEmpty }>{ emptyMessage }</p>
					) }
					{ paging.pageCount > 1 && (
						<Pager
							ref        ={ paging.pagerRef }
							label      ={ t( "pagerLabel", { table: table.title } ) }
							currentPage={ paging.currentPage }
							pageCount  ={ paging.pageCount }
							onPage     ={ paging.choosePage }
						/>
					) }

					<footer className={ styles.tableFooter }>
						<div>
							<p className={ styles.tableStatus } role="status" aria-live="polite">
								{ statusText() }
							</p>
							<p className={ styles.tableHint }>
								{ state.refreshedAt
									? t( "refreshedAt", { time: formatTimestamp( state.refreshedAt, zone ) } )
									: t( "waiting" ) }
								<br />
								{ state.pauseReason
									? t( state.pauseReason )
									: t( "refreshInterval", { seconds: table.refreshSeconds } ) }
							</p>
						</div>
						<div className={ styles.footerActions }>
							{ paging.canLoadOlder && (
								<Button
									ref     ={ paging.loadOlderRef }
									type    ="button"
									disabled={ state.loading }
									onClick ={ paging.loadOlder }
								>
									{ t( "loadOlder" ) }
								</Button>
							) }
							<div ref={ paging.refreshSlotRef } className={ styles.refreshSlot }>
								<ExpandingButton
									className     ={ styles.refreshButton }
									label         ={ t( manualRefreshing ? "refreshBusy" : "refresh" ) }
									title         ={ t( "refresh" ) }
									data-anchor-end
									aria-busy     ={ manualRefreshing }
									data-loading  ={ manualRefreshing }
									expanded      ={ refreshPreview || manualRefreshing }
									aria-disabled ={ state.loading || manualRefreshing }
									onPointerEnter={ ( event ) => {
										if ( event.pointerType !== "touch" ) {
											setRefreshPreview( true );
										}
									} }
									onPointerLeave={ () => setRefreshPreview( false ) }
									onFocus       ={ ( event ) => {
										if ( event.currentTarget.matches( ":focus-visible" ) ) {
											setRefreshPreview( true );
										}
									} }
									onBlur        ={ () => setRefreshPreview( false ) }
									onClick       ={ refreshTable }
									icon          ={
										<svg aria-hidden="true" viewBox="0 0 24 24">
											<path d="M20 7v5h-5M20 12a8 8 0 1 0-2.34 5.66" />
										</svg>
									}
								/>
							</div>
						</div>
					</footer>
				</>
			) }

			{ state.error && (
				<div
					className      ={ styles.tableError }
					role           ="alert"
					data-live-error={ needsCredential || undefined }
				>
					{ needsCredential && shownRecords.length > 0 && state.refreshedAt ? (
						<>
							<span className={ styles.desktopWarning }>
								{ readError( state.error ) } { t( "outdated" ) }
							</span>
							<span className={ styles.mobileWarning }>
								{ state.error === "unavailable" ? t( "updateFailed" ) : readError( state.error ) }{ " " }
								{ t( "retainedRecords", { time: formatTimestamp( state.refreshedAt, zone ) } ) }
							</span>
						</>
					) : (
						<>
							{ readError( state.error ) } { shownRecords.length > 0 && t( "outdated" ) }
						</>
					) }
				</div>
			) }
			<ModalPresence>
				{ settings && editOpener && !isShowingLookups && (
					<Modal
						title    ={ t( "edit" ) }
						id       ={ settingsId }
						className={ `${ styles.tableSettingsDialog } ${ editorStyles.tableConfigModal }` }
						opener   ={ editOpener }
						onClose  ={ () => setEditOpener( null ) }
						footer   ={
							<Button variant="primary" type="button" onClick={ () => setEditOpener( null ) }>
								{ t( "done" ) }
							</Button>
						}
					>
						{ settings( state.options, settingsContent ) }
					</Modal>
				) }
			</ModalPresence>
			<ModalPresence>
				{ popoutId && (
					<RecordDetailsDialog
						dialogId   ={ `${ detailsId }-dialog` }
						title      ={ String( detailTitle ) }
						record     ={ detailRecord }
						fields     ={ dataset.fields }
						tableFields={ table.fields }
						loading    ={ Boolean( state.details[ popoutId ]?.loading ) }
						error      ={
							state.details[ popoutId ]?.error ? detailError( state.details[ popoutId ].error ) : ""
						}
						opener     ={ popoutOpener }
						onClose    ={ closePopout }
					/>
				) }
			</ModalPresence>
			{ review && review.ready && (
				<p className={ styles.visuallyHidden }>{ t( "annotations", { dataset: dataset.label } ) }</p>
			) }
		</section>
	);

	if ( !review ) {
		return renderContents( null, null, null );
	}

	return (
		<ReviewFields
			datasetId               ={ dataset.id }
			sourceFields            ={ configurableSourceFields }
			preFilterFields         ={ descriptors }
			review                  ={ review }
			table                   ={ table }
			filterTabs              ={ filterTabs }
			activeFilterId          ={ activeFilterExists ? activeFilterId : "all" }
			unavailableFilterCount  ={ validFilters.unavailable }
			coverage                ={ coverage }
			hasMore                 ={ Boolean( state.cursor && dataset.capabilities.pagination ) }
			mobilePinSourceIds      ={ mobileFields.map( ( { field } ) => field.id ) }
			addActionPreview        ={ addPreview }
			onAddActionPreviewChange={ setAddPreview }
			onFilterChange          ={ changeFilter }
			onManageLookups         ={ onManageLookups }
			isShowingLookups        ={ isShowingLookups }
			onUpdate                ={ onUpdate ?? ( () => {} ) }
		>
			{ ( slots ) => renderContents( slots.addFieldButton, slots.filterBar, slots.settingsContent ) }
		</ReviewFields>
	);
}
