"use client";
import type { ReadBound } from "@/lib/dashboard/orderedRead";

import { useZone } from "@/lib/dashboard/useTimeZone";
import { useCallback, useMemo } from "react";
import type { ChartDataset, ChartRecordsSource, ChartRecordsState } from "@/lib/charts/chartTypes";
import type { DatasetBinding, DatasetDefinition } from "@/lib/datasets/contracts";
import type { DashboardReview } from "../useDashboardReview";
import { chartDatasetFor, chartRecordsFor } from "../model/chartDataset";
import { useChartRecords } from "./useChartRecords";

// Everything the shared chart components need from the dashboard: every
// dataset as a ChartDataset, and a records source that answers from one read
// per dataset, shared by the panels and the editor preview.
export function useDashboardCharts(
	datasets: readonly DatasetDefinition[],
	bindings: ReadonlyMap<string, DatasetBinding>,
	review: Pick<
		DashboardReview,
		"lookups" | "getReviewStatus" | "resolve" | "fields" | "ready" | "revision"
	>,
	demand: ReadonlyMap<string, ReadBound | undefined>
) {
	const { zone }                                                       = useZone();
	const { states, reload }                                             = useChartRecords( bindings, demand );
	const { lookups, getReviewStatus, resolve, fields, ready, revision } = review;
	// resolve reads the latest review state and keeps its identity, so the
	// revision is what gives charts a new reader after each record edit.
	const reader                                                         = useMemo(
		() => ( { lookups, getReviewStatus, resolve, revision } ),
		[ lookups, getReviewStatus, resolve, revision ]
	);
	const mapped                                                         = useMemo(
		() =>
			datasets.map( ( dataset ) => {
				const reviewFields = fields.filter( ( field ) => field.datasetId === dataset.id );
				return {
					dataset,
					reviewFields,
					chartDataset: chartDatasetFor( dataset, reviewFields, reader ),
				};
			} ),
		[ datasets, fields, reader ]
	);
	const chartDatasets                                                  = useMemo<ChartDataset[]>( () => mapped.map( ( item ) => item.chartDataset ), [ mapped ] );
	// Mapped once per read or review change, so every panel and the editor
	// preview share one array and none of them recalculates on its own.
	const answers                                                        = useMemo( () => {
		const result = new Map<string, ChartRecordsState>();
		for ( const entry of mapped ) {
			const state = states[ entry.dataset.id ];
			if ( state?.status === "unavailable" ) {
				result.set( entry.dataset.id, { status: "unavailable", reason: state.reason } );
			} else if ( state?.status === "ready" && ready ) {
				result.set( entry.dataset.id, {
					status: "ready",
					partial: state.partial,
					extent: state.extent,
					savedAt: state.savedAt,
					records: chartRecordsFor(
						entry.dataset,
						entry.chartDataset,
						state.records,
						entry.reviewFields,
						reader,
						zone
					),
				} );
			}
		}
		return result;
	}, [ states, mapped, reader, ready, zone ] );
	const source                                                         = useCallback<ChartRecordsSource>(
		( datasetId ) => {
			const known = mapped.some( ( item ) => item.dataset.id === datasetId );
			return (
				answers.get( datasetId ) ??
				( known ? { status: "loading" } : { status: "unavailable", reason: "dataset-missing" } )
			);
		},
		[ answers, mapped ]
	);

	return { chartDatasets, source, reload };
}
