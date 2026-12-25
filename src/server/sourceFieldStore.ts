import "server-only";
import {
	documentMapping,
	parseFieldMappingDocument,
	withDatasetMapping,
	type FieldMappingDocument,
} from "@/lib/datasets/fieldMappingDocument";
import { mergeMappings, type DiscoveredField } from "@/lib/datasets/fieldDiscovery";
import { createFileStore } from "./fileStore";

const MAX_MERGE_ATTEMPTS = 5;

function _serialize( raw: unknown ) {
	const document = parseFieldMappingDocument( raw );
	return document ? JSON.stringify( document ) : "";
}

export const sourceFieldStore = createFileStore( "source-fields.json", _serialize );

export type SourceFieldMerge =
	| { ok: true; revision: string; value: FieldMappingDocument | null }
	| { ok: false; reason: "invalid" | "conflict" };

/** Adds fields to one dataset's mapping. The stored entry wins on a shared id; repeating a call writes nothing. */
export async function mergeSourceFields(
	dir: string,
	datasetId: string,
	fields: DiscoveredField[]
): Promise<SourceFieldMerge> {
	let state = await sourceFieldStore.read( dir );
	for ( let attempt = 0; attempt < MAX_MERGE_ATTEMPTS; attempt++ ) {
		// A corrupt stored file reads as empty; the mappings are rediscovered.
		const stored  = parseFieldMappingDocument( state.value );
		const current = documentMapping( stored, datasetId );
		const merged  = mergeMappings( current, { fields } );
		if ( merged.fields.length === current.fields.length ) {
			return { ok: true, revision: state.revision, value: stored };
		}
		const next    = withDatasetMapping( stored, datasetId, merged );
		const result  = await sourceFieldStore.write( dir, state.revision, next );
		if ( result.ok ) {
			return { ok: true, revision: result.revision, value: next };
		}
		if ( result.reason !== "conflict" ) {
			return { ok: false, reason: "invalid" };
		}
		state         = { revision: result.revision, value: result.value };
	}
	return { ok: false, reason: "conflict" };
}
