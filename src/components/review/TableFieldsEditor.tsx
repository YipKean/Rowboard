"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { createPortal } from "react-dom";
import {
	DndContext,
	DragOverlay,
	KeyboardSensor,
	PointerSensor,
	closestCenter,
	useSensor,
	useSensors,
} from "@dnd-kit/core";
import {
	SortableContext,
	useSortable,
	verticalListSortingStrategy,
	sortableKeyboardCoordinates,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { sortableTransition, useReducedMotion } from "@/components/ui/motion/sortableMotion";
import { Button } from "@/components/ui/button/Button";
import ActionIcon, { SortHandleIcon } from "@/components/ui/icons/ActionIcon";
import styles from "./reviewEditor.module.css";

type FieldItem = { id: string; label: string; type: string };

type Props<Field extends FieldItem> = {
	fields: Field[];
	visibleIds: string[];
	customIds?: string[];
	fixedField?: { id: string; label: string; description: string; deleteLabel: string };
	canToggle?: ( fieldId: string ) => boolean;
	onToggle: ( fieldId: string, checked: boolean ) => void;
	onEdit?: ( field: Field ) => void;
	onDelete?: ( field: Field, opener: HTMLElement ) => void;
	onReorder: ( sourceId: string, targetId: string ) => void;
};

function FieldRow<Field extends FieldItem>( {
	field,
	visibleIds,
	customIds,
	fixedField,
	canToggle,
	onToggle,
	onEdit,
	onDelete,
	reducedMotion,
}: Omit<Props<Field>, "fields" | "onReorder"> & { field: Field; reducedMotion: boolean } ) {
	const t                                                                                             = useTranslations( "review.fieldSort" );
	const labels                                                                                        = { field: field.label };
	const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } =
		useSortable( { id: field.id, transition: reducedMotion ? null : sortableTransition } );
	const category                                                                                      = fixedField?.id === field.id && field.type === "lookup";
	const editable                                                                                      = category || customIds?.includes( field.id );
	return (
		<div
			ref          ={ setNodeRef }
			className    ={ styles.tableFieldRow }
			data-field-id={ field.id }
			data-dragging={ isDragging }
			style        ={ { transform: CSS.Translate.toString( transform ), transition } }
		>
			<button
				type      ="button"
				ref       ={ setActivatorNodeRef }
				className ={ styles.tableDragHandle }
				{ ...attributes }
				{ ...listeners }
				aria-label={ t( "reorder", labels ) }
				title     ={ t( "reorder", labels ) }
			>
				<SortHandleIcon />
			</button>
			{ category ? (
				<div>
					<strong>{ fixedField?.label }</strong>
					<small>{ fixedField?.description }</small>
				</div>
			) : (
				<label>
					<input
						type      ="checkbox"
						aria-label={ field.label }
						checked   ={ visibleIds.includes( field.id ) }
						disabled  ={ canToggle?.( field.id ) === false }
						onChange  ={ ( event ) => onToggle( field.id, event.target.checked ) }
					/>
					<span>
						<strong>{ field.label }</strong>
						<small>{ field.type === "lookup" ? t( "lookup" ) : field.type }</small>
					</span>
				</label>
			) }
			{ editable && onEdit && onDelete && (
				<div className={ styles.tableFieldActions }>
					<Button
						type      ="button"
						iconOnly
						aria-label={ t( "edit", labels ) }
						title     ={ t( "edit", labels ) }
						onClick   ={ () => onEdit( field ) }
					>
						<ActionIcon action="edit" />
					</Button>
					<Button
						type      ="button"
						variant   ="destructive"
						iconOnly
						aria-label={ t( "delete", labels ) }
						title     ={ category ? fixedField?.deleteLabel : t( "delete", labels ) }
						disabled  ={ category }
						onClick   ={ ( event ) => onDelete( field, event.currentTarget ) }
					>
						<ActionIcon action="delete" />
					</Button>
				</div>
			) }
		</div>
	);
}

export default function TableFieldsEditor<Field extends FieldItem>( {
	fields,
	onReorder,
	...rowProps
}: Props<Field> ) {
	const t                                 = useTranslations( "review.fieldSort" );
	const id                                = useId();
	const reducedMotion                     = useReducedMotion();
	const [ container, setContainer ]       = useState<HTMLDivElement | null>( null );
	const dialog                            = container?.closest( "dialog" );
	const [ activeId, setActiveId ]         = useState<string | null>( null );
	const [ previewWidth, setPreviewWidth ] = useState( 240 );
	const pointer                           = useSensor( PointerSensor, { activationConstraint: { distance: 6 } } );
	const keyboard                          = useSensor( KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates } );
	const sensors                           = useSensors( pointer, keyboard );
	const activeField                       = fields.find( ( field ) => field.id === activeId );
	const nameFor                           = ( fieldId: string | number ) =>
		fields.find( ( field ) => field.id === fieldId )?.label ?? t( "fallback" );
	const positionFor                       = ( fieldId: string | number ) => fields.findIndex( ( field ) => field.id === fieldId ) + 1;
	const overlay                           = (
		<DragOverlay
			adjustScale  ={ false }
			zIndex       ={ 1400 }
			style        ={ { width: previewWidth, height: "auto" } }
			dropAnimation={ reducedMotion ? null : sortableTransition }
		>
			{ activeField && (
				<div className={ styles.fieldDragPreview } data-field-drag-preview aria-hidden="true">
					<strong>{ activeField.label }</strong>
					<span>{ t( "preview" ) }</span>
				</div>
			) }
		</DragOverlay>
	);
	return (
		<DndContext
			id                ={ id }
			sensors           ={ sensors }
			collisionDetection={ closestCenter }
			onDragStart       ={ ( { active } ) => {
				setActiveId( String( active.id ) );
				setPreviewWidth( active.rect.current.initial?.width ?? 240 );
			} }
			onDragCancel      ={ () => setActiveId( null ) }
			onDragEnd         ={ ( { active, over } ) => {
				setActiveId( null );
				if ( over && active.id !== over.id ) {
					onReorder( String( active.id ), String( over.id ) );
				}
			} }
			accessibility     ={ {
				container: dialog ?? undefined,
				screenReaderInstructions: { draggable: t( "instructions" ) },
				announcements: {
					onDragStart: ( { active } ) =>
						t( "pickedUp", {
							field: nameFor( active.id ),
							position: positionFor( active.id ),
							count: fields.length,
						} ),
					onDragOver: ( { active, over } ) =>
						over
							? t( "moved", {
									field: nameFor( active.id ),
									position: positionFor( over.id ),
									count: fields.length,
								} )
							: t( "outside" ),
					onDragEnd: ( { active, over } ) =>
						over
							? t( "dropped", { field: nameFor( active.id ), position: positionFor( over.id ) } )
							: t( "canceled", { field: nameFor( active.id ) } ),
					onDragCancel: ( { active } ) => t( "canceled", { field: nameFor( active.id ) } ),
				},
			} }
		>
			<SortableContext items={ fields.map( ( field ) => field.id ) } strategy={ verticalListSortingStrategy }>
				<div
					ref             ={ setContainer }
					className       ={ styles.tableFieldList }
					onKeyDownCapture={ ( event ) => {
						if ( activeId && event.key === "Escape" ) {
							event.preventDefault();
						}
					} }
				>
					{ fields.map( ( field ) => (
						<FieldRow key={ field.id } field={ field } reducedMotion={ reducedMotion } { ...rowProps } />
					) ) }
				</div>
			</SortableContext>
			{ dialog && createPortal( overlay, dialog ) }
		</DndContext>
	);
}
