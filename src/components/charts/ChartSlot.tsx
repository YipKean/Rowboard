"use client";

import type { KeyboardEvent, ReactNode } from "react";
import type { SummaryGroup } from "@/lib/charts/chartCalculations";
import { niceScale, textWidth } from "@/lib/charts/chartGeometry";
import styles from "./charts.module.css";

export const BAR_MAX     = 24;
export const CHAR_WIDTH  = 6.6;
export const LINE_HEIGHT = 15;
export const MIN_SLOT    = 56;

export type BarsProps = {
	label: string;
	groups: SummaryGroup[];
	// Short axis text for each group; the slot's title keeps the full label.
	tickLabels: string[];
	horizontal: boolean;
	width: number;
	plotHeight: number;
	measureTitle: string;
	groupTitle: string;
	noValue: string;
	formatValue: ( value: number ) => string;
	formatTick: ( value: number ) => string;
	slotLabel: ( group: SummaryGroup ) => string;
	selectedKey: string | null;
	onSelect?: ( key: string ) => void;
};

type SlotProps = {
	group: SummaryGroup;
	label: string;
	box: { x: number; y: number; width: number; height: number };
	selectedKey: string | null;
	onSelect?: ( key: string ) => void;
	children: ReactNode;
};

// One slot per group. The transparent hit area is larger than the mark, and
// the slot is the keyboard stop when the chart is interactive.
export function Slot( { group, label, box, selectedKey, onSelect, children }: SlotProps ) {
	const selected  = selectedKey === group.key;
	const onKeyDown = ( event: KeyboardEvent<SVGGElement> ) => {
		if ( event.key === "Enter" || event.key === " " ) {
			event.preventDefault();
			onSelect?.( group.key );
		}
	};
	return (
		<g
			className       ={ styles.slot }
			data-chart-key  ={ group.key }
			data-chart-value={ group.value ?? "none" }
			data-chart-count={ group.count }
			data-selected   ={ selected || undefined }
			role            ={ onSelect ? "button" : undefined }
			tabIndex        ={ onSelect ? 0 : undefined }
			aria-pressed    ={ onSelect ? selected : undefined }
			aria-label      ={ onSelect ? label : undefined }
			onClick         ={ onSelect ? () => onSelect( group.key ) : undefined }
			onKeyDown       ={ onSelect ? onKeyDown : undefined }
		>
			<title>{ label }</title>
			<rect className={ styles.slotBand } { ...box } rx="8" />
			{ children }
			<rect className={ styles.slotHit } { ...box } />
			<rect
				className={ styles.slotFocus }
				x        ={ box.x + 2 }
				y        ={ box.y + 2 }
				width    ={ box.width - 4 }
				height   ={ box.height - 4 }
				rx       ="8"
			/>
		</g>
	);
}

export function scaleFor( groups: SummaryGroup[], tickCount: number ) {
	const values = groups.flatMap( ( group ) => ( group.value === null ? [] : [ group.value ] ) );
	return niceScale( Math.min( 0, ...values ), Math.max( 0, ...values ), true, tickCount );
}

export function widestTick( props: BarsProps, tickCount: number ) {
	return Math.max(
		...scaleFor( props.groups, tickCount ).ticks.map( ( tick ) => textWidth( props.formatTick( tick ) ) )
	);
}

export function Gap( {
	x,
	y,
	text,
	anchor,
}: {
	x: number;
	y: number;
	text: string;
	anchor: "middle" | "start";
} ) {
	return (
		<g aria-hidden="true">
			<circle className={ styles.gapMark } cx={ x } cy={ y } r="4" />
			<text
				className ={ styles.gapText }
				x         ={ anchor === "middle" ? x : x + 12 }
				y         ={ anchor === "middle" ? y - 10 : y + 4 }
				textAnchor={ anchor }
			>
				{ text }
			</text>
		</g>
	);
}
