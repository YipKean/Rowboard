import type { DatasetDefinition, ImportedDatasetSnapshot } from "@/lib/datasets/contracts";
import type { ReviewField } from "../review/model/reviewState";
import { replacementImpactsFor, type ReplacementImpactView } from "../model/replacementImpact";
import { unmatchedAnnotatedRecordCount, unresolvedReplacementReferences } from "@/lib/datasets/replacement";
import { recordIdsWithReviewData } from "../review/model/reviewState";
import { readReviewRaw, restoreReview } from "../review/persistence/reviewStorage";
import { readViewConfigForImpact } from "../persistence/viewConfigStorage";

type Input = {
	expected: ImportedDatasetSnapshot;
	snapshot: ImportedDatasetSnapshot;
	previewUnmatchedCount: number;
	datasets: DatasetDefinition[];
	viewsForImpact: ReplacementImpactView[];
	fields: ReviewField[];
	annotatedRecordIds: readonly string[];
};

// Re-read on confirmation. Another tab may have saved a reference or annotation since preview.
export function checkSnapshotReplacement( {
	expected,
	snapshot,
	previewUnmatchedCount,
	datasets,
	viewsForImpact,
	fields,
	annotatedRecordIds,
}: Input ) {
	let savedConfig;
	let savedReview;
	try {
		savedConfig = readViewConfigForImpact();
		savedReview = restoreReview( readReviewRaw(), datasets );
	} catch {
		return "replacementReadFailed";
	}
	const impactViews          = new Map( viewsForImpact.map( ( item ) => [ `${ item.state }:${ item.view.id }`, item ] ) );
	for ( const view of savedConfig?.views ?? [] ) {
		impactViews.set( `saved:${ view.id }`, { view, state: "saved" } );
	}
	const datasetId            = expected.dataset.id;
	const latestImpacts        = replacementImpactsFor(
		[ ...impactViews.values() ],
		[ ...fields, ...savedReview.fields ],
		datasetId,
		( key ) => key
	);
	const unresolvedFields     = unresolvedReplacementReferences(
		expected.dataset.fields,
		snapshot.dataset.fields,
		latestImpacts.references
	);
	if ( unresolvedFields.length > 0 ) {
		return "replacementConflict";
	}
	const latestAnnotatedIds   = new Set( [
		...annotatedRecordIds,
		...recordIdsWithReviewData( savedReview, datasetId ),
	] );
	const latestUnmatchedCount = unmatchedAnnotatedRecordCount(
		latestAnnotatedIds,
		expected.records,
		expected.dataset.recordId,
		snapshot.records,
		snapshot.dataset.recordId
	);
	if ( latestUnmatchedCount !== previewUnmatchedCount ) {
		return "replacementImpactChanged";
	}
	return null;
}
