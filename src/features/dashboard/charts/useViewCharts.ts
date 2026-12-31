"use client";

import { useCallback, useState } from "react";
import type { ChartSettings } from "@/lib/charts/chartTypes";
import type { DashboardViewConfig, DashboardViewItem } from "@/lib/dashboard/contracts";
import type { DatasetBinding, DatasetDefinition } from "@/lib/datasets/contracts";
import type { DashboardReview } from "../useDashboardReview";
import { chartItems, withAddedItem, withUpdatedChart } from "../model/viewItems";
import { newId } from "@/lib/newId";
import { useZone } from "@/lib/dashboard/useTimeZone";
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
	updateActiveView: ( update: ( view: DashboardViewConfig ) => DashboardViewConfig ) => void
) {
	const [ editor, setEditor ]                   = useState<Editor | null>( null );
	const [ editorDatasetId, setEditorDatasetId ] = useState( "" );
	const charts                                  = chartItems( view );
	const { zone, today }                         = useZone();
	const wanted                                  = chartDemand(
		bindings,
		charts.map( ( chart ) => chart.config ),
		editor ? editorDatasetId : "",
		zone,
		today
	);
	const { chartDatasets, source, reload }       = useDashboardCharts( datasets, bindings, review, wanted );
	// A chart removed from under its open editor closes the editor.
	const editing                                 = editor?.chartId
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
		reload,
		editor: editing === null ? null : editor,
		editing,
		openEditor: ( chartId: string | null, opener: HTMLElement ) => setEditor( { chartId, opener } ),
		onDatasetChange: setEditorDatasetId,
		close,
		save,
	};
}
