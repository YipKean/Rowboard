import type {
	DatasetFilter,
	DatasetPage,
	DatasetRecord,
	DatasetSession,
	SourceProvider,
} from "@/lib/datasets/contracts";
import { checkDatasetRequest, DatasetReadError } from "@/lib/datasets/contracts";
import type { FormatDesk } from "@/lib/messageFormats/recentMessages";
import { spendingRecords, spendingSchema } from "./spendingDemo";

const demoRecords: DatasetRecord[] = [
	{
		id: "field-note-001",
		name: "North loop inspection",
		region: "North",
		status: "Ready",
		updatedAt: "2026-09-28T09:15:00.000Z",
		notes: "Three access points checked; all labels are readable.",
	},
	{
		id: "field-note-002",
		name: "Market street survey",
		region: "Central",
		status: "Review",
		updatedAt: "2026-09-27T15:40:00.000Z",
		notes: "Two entries need a second reading before publication.",
	},
	{
		id: "field-note-003",
		name: "Harbour wayfinding",
		region: "West",
		status: "Ready",
		updatedAt: "2026-09-26T11:05:00.000Z",
		notes: "Directional markers match the current route map.",
	},
	{
		id: "field-note-004",
		name: "Cedar park inventory",
		region: "North",
		status: "Blocked",
		updatedAt: "2026-09-25T13:20:00.000Z",
		notes: "Awaiting a replacement part for the final cabinet.",
	},
	{
		id: "field-note-005",
		name: "Museum quarter count",
		region: "Central",
		status: "Ready",
		updatedAt: "2026-09-24T08:45:00.000Z",
		notes: "The morning count is complete and reconciled.",
	},
	{
		id: "field-note-006",
		name: "Orchard lane audit",
		region: "East",
		status: "Review",
		updatedAt: "2026-09-23T17:10:00.000Z",
		notes: "Check the older sign style against the approved guide.",
	},
	{
		id: "field-note-007",
		name: "South quay survey",
		region: "South",
		status: "Ready",
		updatedAt: "2026-09-22T10:30:00.000Z",
		notes: "No exceptions recorded in the loading zone.",
	},
	{
		id: "field-note-008",
		name: "Lakeside route check",
		region: "East",
		status: "Ready",
		updatedAt: "2026-09-21T14:25:00.000Z",
		notes: "The route is accessible after the recent maintenance work.",
	},
	{
		id: "field-note-009",
		name: "Old town register",
		region: "West",
		status: "Blocked",
		updatedAt: "2026-09-20T09:05:00.000Z",
		notes: "The source sheet has one missing reference number.",
	},
	{
		id: "field-note-010",
		name: "Garden district walk",
		region: "South",
		status: "Review",
		updatedAt: "2026-09-19T16:55:00.000Z",
		notes: "Compare the new photos with last season's baseline.",
	},
	{
		id: "field-note-011",
		name: "Rail bridge markers",
		region: "North",
		status: "Ready",
		updatedAt: "2026-09-18T12:35:00.000Z",
		notes: "Markers are visible from both approaches.",
	},
	{
		id: "field-note-012",
		name: "Riverbend access log",
		region: "Central",
		status: "Ready",
		updatedAt: "2026-09-17T07:50:00.000Z",
		notes: "Entry times are complete for the demonstration period.",
	},
];

export const demoSchema = {
	label: "Field notes (demo)",
	description: "A synthetic unrelated dataset used to demonstrate reusable tables.",
	recordId: "id",
	fields: [
		{ id: "id", label: "Record ID", type: "text" as const },
		{ id: "name", label: "Name", type: "text" as const },
		{ id: "region", label: "Region", type: "text" as const },
		{ id: "status", label: "Status", type: "text" as const },
		{ id: "updatedAt", label: "Updated", type: "date" as const },
		{ id: "notes", label: "Notes", type: "text" as const },
	],
	capabilities: {
		filters: { region: [ "contains" as const ], status: [ "equals" as const ] },
		sorting: [],
		details: true,
		pagination: true,
		refresh: true,
	},
};

function matches( record: DatasetRecord, filter: DatasetFilter ) {
	const value  = String( record[ filter.fieldId ] ?? "" ).toLocaleLowerCase();
	const wanted = filter.value.trim().toLocaleLowerCase();
	if ( !wanted ) {
		return true;
	}
	if ( filter.operator === "equals" ) {
		return value === wanted;
	}
	if ( filter.operator === "contains" ) {
		return value.includes( wanted );
	}
	return true;
}

function filtered( records: DatasetRecord[], filters: DatasetFilter[] ) {
	return records.filter( ( record ) => filters.every( ( filter ) => matches( record, filter ) ) );
}

function _session(
	schema: typeof demoSchema | typeof spendingSchema,
	records: () => DatasetRecord[]
): DatasetSession {
	return {
		async read( request, signal ) {
			signal.throwIfAborted();
			checkDatasetRequest( request, schema.capabilities );
			const source                = filtered( records(), request.filters );
			const start                 = request.cursor ? Number( request.cursor ) : 0;
			if ( !Number.isSafeInteger( start ) || start < 0 ) {
				throw new DatasetReadError( "unsupported-query", "The demo cursor is invalid." );
			}
			const items                 = source.slice( start, start + request.limit );
			const next                  = start + items.length < source.length ? String( start + items.length ) : null;
			const response: DatasetPage = {
				records: items,
				nextCursor: next,
				fetchedAt: new Date().toISOString(),
			};
			return response;
		},
		async readDetail( recordId, signal ) {
			signal.throwIfAborted();
			const record = records().find( ( item ) => item.id === recordId );
			if ( !record ) {
				throw new DatasetReadError( "missing-record", "Demo record is no longer available." );
			}
			return record;
		},
	};
}

export function createDemoSession() {
	return _session( demoSchema, () => demoRecords );
}

export const demoProvider = {
	authentication: "none",
	datasets: { "field-notes": { definition: demoSchema, createSession: createDemoSession } },
} satisfies SourceProvider;

/** The spending records that only a public demo has, with the payments that the formats on `desk` read. */
export function createSpendingProvider( desk?: FormatDesk ) {
	return {
		authentication: "none",
		datasets: {
			spending: {
				definition: spendingSchema,
				createSession: () => _session( spendingSchema, () => spendingRecords( desk ) ),
			},
		},
	} satisfies SourceProvider;
}
