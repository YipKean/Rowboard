"use client";

import { useCallback, useState } from "react";
import type { ChartSettings } from "@/lib/charts/chartTypes";
import type { DashboardViewConfig, DashboardViewItem } from "@/lib/dashboard/contracts";
import type { DatasetBinding, DatasetDefinition } from "@/lib/datasets/contracts";
import type { DashboardReview } from "../useDashboardReview";
import { chartItems, withAddedItem, withUpdatedChart } from "../model/viewItems";
import { newId } from "@/lib/newId";
import { useZone } from "@/lib/dashboard/useTimeZone";
import type { SummaryCard } from "@/lib/cards/summaryCards";
import { chartDemand } from "./chartDemand";
import { useDashboardCharts } from "./useDashboardCharts";

type Editor = { chartId: string | null; opener: HTMLElement };

// The chart half of the dashboard: which datasets the view needs read, the
// shared records source, and the create/edit flow. Saves only edit the view
// draft, so nothing persists until Save view.
export function useViewCharts(
	view: DashboardViewConfig,
	datasets: DatasetDefinition[],
	bindings: ReadonlyMap<string, DatasetBinding>,
	review: DashboardReview,
	updateActiveView: ( update: ( view: DashboardViewConfig ) => DashboardViewConfig ) => void,
	preview?: SummaryCard | null,
	visible = true
) {
	const [ editor, setEditor ]                         = useState<Editor | null>( null );
	const [ editorDatasetId, setEditorDatasetId ]       = useState( "" );
	const charts                                        = chartItems( view );
	const { zone, today }                               = useZone();
	const wanted                                        = chartDemand(
		bindings,
		charts.map( ( chart ) => chart.config ),
		editor ? editorDatasetId : "",
		zone,
		today
	);
	const cards                                         = view.items.flatMap( ( item ) => ( item.kind === "cards" ? item.cards : [] ) );
	if ( preview ) {
		cards.push( preview );
	}
	const [ paused, setPaused ]                         = useState<Record<string, boolean>>( {} );
	const pauseTable                                    = useCallback( ( id: string, pause: boolean ) => {
		setPaused( ( previous ) => {
			if ( !!previous[ id ] === pause ) {
				return previous;
			}
			const next = { ...previous };
			if ( pause ) {
				next[ id ] = true;
			} else {
				delete next[ id ];
			}
			return next;
		} );
	}, [] );
	const intervals                                     = new Map<string, number>();
	if ( visible ) {
		const ids = new Set( [
			...charts.map( ( item ) => item.config.datasetId ),
			...cards.map( ( card ) => card.datasetId ),
		] );
		for ( const id of ids ) {
			const tables = view.items
				.filter( ( item ) => item.kind === "table" )
				.filter( ( table ) => table.datasetId === id );
			if ( !tables.some( ( table ) => paused[ table.id ] ) ) {
				intervals.set(
					id,
					tables.length ? Math.min( ...tables.map( ( table ) => table.refreshSeconds ) ) : 30
				);
			}
		}
	}
	const { chartDatasets, source, cardSource, reload } = useDashboardCharts(
		datasets,
		bindings,
		review,
		wanted,
		cards,
		intervals
	);
	// A chart removed from under its open editor closes the editor.
	const editing                                       = editor?.chartId
		? ( charts.find( ( chart ) => chart.id === editor.chartId ) ?? null )
		: undefined;

	const close = useCallback( () => {
		setEditor( null );
		setEditorDatasetId( "" );
	}, [] );

	function save( settings: ChartSettings ) {
		const chartId = editor?.chartId ?? null;
		close();
		updateActiveView( ( current ) => {
			if ( chartId ) {
				return withUpdatedChart( current, chartId, settings );
			}
			const item: DashboardViewItem = { kind: "chart", id: newId( "chart" ), ...settings };
			return withAddedItem( current, item );
		} );
	}

	return {
		chartDatasets,
		source,
		cardSource,
		pauseTable,
		reload,
		editor: editing === null ? null : editor,
		editing,
		openEditor: ( chartId: string | null, opener: HTMLElement ) => setEditor( { chartId, opener } ),
		onDatasetChange: setEditorDatasetId,
		close,
		save,
	};
}
