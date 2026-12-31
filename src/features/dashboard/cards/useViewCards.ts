"use client";

import { useCallback, useMemo, useState } from "react";
import type { DashboardCardsItem, DashboardViewConfig } from "@/lib/dashboard/contracts";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import {
	checkSummaryCardShape,
	type SummaryCard,
	type SummaryCardReviewField,
} from "@/lib/cards/summaryCards";
import { additionalSummaryCard, defaultSummaryCard, resolveSummaryCardName } from "@/lib/cards/cardDraft";
import { newId } from "@/lib/newId";
import {
	canAddCardsRow,
	canAddSummaryCard,
	cardsItems,
	withAddedCardsRow,
	withAddedSummaryCard,
	withReorderedSummaryCard,
	withUpdatedSummaryCard,
	withoutSummaryCard,
} from "../model/viewItems";

type Editor = {
	viewId: string;
	rowId: string;
	row: DashboardCardsItem;
	cardId: string | null;
	draftCardId: string;
	opener: HTMLElement;
};

export function useViewCards(
	view: DashboardViewConfig,
	datasets: DatasetDefinition[],
	reviewFields: readonly SummaryCardReviewField[],
	updateActiveView: ( update: ( view: DashboardViewConfig ) => DashboardViewConfig ) => void
) {
	const [ editor, setEditor ]   = useState<Editor | null>( null );
	const [ preview, setPreview ] = useState<SummaryCard | null>( null );
	const rows                    = useMemo( () => cardsItems( view ), [ view ] );
	const current                 = editor?.viewId === view.id ? rows.find( ( row ) => row === editor.row ) : undefined;
	const existing                = current?.cards.find( ( card ) => card.id === editor?.cardId );
	const previous                = current?.cards.at( -1 );
	const dataset                 =
		datasets.find( ( item ) => item.id === ( existing?.datasetId ?? previous?.datasetId ) ) ?? datasets[ 0 ];
	const editing                 = useMemo(
		() =>
			!editor || !current
				? null
				: ( existing ??
					( editor.cardId === null && dataset
						? previous
							? additionalSummaryCard( editor.draftCardId, previous, dataset, reviewFields )
							: defaultSummaryCard( editor.draftCardId, dataset, reviewFields )
						: null ) ),
		[ current, dataset, editor, existing, previous, reviewFields ]
	);

	const close = useCallback( () => {
		setEditor( null );
		setPreview( null );
	}, [] );

	function _addRow() {
		const active                  = view.items.flatMap( ( item ) =>
			item.kind === "table" ? [ item.datasetId ] : item.kind === "chart" ? [ item.config.datasetId ] : []
		);
		const dataset                 =
			active.map( ( id ) => datasets.find( ( item ) => item.id === id && item.money ) ).find( Boolean ) ??
			datasets.find( ( item ) => item.money ) ??
			datasets[ 0 ];
		if ( !dataset ) {
			return;
		}
		const row: DashboardCardsItem = {
			kind: "cards",
			id: newId( "cards" ),
			title: "Summary cards",
			span: "full",
			cards: [
				resolveSummaryCardName( defaultSummaryCard( newId( "card" ), dataset, reviewFields ), dataset ),
			],
		};
		updateActiveView( ( currentView ) => withAddedCardsRow( currentView, row ) );
	}

	function openEditor( rowId: string, cardId: string | null, opener: HTMLElement ) {
		const row = rows.find( ( item ) => item.id === rowId );
		if ( !row || ( cardId === null && !canAddSummaryCard( row ) ) ) {
			return;
		}
		setPreview( null );
		setEditor( { viewId: view.id, rowId, row, cardId, draftCardId: newId( "card" ), opener } );
	}

	// A view holds one card row, so once it exists the toolbar adds to it.
	function addCard( opener: HTMLElement ) {
		const row = rows[ 0 ];
		if ( row ) {
			openEditor( row.id, null, opener );
			return;
		}
		_addRow();
	}

	const onPreview = useCallback(
		( card: SummaryCard | null ) => {
			setPreview( current && card && checkSummaryCardShape( card ).ok ? card : null );
		},
		[ current ]
	);

	function save( raw: SummaryCard ) {
		const target  = editor;
		const dataset = datasets.find( ( item ) => item.id === raw.datasetId );
		if ( !target || !dataset ) {
			return;
		}
		const card    = resolveSummaryCardName( raw, dataset );
		close();
		updateActiveView( ( currentView ) => {
			if ( currentView.id !== target.viewId || !currentView.items.includes( target.row ) ) {
				return currentView;
			}
			if ( target.cardId ) {
				return withUpdatedSummaryCard( currentView, target.rowId, { ...card, id: target.cardId } );
			}
			const row = currentView.items.find( ( item ) => item.kind === "cards" && item.id === target.rowId );
			return row?.kind === "cards" && canAddSummaryCard( row )
				? withAddedSummaryCard( currentView, row.id, { ...card, id: target.draftCardId } )
				: currentView;
		} );
	}

	function remove( rowId: string, cardId: string ) {
		updateActiveView( ( currentView ) => withoutSummaryCard( currentView, rowId, cardId ) );
	}

	function reorder( rowId: string, fromId: string, toId: string ) {
		updateActiveView( ( currentView ) => withReorderedSummaryCard( currentView, rowId, fromId, toId ) );
	}

	return {
		rows,
		editor: editing ? editor : null,
		editing,
		preview: editing ? preview : null,
		addCard,
		openEditor,
		onPreview,
		close,
		save,
		remove,
		reorder,
		canAddCard: rows[ 0 ] ? canAddSummaryCard( rows[ 0 ] ) : canAddCardsRow( view ) && datasets.length > 0,
	};
}
