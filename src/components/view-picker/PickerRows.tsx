"use client";
import { useTranslations } from "next-intl";
import type { CSSProperties } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { sortableTransition } from "@/components/ui/motion/sortableMotion";
import { sortableStyle } from "./sortableView";
import StarIcon from "./StarIcon";
import type { ViewPickerItem } from "./viewSelection";
import styles from "./viewPicker.module.css";

type ViewPickerMessages = ReturnType<typeof useTranslations<"common.viewPicker">>;

export function viewSummary( view: ViewPickerItem, t: ViewPickerMessages ) {
	const tableCount      = view.tableCount ?? 1;
	const chartCount      = view.chartCount ?? 0;
	const cardCount       = view.cardCount ?? 0;
	const parts: string[] = [];
	if ( view.count !== undefined ) {
		parts.push( t( "records", { count: view.count } ) );
	}
	// A chart-only view has no tables to count.
	if ( tableCount > 0 || ( chartCount === 0 && cardCount === 0 ) ) {
		parts.push( t( "tables", { count: tableCount } ) );
	}
	if ( chartCount > 0 ) {
		parts.push( t( "charts", { count: chartCount } ) );
	}
	if ( cardCount > 0 ) {
		parts.push( t( "cards", { count: cardCount } ) );
	}
	return parts.join( " · " );
}

export const pickerSortableId = ( id: string ) => `picker:${ id }`;
function CheckIcon() {
	return (
		<svg viewBox="0 0 18 18" aria-hidden="true">
			<path d="m3.5 9.5 3.2 3.1 7.8-7.2" />
		</svg>
	);
}

export function HandleIcon() {
	return <span className={ styles.handleDots } aria-hidden="true" />;
}

function ArrowIcon( { direction }: { direction: "up" | "down" } ) {
	return (
		<svg viewBox="0 0 20 20" aria-hidden="true">
			<path d={ direction === "up" ? "m5 12 5-5 5 5" : "m5 8 5 5 5-5" } />
		</svg>
	);
}

type SortablePickerRowProps = {
	view: ViewPickerItem;
	entryIndex: number;
	selected: boolean;
	arranging: boolean;
	pinnedIndex: number;
	pinnedCount: number;
	onSelect: () => void;
	onTogglePinned: () => void;
	onMove: ( offset: -1 | 1 ) => void;
};

export function SortablePickerRow( {
	view,
	entryIndex,
	selected,
	arranging,
	pinnedIndex,
	pinnedCount,
	onSelect,
	onTogglePinned,
	onMove,
}: SortablePickerRowProps ) {
	const t                                                                                             = useTranslations( "common.viewPicker" );
	const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
		useSortable( { id: pickerSortableId( view.id ), transition: sortableTransition } );

	return (
		<div
			ref          ={ setNodeRef }
			className    ={ styles.pickerRow }
			data-selected={ selected }
			data-dragging={ isDragging }
			style        ={
				{
					...sortableStyle( transform, transition ),
					"--picker-stagger-index": entryIndex,
				} as CSSProperties
			}
		>
			<button
				className   ={ styles.rowMain }
				aria-current={ selected ? "true" : undefined }
				type        ="button"
				onClick     ={ onSelect }
			>
				<span className={ styles.rowCheck } aria-hidden="true">
					{ selected && <CheckIcon /> }
				</span>
				<span className={ styles.rowText }>
					<strong>{ view.name }</strong>
					<span>{ viewSummary( view, t ) }</span>
				</span>
			</button>
			<div className={ styles.rowActions } data-arranging={ arranging }>
				<button
					className  ={ styles.pinButton }
					type       ="button"
					data-pinned="true"
					aria-label ={ t( "unpin", { view: view.name } ) }
					onClick    ={ onTogglePinned }
				>
					<StarIcon filled />
				</button>
				<button
					className ={ styles.moveButton }
					type      ="button"
					aria-label={ t( "earlier", { view: view.name } ) }
					disabled  ={ pinnedIndex === 0 }
					onClick   ={ () => onMove( -1 ) }
				>
					<ArrowIcon direction="up" />
				</button>
				<button
					className ={ styles.moveButton }
					type      ="button"
					aria-label={ t( "later", { view: view.name } ) }
					disabled  ={ pinnedIndex === pinnedCount - 1 }
					onClick   ={ () => onMove( 1 ) }
				>
					<ArrowIcon direction="down" />
				</button>
				<button
					ref       ={ setActivatorNodeRef }
					className ={ styles.dragHandle }
					type      ="button"
					aria-label={ t( "reorder", { view: view.name } ) }
					{ ...attributes }
					{ ...listeners }
				>
					<HandleIcon />
				</button>
			</div>
		</div>
	);
}

export function UnpinnedPickerRow( {
	view,
	entryIndex,
	selected,
	onSelect,
	onPin,
}: {
	view: ViewPickerItem;
	entryIndex: number;
	selected: boolean;
	onSelect: () => void;
	onPin: () => void;
} ) {
	const t = useTranslations( "common.viewPicker" );
	return (
		<div
			className    ={ styles.pickerRow }
			data-selected={ selected }
			style        ={ { "--picker-stagger-index": entryIndex } as CSSProperties }
		>
			<button
				className   ={ styles.rowMain }
				aria-current={ selected ? "true" : undefined }
				type        ="button"
				onClick     ={ onSelect }
			>
				<span className={ styles.rowCheck } aria-hidden="true">
					{ selected && <CheckIcon /> }
				</span>
				<span className={ styles.rowText }>
					<strong>{ view.name }</strong>
					<span>{ viewSummary( view, t ) }</span>
				</span>
			</button>
			<div className={ styles.rowActions }>
				<button
					className  ={ styles.pinButton }
					type       ="button"
					data-pinned="false"
					aria-label ={ t( "pin", { view: view.name } ) }
					onClick    ={ onPin }
				>
					<StarIcon />
				</button>
			</div>
		</div>
	);
}

export function PickerRowPreview( { view }: { view: ViewPickerItem } ) {
	const t = useTranslations( "common.viewPicker" );
	return (
		<div className={ `${ styles.pickerRow } ${ styles.dragPreview }` } aria-hidden="true">
			<span className={ styles.rowMain }>
				<span className={ styles.rowCheck }>
					<StarIcon filled />
				</span>
				<span className={ styles.rowText }>
					<strong>{ view.name }</strong>
					<span>{ viewSummary( view, t ) }</span>
				</span>
			</span>
			<span className={ styles.dragHandle }>
				<HandleIcon />
			</span>
		</div>
	);
}
