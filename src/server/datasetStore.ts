import "server-only";
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { isImportedSnapshot } from "@/lib/datasets/importedSnapshot";

export type DatasetSummary = { id: string; revision: string };
export type DatasetWrite   =
	| { ok: true; revision: string }
	| { ok: false; reason: "invalid" }
	| { ok: false; reason: "conflict"; revision: string };

// Import IDs are `import-` and a UUID (or random numbers joined by dashes) from the browser.
const DATASET_ID = /^import-[A-Za-z0-9-]{1,120}$/;

export function isDatasetId( value: unknown ): value is string {
	return typeof value === "string" && DATASET_ID.test( value );
}

function _revision( text: string ) {
	return createHash( "sha256" ).update( text ).digest( "hex" ).slice( 0, 16 );
}

export function listDatasets( db: DatabaseSync ): DatasetSummary[] {
	const rows = db
		.prepare( "SELECT id, revision FROM datasets ORDER BY updated_at, id" )
		.all() as DatasetSummary[];
	return rows.map( ( { id, revision } ) => ( { id, revision } ) );
}

/** The stored JSON text and its revision, or null. The text was validated when written. */
export function readDataset( db: DatabaseSync, id: string ) {
	const row = db.prepare( "SELECT revision, snapshot FROM datasets WHERE id = ?" ).get( id ) as
		{ revision: string; snapshot: string } | undefined;
	return row ?? null;
}

/**
 * Create the dataset (`baseRevision` "") or replace it, only while its stored revision is still
 * `baseRevision`. The check is part of the single statement that writes.
 */
export function writeDataset( db: DatabaseSync, id: string, baseRevision: string, raw: unknown ): DatasetWrite {
	if ( !isImportedSnapshot( raw ) || raw.dataset.id !== id ) {
		return { ok: false, reason: "invalid" };
	}
	const text     = JSON.stringify( { version: raw.version, dataset: raw.dataset, records: raw.records } );
	const revision = _revision( text );
	const now      = new Date().toISOString();
	const written  = baseRevision
		? db
				.prepare(
					"UPDATE datasets SET revision = ?, snapshot = ?, updated_at = ? WHERE id = ? AND revision = ?"
				)
				.run( revision, text, now, id, baseRevision )
		: db
				.prepare(
					"INSERT INTO datasets ( id, revision, snapshot, updated_at ) VALUES ( ?, ?, ?, ? ) ON CONFLICT ( id ) DO NOTHING"
				)
				.run( id, revision, text, now );
	if ( written.changes ) {
		return { ok: true, revision };
	}
	const current  = db.prepare( "SELECT revision FROM datasets WHERE id = ?" ).get( id ) as
		{ revision: string } | undefined;
	return { ok: false, reason: "conflict", revision: current?.revision ?? "" };
}
