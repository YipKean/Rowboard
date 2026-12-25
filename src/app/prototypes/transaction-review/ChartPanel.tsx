"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button/Button";
import ActionIcon from "@/components/ui/icons/ActionIcon";
import { ExpandIcon } from "@/components/charts/ChartIcons";
import ChartExpanded from "@/components/charts/ChartExpanded";
import ChartGraphic from "@/components/charts/ChartGraphic";
import { useChartLabels } from "@/components/charts/useChartLabels";
import chartStyles from "@/components/charts/charts.module.css";
import { calculateChart, filterChartRecords } from "@/lib/charts/chartCalculations";
import type { ChartDataset } from "@/lib/charts/chartTypes";
import { datasetRecords } from "./chartDatasets";
import type { PrototypeState } from "./model";
import type { ChartItem } from "./tableLayouts";
import styles from "./prototype.module.css";

type Props = {
	state: PrototypeState;
	chart: ChartItem;
	dataset: ChartDataset;
	sortHandle: ReactNode;
	onEdit: ( chartId: string, opener: HTMLElement ) => void;
};

export default function ChartPanel( { state, chart, dataset, sortHandle, onEdit }: Props ) {
	const t                         = useTranslations( "charts" );
	const labels                    = useChartLabels( [ dataset ] );
	const [ expanded, setExpanded ] = useState( false );
	const [ opener, setOpener ]     = useState<HTMLElement | null>( null );
	const config                    = chart.config;
	// Only the dataset and this chart's own settings feed the calculation, so
	// table filter tabs, table settings and other charts cannot change it.
	const records                   = useMemo( () => datasetRecords( state, config.datasetId ), [ state, config.datasetId ] );
	const result                    = useMemo( () => calculateChart( records, config, dataset ), [ records, config, dataset ] );
	const matching                  = useMemo(
		() => filterChartRecords( records, config.filters ).length,
		[ records, config.filters ]
	);

	return (
		<section className={ styles.reviewSection } aria-label={ chart.title } data-chart-id={ chart.id }>
			<div className={ styles.sectionHeading }>
				<p className={ styles.eyebrow }>{ t( "eyebrow" ) }</p>
				<div className={ styles.tableTitle }>
					{ sortHandle }
					<h2>{ chart.title }</h2>
				</div>
				<div className={ chartStyles.actions }>
					<Button
						iconOnly
						type      ="button"
						data-chart-expand
						aria-label={ t( "expand", { title: chart.title } ) }
						title     ={ t( "expand", { title: chart.title } ) }
						onClick   ={ ( event ) => {
							setOpener( event.currentTarget );
							setExpanded( true );
						} }
					>
						<ExpandIcon />
					</Button>
					<Button
						iconOnly
						type      ="button"
						aria-label={ t( "edit" ) }
						title     ={ t( "edit" ) }
						onClick   ={ ( event ) => onEdit( chart.id, event.currentTarget ) }
					>
						<ActionIcon action="edit" />
					</Button>
				</div>
			</div>
			<p className={ chartStyles.subline }>
				{ t( "datasetSummary", { dataset: dataset.label, count: matching } ) }
			</p>
			<div className={ chartStyles.panelChart }>
				<ChartGraphic
					dataset={ dataset }
					config ={ config }
					result ={ result }
					size   ="compact"
					label  ={ labels.summaryOf( chart.title, config, result ) }
				/>
			</div>
			{ expanded && (
				<ChartExpanded
					chart   ={ chart }
					dataset ={ dataset }
					records ={ records }
					result  ={ result }
					matching={ matching }
					opener  ={ opener }
					onClose ={ () => setExpanded( false ) }
				/>
			) }
		</section>
	);
}
