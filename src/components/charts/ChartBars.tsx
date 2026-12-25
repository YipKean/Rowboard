"use client";

import { barPath, textWidth, wrapLabel } from "@/lib/charts/chartGeometry";
import {
	BAR_MAX,
	CHAR_WIDTH,
	LINE_HEIGHT,
	MIN_SLOT,
	Gap,
	Slot,
	scaleFor,
	widestTick,
	type BarsProps,
} from "./ChartSlot";
import styles from "./charts.module.css";

// The value axis is its own SVG beside the plot, so it stays put when the
// plot has to scroll sideways. A slot never gets narrower than MIN_SLOT; it
// grows to fill the width the container offers, so the chart scrolls only
// when the groups cannot fit even at that minimum.
function VerticalBars( props: BarsProps ) {
	const { groups, plotHeight, selectedKey, onSelect } = props;
	const scale                                         = scaleFor( groups, 5 );
	const left                                          = 24 + widestTick( props, 5 ) + 12;
	const right                                         = 16;
	const top                                           = 26;
	const slot                                          = Math.max( MIN_SLOT, ( props.width - left - right ) / groups.length );
	const labels                                        = props.tickLabels.map( ( text ) => wrapLabel( text, ( slot - 8 ) / CHAR_WIDTH, "truncate" ) );
	const lineCount                                     = Math.max( ...labels.map( ( lines ) => lines.length ) );
	const bottom                                        = lineCount * LINE_HEIGHT + 12 + 30;
	const plotWidth                                     = slot * groups.length;
	const height                                        = top + plotHeight + bottom;
	const y                                             = ( value: number ) => top + ( plotHeight * ( scale.max - value ) ) / ( scale.max - scale.min );
	const baseline                                      = y( 0 );
	const barWidth                                      = Math.min( BAR_MAX, slot * 0.5 );
	return (
		<div className={ styles.splitChart }>
			<svg className={ styles.axisSvg } data-chart-axis width={ left } height={ height } aria-hidden="true">
				{ scale.ticks.map( ( tick ) => (
					<text
						key       ={ tick }
						className ={ styles.axisText }
						x         ={ left - 8 }
						y         ={ y( tick ) + 4 }
						textAnchor="end"
					>
						{ props.formatTick( tick ) }
					</text>
				) ) }
				<text
					className ={ styles.axisTitle }
					transform ={ `rotate(-90 12 ${ top + plotHeight / 2 })` }
					x         ="12"
					y         ={ top + plotHeight / 2 }
					textAnchor="middle"
				>
					{ props.measureTitle }
				</text>
			</svg>
			<div className={ styles.chartScroll } data-chart-scroll>
				<svg
					className ={ styles.svg }
					width     ={ plotWidth + right }
					height    ={ height }
					role      ={ onSelect ? "group" : "img" }
					aria-label={ props.label }
				>
					{ scale.ticks.map( ( tick ) => (
						<line
							key        ={ tick }
							className  ={ styles.grid }
							x1         ={ 0 }
							x2         ={ plotWidth }
							y1         ={ y( tick ) }
							y2         ={ y( tick ) }
							aria-hidden="true"
						/>
					) ) }
					<line
						className  ={ styles.baseline }
						x1         ={ 0 }
						x2         ={ plotWidth }
						y1         ={ baseline }
						y2         ={ baseline }
						aria-hidden="true"
					/>
					<text
						className  ={ styles.axisTitle }
						x          ={ plotWidth / 2 }
						y          ={ height - 8 }
						textAnchor ="middle"
						aria-hidden="true"
					>
						{ props.groupTitle }
					</text>
					{ groups.map( ( group, index ) => {
						const x         = slot * index;
						const center    = x + slot / 2;
						const value     = group.value;
						const selected  = selectedKey === group.key;
						const barHeight = value === null ? 0 : Math.abs( y( value ) - baseline );
						const label     = value === null ? null : props.formatValue( value );
						return (
							<Slot
								key        ={ group.key }
								group      ={ group }
								label      ={ props.slotLabel( group ) }
								box        ={ { x, y: top - 22, width: slot, height: plotHeight + 22 + bottom - 30 } }
								selectedKey={ selectedKey }
								onSelect   ={ onSelect }
							>
								{ value === null ? (
									<Gap x={ center } y={ baseline } text={ props.noValue } anchor="middle" />
								) : (
									<>
										{ barHeight > 0 && (
											<path
												className={ selected ? styles.barSelected : styles.bar }
												d        ={ barPath(
													center - barWidth / 2,
													value >= 0 ? y( value ) : baseline,
													barWidth,
													barHeight,
													value >= 0 ? "top" : "bottom"
												) }
											/>
										) }
										{ label !== null && textWidth( label ) <= slot - 4 && (
											<text
												className  ={ selected ? styles.valueSelected : styles.valueText }
												x          ={ center }
												y          ={ ( value > 0 ? y( value ) : baseline ) - 6 }
												textAnchor ="middle"
												aria-hidden="true"
											>
												{ label }
											</text>
										) }
									</>
								) }
								{ labels[ index ].map( ( line, lineIndex ) => (
									<text
										key        ={ lineIndex }
										className  ={ styles.axisText }
										x          ={ center }
										y          ={ top + plotHeight + 18 + lineIndex * LINE_HEIGHT }
										textAnchor ="middle"
										aria-hidden="true"
									>
										{ line }
									</text>
								) ) }
							</Slot>
						);
					} ) }
				</svg>
			</div>
		</div>
	);
}

