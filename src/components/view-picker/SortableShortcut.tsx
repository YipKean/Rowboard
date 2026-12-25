"use client";
import { useTranslations } from "next-intl";
import { useSortable } from "@dnd-kit/sortable";
import type { ViewPickerItem } from "./viewSelection";
import StarIcon from "./StarIcon";
import { sortableStyle } from "./sortableView";
import { sortableTransition } from "@/components/ui/motion/sortableMotion";
import styles from "./viewPicker.module.css";

export const shortcutSortableId = ( id: string ) => `shortcut:${ id }`;
type SortableShortcutProps      = { view: ViewPickerItem; onSelect: () => void };

export function SortableShortcut( { view, onSelect }: SortableShortcutProps ) {
	const t                                                                                             = useTranslations( "common.viewPicker" );
	const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
		useSortable( { id: shortcutSortableId( view.id ), transition: sortableTransition } );

	return (
		<div
			ref          ={ setNodeRef }
			className    ={ styles.shortcutItem }
			data-dragging={ isDragging }
			style        ={ sortableStyle( transform, transition ) }
		>
			<button className={ styles.shortcutSelect } type="button" onClick={ onSelect }>
				<StarIcon filled />
				<span>{ view.name }</span>
				{ view.count !== undefined && <span className={ styles.shortcutCount }>{ view.count }</span> }
			</button>
			<button
				ref       ={ setActivatorNodeRef }
				className ={ styles.shortcutHandle }
				type      ="button"
				aria-label={ t( "reorder", { view: view.name } ) }
				{ ...attributes }
				{ ...listeners }
			>
				<span className={ styles.handleDots } aria-hidden="true" />
			</button>
		</div>
	);
}

export function ShortcutPreview( { view }: { view: ViewPickerItem } ) {
	return (
		<div className={ `${ styles.shortcutItem } ${ styles.dragPreview }` } aria-hidden="true">
			<span className={ styles.shortcutSelect }>
				<StarIcon filled />
				<span>{ view.name }</span>
				{ view.count !== undefined && <span className={ styles.shortcutCount }>{ view.count }</span> }
			</span>
			<span className={ styles.shortcutHandle }>
				<span className={ styles.handleDots } aria-hidden="true" />
			</span>
		</div>
	);
}
