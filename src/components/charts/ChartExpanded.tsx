"use client";

import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "@/components/ui/dialog/Modal";
import ChartGraphic from "./ChartGraphic";
import ChartRecords, { type RecordSelection } from "./ChartRecords";
import type { ChartResult } from "@/lib/charts/chartCalculations";
import { useChartLabels } from "./useChartLabels";
import type { ChartConfig, ChartDataset, ChartRecord } from "@/lib/charts/chartTypes";
import styles from "./charts.module.css";

type Props = {
	// Only what the dialog shows: hosts pass their stored item.
	chart: { title: string; config: ChartConfig };
	dataset: ChartDataset;
	records: readonly ChartRecord[];
	result: ChartResult;
	matching: number;
	coverage?: React.ReactNode;
	opener: HTMLElement | null;
	onClose: () => void;
};

// Expansion and the selected bar are interface state only; nothing here is
// saved with the view.
export default function ChartExpanded( {
	chart,
	dataset,
	records,
	result,
	matching,
	coverage,
	opener,
	onClose,
}: Props ) {
	const t                               = useTranslations( "charts" );
	const labels                          = useChartLabels( [ dataset ] );
	const [ selectedKey, setSelectedKey ] = useState<string | null>( null );
	const headingRef                      = useRef<HTMLHeadingElement>( null );
	const graphicRef                      = useRef<HTMLDivElement>( null );
	const config                          = chart.config;
	const recordsById                     = useMemo( () => new Map( records.map( ( record ) => [ record.id, record ] ) ), [ records ] );

	const selection = ( (): RecordSelection | null => {
		if ( selectedKey === null || result.status !== "ok" ) {
			return null;
		}
		if ( result.mode === "summary" && config.mode === "summary" ) {
			const group = result.groups.find( ( item ) => item.key === selectedKey );
			if ( !group ) {
				return null;
			}
			return {
				key: group.key,
				label: group.label,
				count: group.count,
				recordIds: group.recordIds,
				usable:
					config.measure.calc === "count"
						? null
						: {
								count: group.usableCount,
								fieldLabel: labels.fieldLabel( config.datasetId, config.measure.fieldId ),
							},
			};
		}
		if ( result.mode !== "individual" || config.mode !== "individual" ) {
			return null;
		}
		const point = result.points.find( ( item ) => item.key === selectedKey );
		if ( !point ) {
			return null;
		}
		const show  = ( fieldId: string, value: string | number ) =>
			labels.formatField( config.datasetId, fieldId, value ) ?? String( value );
		return {
			key: point.key,
			label: t( "pointHeading", {
				x: show( config.xFieldId, point.x ),
				y: show( config.yFieldId, point.y ),
			} ),
			count: point.count,
			recordIds: point.recordIds,
			usable: null,
		};
	} )();

	// Selecting moves focus to the records so keyboard users land on them.
	useEffect( () => {
		if ( selectedKey !== null ) {
			headingRef.current?.focus();
		}
	}, [ selectedKey ] );

	const closeRecords = () => {
		const key = selectedKey;
		setSelectedKey( null );
		if ( key !== null ) {
			graphicRef.current?.querySelector<SVGElement>( `[data-chart-key="${ CSS.escape( key ) }"]` )?.focus();
		}
	};

	return (
		<Modal title={ chart.title } opener={ opener } onClose={ onClose } className={ styles.expandedModal }>
			<p className={ styles.meta }>
				{ t( "datasetSummary", { dataset: dataset.label, count: matching } ) }
				{ coverage && <> · { coverage }</> }
			</p>
			<div ref={ graphicRef }>
				<ChartGraphic
					dataset    ={ dataset }
					config     ={ config }
					result     ={ result }
					size       ="tall"
					label      ={ t( config.mode === "summary" ? "chartGroup" : "pointsGroup", {
						title: chart.title,
					} ) }
					selectedKey={ selectedKey }
					onSelect   ={ ( key ) => setSelectedKey( ( current ) => ( current === key ? null : key ) ) }
				/>
			</div>
			{ selection ? (
				<ChartRecords
					dataset    ={ dataset }
					selection  ={ selection }
					recordsById={ recordsById }
					headingRef ={ headingRef }
					onClose    ={ closeRecords }
				/>
			) : (
				result.status === "ok" && (
					<p className={ styles.hint }>
						{ t( config.mode === "summary" ? "selectHint" : "selectPointHint" ) }
					</p>
				)
			) }
		</Modal>
	);
}
