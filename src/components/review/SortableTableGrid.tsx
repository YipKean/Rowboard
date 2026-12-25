"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";
import {
	DndContext,
	DragOverlay,
	KeyboardSensor,
	PointerSensor,
	rectIntersection,
	pointerWithin,
	useSensor,
	useSensors,
	type CollisionDetection,
} from "@dnd-kit/core";
import {
	SortableContext,
	rectSortingStrategy,
	sortableKeyboardCoordinates,
	useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { sortableTransition, useReducedMotion } from "@/components/ui/motion/sortableMotion";
import styles from "./reviewEditor.module.css";
import { SortHandleIcon } from "@/components/ui/icons/ActionIcon";

type TableLayoutItem = { id: string; title: string; span: "half" | "full" };

type Props<Table extends TableLayoutItem> = {
	layout: { tables: Table[] };
	className?: string;
	onReorder: ( sourceId: string, targetId: string ) => void;
	children: ( table: Table, handle: ReactNode ) => ReactNode;
};

const tableCollision: CollisionDetection = ( args ) =>
	args.pointerCoordinates ? pointerWithin( args ) : rectIntersection( args );

function SortableTable<Table extends TableLayoutItem>( {
	table,
	count,
	reducedMotion,
	children,
}: {
	table: Table;
	count: number;
	reducedMotion: boolean;
	children: Props<Table>["children"];
} ) {
	const t                                                                                             = useTranslations( "review.tableSort" );
	const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
		useSortable( {
			id: table.id,
			disabled: count < 2,
			transition: reducedMotion ? null : sortableTransition,
		} );
	const handle                                                                                        = (
		<button
			type      ="button"
			ref       ={ setActivatorNodeRef }
			className ={ styles.tableDragHandle }
			{ ...attributes }
			{ ...listeners }
			aria-label={ t( "reorder", { table: table.title } ) }
			title     ={ t( "reorderHint" ) }
			disabled  ={ count < 2 }
		>
			<SortHandleIcon />
		</button>
	);
	return (
		<div
			ref          ={ setNodeRef }
			className    ={ styles.tablePanel }
			data-span    ={ table.span }
			data-table-id={ table.id }
			data-dragging={ isDragging }
			style        ={ { transform: CSS.Translate.toString( transform ), transition } }
		>
			{ children( table, handle ) }
		</div>
	);
}

export default function SortableTableGrid<Table extends TableLayoutItem>( {
	layout,
	className,
	onReorder,
	children,
}: Props<Table> ) {
	const t                                 = useTranslations( "review.tableSort" );
	const id                                = useId();
	const reducedMotion                     = useReducedMotion();
	const [ activeId, setActiveId ]         = useState<string | null>( null );
	const [ previewWidth, setPreviewWidth ] = useState( 320 );
	const pointer                           = useSensor( PointerSensor, { activationConstraint: { distance: 6 } } );
	const keyboard                          = useSensor( KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates } );
	const sensors                           = useSensors( pointer, keyboard );
	const activeTable                       = layout.tables.find( ( table ) => table.id === activeId );
	const nameFor                           = ( tableId: string | number ) =>
		layout.tables.find( ( table ) => table.id === tableId )?.title ?? t( "fallback" );
	const positionFor                       = ( tableId: string | number ) =>
		layout.tables.findIndex( ( table ) => table.id === tableId ) + 1;

	return (
		<DndContext
			id                ={ id }
			sensors           ={ sensors }
			collisionDetection={ tableCollision }
			onDragStart       ={ ( { active } ) => {
				setActiveId( String( active.id ) );
				setPreviewWidth( Math.min( active.rect.current.initial?.width ?? 320, 420 ) );
			} }
			onDragCancel      ={ () => setActiveId( null ) }
			onDragEnd         ={ ( { active, over } ) => {
				setActiveId( null );
				if ( over && active.id !== over.id ) {
					onReorder( String( active.id ), String( over.id ) );
				}
			} }
			accessibility     ={ {
				screenReaderInstructions: { draggable: t( "instructions" ) },
				announcements: {
					onDragStart: ( { active } ) =>
						t( "pickedUp", {
							table: nameFor( active.id ),
							position: positionFor( active.id ),
							count: layout.tables.length,
						} ),
					onDragOver: ( { active, over } ) =>
						over
							? t( "moved", {
									table: nameFor( active.id ),
									position: positionFor( over.id ),
									count: layout.tables.length,
								} )
							: t( "outside" ),
					onDragEnd: ( { active, over } ) =>
						over
							? t( "dropped", { table: nameFor( active.id ), position: positionFor( over.id ) } )
							: t( "canceled", { table: nameFor( active.id ) } ),
					onDragCancel: ( { active } ) => t( "canceled", { table: nameFor( active.id ) } ),
				},
			} }
		>
			<SortableContext items={ layout.tables.map( ( table ) => table.id ) } strategy={ rectSortingStrategy }>
				<div className={ className ?? styles.tableGrid }>
					{ layout.tables.map( ( table ) => (
						<SortableTable
							key          ={ table.id }
							table        ={ table }
							count        ={ layout.tables.length }
							reducedMotion={ reducedMotion }
						>
							{ children }
						</SortableTable>
					) ) }
				</div>
			</SortableContext>
			<DragOverlay
				adjustScale  ={ false }
				zIndex       ={ 1400 }
				style        ={ { width: previewWidth, height: "auto" } }
				dropAnimation={ reducedMotion ? null : sortableTransition }
			>
				{ activeTable && (
					<div className={ styles.tableDragPreview } data-table-drag-preview aria-hidden="true">
						<strong>{ activeTable.title }</strong>
						<span>{ t( "preview", { width: activeTable.span } ) }</span>
					</div>
				) }
			</DragOverlay>
		</DndContext>
	);
}
