"use client";

import { useZone } from "@/lib/dashboard/useTimeZone";
import { ModalPresence } from "@/components/ui/dialog/ModalPresence";
import { useTranslations } from "next-intl";
import { useId, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button/Button";
import ActionIcon from "@/components/ui/icons/ActionIcon";
import ChartExpanded from "@/components/charts/ChartExpanded";
import ChartGraphic from "@/components/charts/ChartGraphic";
import { ExpandIcon, ReloadIcon } from "@/components/charts/ChartIcons";
import { useChartLabels } from "@/components/charts/useChartLabels";
import { chartRead } from "@/lib/charts/chartCalculations";
import { checkChartConfig } from "@/lib/charts/chartConfig";
import type { ChartDataset, ChartRecordsSource } from "@/lib/charts/chartTypes";
import type { DashboardChartItem } from "@/lib/dashboard/contracts";
import { ChartCoverage } from "@/components/charts/ReadCoverage";
import chartStyles from "@/components/charts/charts.module.css";
import styles from "../dashboard.module.css";

type Props = {
	chart: DashboardChartItem;
	datasets: readonly ChartDataset[];
	source: ChartRecordsSource;
	handle: ReactNode;
	onEdit: ( chartId: string, opener: HTMLElement ) => void;
	onReload: ( datasetId: string ) => void;
	onConnect: ( datasetId: string, event: MouseEvent<HTMLButtonElement> ) => void;
};

// A chart panel wears the table card's header. Its body is the shared graphic,
// or one of the states a saved chart can be in: loading, waiting for a
// connection, failed to read, or pointing at a dataset or field that is gone.
export default function DashboardChart( {
	chart,
	datasets,
	source,
	handle,
	onEdit,
	onReload,
	onConnect,
}: Props ) {
	const { today }                 = useZone();
	const t                         = useTranslations( "dashboard.chart" );
	const charts                    = useTranslations( "charts" );
	const cards                     = useTranslations( "cards" );
	const common                    = useTranslations( "common.application" );
	const titleId                   = useId();
	const [ expanded, setExpanded ] = useState( false );
	const [ opener, setOpener ]     = useState<HTMLElement | null>( null );
	const dataset                   = datasets.find( ( item ) => item.id === chart.config.datasetId );
	const labels                    = useChartLabels( dataset ? [ dataset ] : [] );
	const checked                   = useMemo(
		() => ( dataset ? checkChartConfig( chart.config, dataset ) : null ),
		[ chart.config, dataset ]
	);
	const data                      = dataset && checked?.ok ? source( dataset.id ) : null;
	const ready                     = data?.status === "ready" ? data : null;
	const calculated                = useMemo( () => {
		if ( !ready || !dataset || !checked?.ok ) {
			return null;
		}
		return chartRead( ready.records, checked.config, dataset, today, ready.extent );
	}, [ ready, dataset, checked, today ] );

	const coverage =
		ready?.partial && calculated?.coverage ? (
			<ChartCoverage coverage={ calculated.coverage } savedAt={ ready.savedAt } />
		) : null;
	function body() {
		if ( !dataset ) {
			return (
				<p className={ styles.tableError } role="alert">
					{ t( "datasetMissing" ) }
				</p>
			);
		}
		if ( !checked?.ok ) {
			return (
				<p className={ styles.tableError } role="alert">
					{ t( "fieldMissing" ) }
				</p>
			);
		}
		if ( data?.status === "unavailable" && data.reason === "connection-required" ) {
			return (
				<div className={ styles.connectionEmpty }>
					<p>{ t( "connectHint" ) }</p>
					<Button type="button" onClick={ ( event ) => onConnect( dataset.id, event ) }>
						{ t( "connect" ) }
					</Button>
				</div>
			);
		}
		if ( data?.status === "unavailable" ) {
			return (
				<div className={ styles.tableError } role="alert">
					{ t( "readFailed" ) }
				</div>
			);
		}
		if ( !calculated || !ready ) {
			return <p className={ styles.loadingFilters }>{ t( "loading" ) }</p>;
		}
		return (
			<>
				<p className={ styles.chartMeta }>
					{ charts( "datasetSummary", { dataset: dataset.label, count: calculated.matching } ) }
					{ coverage && <> · { coverage }</> }
				</p>
				{ ready.stale && (
					<p className={ styles.tableError }>
						{ cards( "stale" ) }{ " " }
						<Button type="button" onClick={ () => onReload( dataset.id ) }>
							{ common( "retry" ) }
						</Button>
					</p>
				) }
				{ ready.savedAt && (
					<div className={ styles.connectionEmpty } data-saved-records>
						<p>{ t( "savedHint" ) }</p>
						<Button type="button" onClick={ ( event ) => onConnect( dataset.id, event ) }>
							{ t( "connect" ) }
						</Button>
					</div>
				) }
				<div className={ chartStyles.panelChart }>
					<ChartGraphic
						dataset={ dataset }
						config ={ checked.config }
						result ={ calculated.result }
						size   ="compact"
						inspectBars
						label  ={ labels.summaryOf( chart.title, checked.config, calculated.result ) }
					/>
				</div>
			</>
		);
	}

	return (
		<section
			className            ={ `${ styles.tableCard } ${ chart.span === "full" ? styles.fullSpan : "" }` }
			aria-labelledby      ={ titleId }
			data-chart-id        ={ chart.id }
			data-chart-dataset-id={ chart.config.datasetId }
		>
			<header className={ styles.tableHeader }>
				<p className={ styles.tableKicker }>{ t( "kicker" ) }</p>
				<div className={ styles.tableTitle }>
					{ handle }
					<h2 id={ titleId }>{ chart.title }</h2>
				</div>
				<div className={ styles.tableActions }>
					<Button
						iconOnly
						type      ="button"
						data-chart-reload
						aria-label={ t( "reload", { title: chart.title } ) }
						title     ={ t( "reload", { title: chart.title } ) }
						disabled  ={ !dataset || data?.status === "loading" }
						onClick   ={ () => dataset && onReload( dataset.id ) }
					>
						<ReloadIcon />
					</Button>
					<Button
						iconOnly
						type         ="button"
						data-chart-expand
						aria-label   ={ charts( "expand", { title: chart.title } ) }
						title        ={ charts( "expand", { title: chart.title } ) }
						aria-haspopup="dialog"
						disabled     ={ !calculated }
						onClick      ={ ( event ) => {
							setOpener( event.currentTarget );
							setExpanded( true );
						} }
					>
						<ExpandIcon />
					</Button>
					<Button
						iconOnly
						type         ="button"
						aria-label   ={ charts( "edit" ) }
						title        ={ charts( "edit" ) }
						aria-haspopup="dialog"
						onClick      ={ ( event ) => onEdit( chart.id, event.currentTarget ) }
					>
						<ActionIcon action="edit" />
					</Button>
				</div>
			</header>
			{ body() }
			<ModalPresence>
				{ expanded && dataset && calculated && checked?.ok && (
					<ChartExpanded
						coverage={ coverage }
						chart   ={ { title: chart.title, config: checked.config } }
						dataset ={ dataset }
						records ={ ready?.records ?? [] }
						result  ={ calculated.result }
						matching={ calculated.matching }
						opener  ={ opener }
						onClose ={ () => setExpanded( false ) }
					/>
				) }
			</ModalPresence>
		</section>
	);
}
