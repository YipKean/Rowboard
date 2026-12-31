"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import ChartBars from "./ChartBars";
import ChartPoints from "./ChartPoints";
import { compactTickLabels } from "@/lib/charts/chartTicks";
import type { ChartResult } from "@/lib/charts/chartCalculations";
import { useChartLabels } from "./useChartLabels";
import type { ChartConfig, ChartDataset } from "@/lib/charts/chartTypes";
import styles from "./charts.module.css";

const FALLBACK_WIDTH = 560;

// The chart draws at real pixel size so its text stays 12px; this reads the
// width it has to work with.
function useContainerWidth( ref: RefObject<HTMLElement | null> ) {
	const [ width, setWidth ] = useState( 0 );
	useEffect( () => {
		const node     = ref.current;
		if ( !node ) {
			return;
		}
		const observer = new ResizeObserver( ( [ entry ] ) => setWidth( Math.floor( entry.contentRect.width ) ) );
		observer.observe( node );
		return () => observer.disconnect();
	}, [ ref ] );
	return width;
}

type Props = {
	dataset: ChartDataset;
	config: ChartConfig;
	result: ChartResult;
	// The accessible name: a summary for a static chart, an instruction for an
	// interactive one.
	label: string;
	size: "compact" | "tall";
	inspectBars?: boolean;
	selectedKey?: string | null;
	// Giving a handler makes every bar or point a keyboard-reachable button.
	onSelect?: ( key: string ) => void;
};

export default function ChartGraphic( {
	dataset,
	config,
	result,
	label,
	size,
	inspectBars = false,
	selectedKey = null,
	onSelect,
}: Props ) {
	const t                                 = useTranslations( "charts" );
	const labels                            = useChartLabels( [ dataset ] );
	const ref                               = useRef<HTMLDivElement>( null );
	const width                             = useContainerWidth( ref ) || FALLBACK_WIDTH;
	const plotHeight                        = size === "tall" ? 340 : 220;
	const fields                            = dataset.fields;
	let body: ReactNode                     = null;
	let note: ReactNode                     = null;
	let barReadout: ReactNode               = null;
	const [ inspectedKey, setInspectedKey ] = useState<string | null>( null );

	useEffect( () => {
		if ( inspectedKey === null ) {
			return;
		}
		function dismissOutsideSlot( event: PointerEvent ) {
			const slot = event.target instanceof Element ? event.target.closest( "[data-chart-key]" ) : null;
			if ( !ref.current?.contains( slot ) ) {
				setInspectedKey( null );
			}
		}
		document.addEventListener( "pointerdown", dismissOutsideSlot );
		return () => document.removeEventListener( "pointerdown", dismissOutsideSlot );
	}, [ inspectedKey ] );

	function inspectBar( key: string ) {
		setInspectedKey( ( current ) => ( current === key ? null : key ) );
	}

	function dismissOnEscape( event: KeyboardEvent<HTMLDivElement> ) {
		if ( event.key === "Escape" && inspectedKey !== null ) {
			event.stopPropagation();
			setInspectedKey( null );
		}
	}

	if ( result.status === "too-many-groups" ) {
		body = (
			<p className={ styles.message } role="status">
				{ t( "tooMany", { count: result.count, limit: result.limit } ) }
			</p>
		);
	} else if ( result.mode === "summary" && config.mode === "summary" ) {
		const measureTitle  = labels.measureTitle( config );
		const formatMeasure = labels.measureFormatter( config, result.groups );
		const activeKey     = onSelect ? selectedKey : inspectedKey;
		const activateBar   = onSelect ?? ( inspectBars ? inspectBar : undefined );
		const inspected     = result.groups.find( ( group ) => group.key === activeKey );
		if ( activateBar && result.groups.length ) {
			barReadout = (
				<div className={ styles.barReadout } data-chart-bar-readout role="status">
					{ inspected && (
						<>
							<span>{ inspected.label }</span>
							<strong>{ formatMeasure( inspected.value ) }</strong>
						</>
					) }
				</div>
			);
		}
		const groupType     = fields.find( ( field ) => field.id === config.group.fieldId )?.type ?? "text";
		body                =
			result.groups.length === 0 ? (
				<p className={ styles.message }>{ t( "empty" ) }</p>
			) : (
				<ChartBars
					label       ={ label }
					groups      ={ result.groups }
					tickLabels  ={ compactTickLabels( result.groups, {
						type: groupType,
						interval: config.group.interval,
					} ) }
					horizontal  ={ config.groupAxis === "y" }
					width       ={ width }
					plotHeight  ={ plotHeight }
					measureTitle={ measureTitle }
					groupTitle  ={ labels.groupTitle( config ) }
					noValue     ={ t( "noValue" ) }
					formatValue ={ formatMeasure }
					formatTick  ={ labels.formatNumber }
					slotLabel   ={ ( group ) =>
						t( "barLabel", {
							group: group.label,
							measure: measureTitle,
							value: formatMeasure( group.value ),
							count: group.count,
						} )
					}
					selectedKey ={ activeKey }
					onSelect    ={ activateBar }
				/>
			);
	} else if ( result.mode === "individual" && config.mode === "individual" ) {
		const xField = fields.find( ( field ) => field.id === config.xFieldId );
		const yField = fields.find( ( field ) => field.id === config.yFieldId );
		const show   = ( field: ( typeof fields )[number], value: string | number ) =>
			labels.formatField( config.datasetId, field.id, value ) ?? String( value );
		body         =
			result.points.length === 0 || !xField || !yField ? (
				<p className={ styles.message }>{ t( "empty" ) }</p>
			) : (
				<ChartPoints
					label      ={ label }
					points     ={ result.points }
					xField     ={ xField }
					yField     ={ yField }
					xTitle     ={ xField.label }
					yTitle     ={ yField.label }
					width      ={ width }
					plotHeight ={ plotHeight }
					formatValue={ show }
					pointLabel ={ ( point ) =>
						t( "pointLabel", {
							x: show( xField, point.x ),
							y: show( yField, point.y ),
							count: point.count,
						} )
					}
					selectedKey={ selectedKey }
					onSelect   ={ onSelect }
				/>
			);
		if ( result.omittedCount > 0 ) {
			note = <p className={ styles.note }>{ t( "omitted", { count: result.omittedCount } ) }</p>;
		}
	}

	return (
		<div className={ styles.graphic } data-chart-graphic>
			<div
				ref      ={ ref }
				className={ styles.chartFrame }
				onKeyDown={ inspectBars ? dismissOnEscape : undefined }
			>
				{ body }
				{ barReadout }
			</div>
			{ note }
		</div>
	);
}