function HorizontalBars( props: BarsProps ) {
	const { groups, selectedKey, onSelect } = props;
	const widest                            = Math.max( ...props.tickLabels.map( ( text ) => textWidth( text ) ) );
	const labelColumn                       = Math.min( Math.max( widest, 80 ), Math.max( 96, props.width * 0.42 ) );
	const labels                            = props.tickLabels.map( ( text ) => wrapLabel( text, labelColumn / CHAR_WIDTH ) );
	const lineCount                         = Math.max( ...labels.map( ( lines ) => lines.length ) );
	const rowHeight                         = Math.max( 40, lineCount * LINE_HEIGHT + 12 );
	const left                              = 24 + labelColumn + 12;
	const tail                              =
		Math.max(
			textWidth( props.noValue ) + 16,
			...groups.flatMap( ( group ) =>
				group.value === null ? [] : [ textWidth( props.formatValue( group.value ) ) ]
			)
		) + 14;
	const plotWidth                         = Math.max( 80, props.width - left - tail );
	const tickCount                         = Math.max( 2, Math.min( 6, Math.floor( plotWidth / ( widestTick( props, 5 ) + 18 ) ) ) );
	const scale                             = scaleFor( groups, tickCount );
	const top                               = 8;
	const plotHeight                        = rowHeight * groups.length;
	const height                            = top + plotHeight + 56;
	const x                                 = ( value: number ) => left + ( plotWidth * ( value - scale.min ) ) / ( scale.max - scale.min );
	const baseline                          = x( 0 );
	const barHeight                         = Math.min( BAR_MAX, rowHeight * 0.5 );
	return (
		<div className={ styles.chartScroll } data-chart-scroll>
			<svg
				className ={ styles.svg }
				width     ={ left + plotWidth + tail }
				height    ={ height }
				role      ={ onSelect ? "group" : "img" }
				aria-label={ props.label }
			>
				{ scale.ticks.map( ( tick ) => (
					<g key={ tick } aria-hidden="true">
						<line
							className={ styles.grid }
							x1       ={ x( tick ) }
							x2       ={ x( tick ) }
							y1       ={ top }
							y2       ={ top + plotHeight }
						/>
						<text
							className ={ styles.axisText }
							x         ={ x( tick ) }
							y         ={ top + plotHeight + 18 }
							textAnchor="middle"
						>
							{ props.formatTick( tick ) }
						</text>
					</g>
				) ) }
				<line
					className={ styles.baseline }
					x1       ={ baseline }
					x2       ={ baseline }
					y1       ={ top }
					y2       ={ top + plotHeight }
				/>
				<text
					className ={ styles.axisTitle }
					x         ={ left + plotWidth / 2 }
					y         ={ height - 8 }
					textAnchor="middle"
				>
					{ props.measureTitle }
				</text>
				<text
					className ={ styles.axisTitle }
					transform ={ `rotate(-90 12 ${ top + plotHeight / 2 })` }
					x         ="12"
					y         ={ top + plotHeight / 2 }
					textAnchor="middle"
				>
					{ props.groupTitle }
				</text>
				{ groups.map( ( group, index ) => {
					const rowTop    = top + rowHeight * index;
					const center    = rowTop + rowHeight / 2;
					const value     = group.value;
					const selected  = selectedKey === group.key;
					const barLength = value === null ? 0 : Math.abs( x( value ) - baseline );
					const label     = value === null ? null : props.formatValue( value );
					const lines     = labels[ index ];
					const first     = center - ( ( lines.length - 1 ) * LINE_HEIGHT ) / 2 + 4;
					return (
						<Slot
							key        ={ group.key }
							group      ={ group }
							label      ={ props.slotLabel( group ) }
							box        ={ { x: 28, y: rowTop, width: left + plotWidth + tail - 28, height: rowHeight } }
							selectedKey={ selectedKey }
							onSelect   ={ onSelect }
						>
							{ lines.map( ( line, lineIndex ) => (
								<text
									key        ={ lineIndex }
									className  ={ styles.axisText }
									x          ={ left - 10 }
									y          ={ first + lineIndex * LINE_HEIGHT }
									textAnchor ="end"
									aria-hidden="true"
								>
									{ line }
								</text>
							) ) }
							{ value === null ? (
								<Gap x={ baseline } y={ center } text={ props.noValue } anchor="start" />
							) : (
								<>
									{ barLength > 0 && (
										<path
											className={ selected ? styles.barSelected : styles.bar }
											d        ={ barPath(
												value >= 0 ? baseline : x( value ),
												center - barHeight / 2,
												barLength,
												barHeight,
												value >= 0 ? "right" : "left"
											) }
										/>
									) }
									{ label !== null && (
										<text
											className  ={ selected ? styles.valueSelected : styles.valueText }
											x          ={ ( value > 0 ? x( value ) : baseline ) + 8 }
											y          ={ center + 4 }
											aria-hidden="true"
										>
											{ label }
										</text>
									) }
								</>
							) }
						</Slot>
					);
				} ) }
			</svg>
		</div>
	);
}

export default function ChartBars( props: BarsProps ) {
	return props.horizontal ? <HorizontalBars { ...props } /> : <VerticalBars { ...props } />;
}
