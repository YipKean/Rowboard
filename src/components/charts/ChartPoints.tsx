"use client";

import type { KeyboardEvent } from "react";
import type { IndividualPoint } from "@/lib/charts/chartCalculations";
import { niceScale, textWidth, wrapLabel } from "@/lib/charts/chartGeometry";
import type { ChartField } from "@/lib/charts/chartTypes";
import styles from "./charts.module.css";

const MS_PER_DAY  = 86_400_000;
const CHAR_WIDTH  = 6.6;
const LINE_HEIGHT = 15;

export type PointsProps = {
	label: string;
	points: IndividualPoint[];
	xField: ChartField;
	yField: ChartField;
	xTitle: string;
	yTitle: string;
	width: number;
	plotHeight: number;
	formatValue: ( field: ChartField, value: string | number ) => string;
	pointLabel: ( point: IndividualPoint ) => string;
	selectedKey: string | null;
	onSelect?: ( key: string ) => void;
};

type Tick = { label: string; at: number };
// `at` runs 0..1 along the axis, so the same axis serves either direction.
type Axis = { ticks: Tick[]; at: ( value: string | number ) => number };

function dayOf( value: string | number ) {
	return Date.parse( `${ value }T00:00:00Z` ) / MS_PER_DAY;
}

// Text axes are categorical; number and date axes are continuous.
function buildAxis( field: ChartField, values: ( string | number )[], format: PointsProps["formatValue"] ): Axis {
	if ( field.type === "text" ) {
		const distinct = [ ...new Set( values.map( String ) ) ].sort( ( a, b ) => a.localeCompare( b ) );
		const at       = ( value: string | number ) => ( distinct.indexOf( String( value ) ) + 0.5 ) / distinct.length;
		return { ticks: distinct.map( ( label ) => ( { label, at: at( label ) } ) ), at };
	}
	const numeric  = values.map( ( value ) => ( field.type === "date" ? dayOf( value ) : Number( value ) ) );
	const scale    = niceScale( Math.min( ...numeric ), Math.max( ...numeric ), false );
	const position = ( value: number ) => ( value - scale.min ) / ( scale.max - scale.min );
	return {
		ticks: scale.ticks.map( ( tick ) => ( {
			label:
				field.type === "date"
					? new Date( tick * MS_PER_DAY ).toISOString().slice( 0, 10 )
					: format( field, tick ),
			at: position( tick ),
		} ) ),
		at: ( value ) => position( field.type === "date" ? dayOf( value ) : Number( value ) ),
	};
}

