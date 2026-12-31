"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/dialog/Modal";
import { useUnsavedEditor } from "@/components/ui/unsaved/unsavedEditors";
import SingleChoiceDropdown from "@/components/dropdown/SingleChoiceDropdown";
import editorStyles from "@/components/review/reviewEditor.module.css";
import ChartAxisFields from "./ChartAxisFields";
import ChartFilterEditor from "./ChartFilterEditor";
import type { FilterEditorContext } from "@/components/review/FilterConditionEditor";
import ChartGraphic from "./ChartGraphic";
import {
	changeDataset,
	changeMode,
	draftFromChart,
	draftToCandidate,
	emptyDraft,
	type ChartDraft,
} from "@/lib/charts/chartDraft";
import { useZone } from "@/lib/dashboard/useTimeZone";
import { ChartCoverage } from "./ReadCoverage";
import { chartRead } from "@/lib/charts/chartCalculations";
import { checkChartConfig } from "@/lib/charts/chartConfig";
import type { ChartDataset, ChartRecordsSource, ChartSettings } from "@/lib/charts/chartTypes";
import { MAX_CHART_TITLE_LENGTH } from "@/lib/charts/chartTypes";
import { useChartLabels } from "./useChartLabels";
import styles from "./charts.module.css";

type Props = {
	mode: "create" | "edit";
	datasets: readonly ChartDataset[];
	// Answers per dataset, so a host that loads records later can say so.
	recordsSource: ChartRecordsSource;
	initial?: ChartSettings;
	canRemove: boolean;
	opener: HTMLElement | null;
	onSave: ( settings: ChartSettings ) => void;
	onRemove?: () => void;
	onClose: () => void;
	// Lets a host that loads records on demand read the dataset being drafted.
	onDatasetChange?: ( datasetId: string ) => void;
	filterContext?: FilterEditorContext;
};