export default function ChartPoints( props: PointsProps ) {
	const { points, selectedKey, onSelect } = props;
	const xAxis                             = buildAxis(
		props.xField,
		points.map( ( point ) => point.x ),
		props.formatValue
	);
	const yAxis                             = buildAxis(
		props.yField,
		points.map( ( point ) => point.y ),
		props.formatValue
	);
	const yLabelWidth                       = Math.min( 120, Math.max( ...yAxis.ticks.map( ( tick ) => textWidth( tick.label ) ) ) );
	const left                              = 24 + yLabelWidth + 12;
	// The last tick label is centred on the plot's edge and needs room.
	const right                             = Math.max( 20, Math.ceil( textWidth( xAxis.ticks[ xAxis.ticks.length - 1 ].label ) / 2 ) + 6 );
	const top                               = 16;
	const categoricalX                      = props.xField.type === "text";
	const slot                              = categoricalX ? Math.max( 56, ( props.width - left - right ) / xAxis.ticks.length ) : 0;
	const plotWidth                         = categoricalX ? slot * xAxis.ticks.length : Math.max( 200, props.width - left - right );
	const xLines                            = xAxis.ticks.map( ( tick ) =>
		categoricalX ? wrapLabel( tick.label, ( slot - 8 ) / CHAR_WIDTH ) : [ tick.label ]
	);
	const xLabelHeight                      = Math.max( ...xLines.map( ( lines ) => lines.length ) ) * LINE_HEIGHT + 10;
	const height                            = top + props.plotHeight + xLabelHeight + 30;
	const x                                 = ( value: string | number ) => left + xAxis.at( value ) * plotWidth;
	const y                                 = ( value: string | number ) => top + ( 1 - yAxis.at( value ) ) * props.plotHeight;
	const onKeyDown                         = ( key: string ) => ( event: KeyboardEvent<SVGGElement> ) => {
		if ( event.key === "Enter" || event.key === " " ) {
			event.preventDefault();
			onSelect?.( key );
		}
	};
	return (
		<div className={ styles.chartScroll } data-chart-scroll>
			<svg
				className ={ styles.svg }
				width     ={ left + plotWidth + right }
				height    ={ height }
				role      ={ onSelect ? "group" : "img" }
				aria-label={ props.label }
			>
				{ yAxis.ticks.map( ( tick ) => {
					const at    = top + ( 1 - tick.at ) * props.plotHeight;
					const lines = wrapLabel( tick.label, yLabelWidth / CHAR_WIDTH );
					return (
						<g key={ tick.label } aria-hidden="true">
							<line className={ styles.grid } x1={ left } x2={ left + plotWidth } y1={ at } y2={ at } />
							{ lines.map( ( line, index ) => (
								<text
									key       ={ index }
									className ={ styles.axisText }
									x         ={ left - 8 }
									y         ={ at + 4 + ( index - ( lines.length - 1 ) / 2 ) * LINE_HEIGHT }
									textAnchor="end"
								>
									{ line }
								</text>
							) ) }
						</g>
					);
				} ) }
				<line
					className={ styles.baseline }
					x1       ={ left }
					x2       ={ left + plotWidth }
					y1       ={ top + props.plotHeight }
					y2       ={ top + props.plotHeight }
				/>
				{ xAxis.ticks.map( ( tick, tickIndex ) => (
					<g key={ tick.label } aria-hidden="true">
						{ !categoricalX && (
							<line
								className={ styles.grid }
								x1       ={ left + tick.at * plotWidth }
								x2       ={ left + tick.at * plotWidth }
								y1       ={ top }
								y2       ={ top + props.plotHeight }
							/>
						) }
						{ xLines[ tickIndex ].map( ( line, index ) => (
							<text
								key       ={ index }
								className ={ styles.axisText }
								x         ={ left + tick.at * plotWidth }
								y         ={ top + props.plotHeight + 18 + index * LINE_HEIGHT }
								textAnchor="middle"
							>
								{ line }
							</text>
						) ) }
					</g>
				) ) }
				<text
					className ={ styles.axisTitle }
					transform ={ `rotate(-90 12 ${ top + props.plotHeight / 2 })` }
					x         ="12"
					y         ={ top + props.plotHeight / 2 }
					textAnchor="middle"
				>
					{ props.yTitle }
				</text>
				<text
					className ={ styles.axisTitle }
					x         ={ left + plotWidth / 2 }
					y         ={ height - 8 }
					textAnchor="middle"
				>
					{ props.xTitle }
				</text>
				{ points.map( ( point ) => {
					const selected = selectedKey === point.key;
					const label    = props.pointLabel( point );
					const radius   = point.count > 1 ? 10 : 5;
					return (
						<g
							key             ={ point.key }
							className       ={ styles.slot }
							data-chart-key  ={ point.key }
							data-chart-count={ point.count }
							data-selected   ={ selected || undefined }
							role            ={ onSelect ? "button" : undefined }
							tabIndex        ={ onSelect ? 0 : undefined }
							aria-pressed    ={ onSelect ? selected : undefined }
							aria-label      ={ onSelect ? label : undefined }
							onClick         ={ onSelect ? () => onSelect( point.key ) : undefined }
							onKeyDown       ={ onSelect ? onKeyDown( point.key ) : undefined }
						>
							<title>{ label }</title>
							<circle className={ styles.slotHit } cx={ x( point.x ) } cy={ y( point.y ) } r="16" />
							<circle
								className={ selected ? styles.pointSelected : styles.point }
								cx       ={ x( point.x ) }
								cy       ={ y( point.y ) }
								r        ={ radius }
							/>
							{ point.count > 1 && (
								<text
									className  ={ styles.pointCount }
									x          ={ x( point.x ) }
									y          ={ y( point.y ) + 4 }
									textAnchor ="middle"
									aria-hidden="true"
								>
									{ point.count }
								</text>
							) }
							<circle
								className={ styles.pointFocus }
								cx       ={ x( point.x ) }
								cy       ={ y( point.y ) }
								r        ={ radius + 6 }
							/>
						</g>
					);
				} ) }
			</svg>
		</div>
	);
}