// Every control edits a draft. Cancel, the close button and Escape drop it,
// so the saved chart stays exactly as it was; only the footer's primary
// action writes anything.
export default function ChartEditor( {
	mode,
	datasets,
	recordsSource,
	initial,
	canRemove,
	opener,
	onSave,
	onRemove,
	onClose,
	onDatasetChange,
	filterContext,
}: Props ) {
	const t                   = useTranslations( "charts" );
	const { today }           = useZone();
	const labels              = useChartLabels( datasets );
	const id                  = useId();
	const [ opened ]          = useState<ChartDraft>( () =>
		initial ? draftFromChart( initial, labels.generatedTitle ) : emptyDraft()
	);
	const [ draft, setDraft ] = useState( opened );
	useUnsavedEditor( JSON.stringify( draft ) !== JSON.stringify( opened ) );
	const findDataset         = useCallback(
		( datasetId: string ) => datasets.find( ( dataset ) => dataset.id === datasetId ),
		[ datasets ]
	);
	const dataset             = findDataset( draft.datasetId );
	useEffect( () => {
		if ( draft.datasetId ) {
			onDatasetChange?.( draft.datasetId );
		}
	}, [ draft.datasetId, onDatasetChange ] );
	const checked             = useMemo(
		() => checkChartConfig( draftToCandidate( draft, dataset ), findDataset ),
		[ draft, dataset, findDataset ]
	);
	const config              = checked.ok ? checked.config : null;
	const preview             = useMemo( () => {
		const configDataset = config && findDataset( config.datasetId );
		if ( !config || !configDataset ) {
			return null;
		}
		const data          = recordsSource( config.datasetId );
		if ( data.status !== "ready" ) {
			return { status: data.status } as const;
		}
		return {
			status: "ready",
			dataset: configDataset,
			partial: data.partial === true,
			saved: data.savedAt,
			...chartRead( data.records, config, configDataset, today, data.extent ),
		} as const;
	}, [ recordsSource, config, findDataset, today ] );

	const title = draft.title.trim() || ( config ? labels.generatedTitle( config ) : "" );
	const save  = () => {
		if ( config ) {
			onSave( { title, span: draft.span, config } );
		}
	};

	return (
		<Modal
			title    ={ t( mode === "create" ? "addTitle" : "editTitle" ) }
			opener   ={ opener }
			onClose  ={ onClose }
			className={ `${ editorStyles.tableConfigModal } ${ styles.editorModal }` }
			footer   ={
				<>
					{ checked.ok ? null : (
						<p id={ `${ id }-reason` } className={ styles.reason } role="status">
							{ t( `errors.${ checked.error }` ) }
						</p>
					) }
					<Button type="button" onClick={ onClose }>
						{ t( "cancel" ) }
					</Button>
					<Button
						variant         ="primary"
						type            ="button"
						disabled        ={ !config }
						aria-describedby={ checked.ok ? undefined : `${ id }-reason` }
						onClick         ={ save }
					>
						{ t( mode === "create" ? "addToView" : "save" ) }
					</Button>
				</>
			}
		>
			<div className={ styles.editorLayout }>
				<div className={ styles.settings }>
					<label className={ `${ editorStyles.preFilterLabel } ${ styles.plainInput }` }>
						{ t( "titleLabel" ) }
						<input
							value      ={ draft.title }
							maxLength  ={ MAX_CHART_TITLE_LENGTH }
							placeholder={ title || t( "titlePlaceholder" ) }
							onChange   ={ ( event ) => setDraft( { ...draft, title: event.target.value } ) }
						/>
					</label>
					<small className={ styles.fieldHint }>{ t( "titleHint" ) }</small>
					<SingleChoiceDropdown
						label            ={ t( "datasetLabel" ) }
						value            ={ draft.datasetId }
						placeholder      ={ t( "datasetPlaceholder" ) }
						options          ={ datasets.map( ( item ) => ( { value: item.id, label: item.label } ) ) }
						focusOnDialogOpen={ mode === "create" }
						onChange         ={ ( next ) => {
							if ( findDataset( next ) ) {
								setDraft( ( current ) => changeDataset( current, next ) );
							}
						} }
					/>
					<SingleChoiceDropdown
						label   ={ t( "displayLabel" ) }
						value   ={ draft.mode }
						options ={ [
							{ value: "summary", label: t( "displaySummary" ) },
							{ value: "individual", label: t( "displayIndividual" ) },
						] }
						onChange={ ( next ) =>
							setDraft( ( current ) =>
								changeMode( current, next === "individual" ? "individual" : "summary" )
							)
						}
					/>{ " " }
					<ChartAxisFields dataset={ dataset } draft={ draft } setDraft={ setDraft } />
					{ dataset && (
						<ChartFilterEditor
							context   ={ filterContext }
							fields    ={ dataset.filterFields }
							conditions={ draft.filters }
							onChange  ={ ( filters ) => setDraft( ( current ) => ( { ...current, filters } ) ) }
						/>
					) }
					<SingleChoiceDropdown
						label   ={ t( "widthLabel" ) }
						value   ={ draft.span }
						options ={ [
							{ value: "half", label: t( "widthHalf" ) },
							{ value: "full", label: t( "widthFull" ) },
						] }
						onChange={ ( next ) =>
							setDraft( ( current ) => ( { ...current, span: next === "full" ? "full" : "half" } ) )
						}
					/>
					{ mode === "edit" && canRemove && onRemove && (
						<Button variant="destructive" type="button" onClick={ onRemove }>
							{ t( "removeChart" ) }
						</Button>
					) }
				</div>
				<section className={ styles.preview } aria-label={ t( "previewTitle" ) }>
					<h3>{ t( "previewTitle" ) }</h3>
					{ config && preview?.status === "ready" ? (
						<>
							<p className={ styles.meta }>
								{ t( "datasetSummary", {
									dataset: preview.dataset.label,
									count: preview.matching,
								} ) }
							</p>
							{ preview.partial && preview.coverage && (
								<p className={ styles.note }>
									<ChartCoverage savedAt={ preview.saved } coverage={ preview.coverage } />
								</p>
							) }
							<ChartGraphic
								dataset={ preview.dataset }
								config ={ config }
								result ={ preview.result }
								size   ="compact"
								label  ={ labels.summaryOf( title, config, preview.result ) }
							/>
						</>
					) : (
						<p className={ styles.message }>
							{ t(
								preview?.status === "loading"
									? "previewLoading"
									: preview?.status === "unavailable"
										? "previewUnavailable"
										: "previewPending"
							) }
						</p>
					) }
				</section>
			</div>
		</Modal>
	);
}
