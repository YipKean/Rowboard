import assert from "node:assert/strict";
import { test } from "node:test";
import type {
	DatasetPage,
	DatasetReadRequest,
	DatasetRecord,
	DatasetSession,
} from "@/lib/datasets/contracts";
import { savingSession } from "@/features/sources/savingSession";

const pages: Record<string, DatasetPage> = {
	first: { records: [ { id: "a" }, { id: "b" } ], nextCursor: "after-b" },
	"after-b": { records: [ { id: "c" } ], nextCursor: null },
};

function source(): DatasetSession {
	return { read: async ( request ) => pages[ request.cursor ?? "first" ] };
}

function request( change: Partial<DatasetReadRequest> = {} ): DatasetReadRequest {
	return { limit: 2, cursor: null, filters: [], ...change };
}

function recorder() {
	const saves: { ids: string[]; after: string | null }[] = [];
	const save                                             = async ( page: readonly DatasetRecord[], after: string | null ) => {
		saves.push( { ids: page.map( ( record ) => String( record.id ) ), after } );
	};
	return { saves, save };
}

test( "unfiltered pages are saved, older ones after the record their cursor continued from", async () => {
	const { saves, save } = recorder();
	const session         = savingSession( source(), "id", save );
	const signal          = new AbortController().signal;
	await session.read( request(), signal );
	await session.read( request( { cursor: "after-b" } ), signal );
	assert.deepEqual( saves, [
		{ ids: [ "a", "b" ], after: null },
		{ ids: [ "c" ], after: "b" },
	] );
} );

test( "filtered or sorted reads are not saved, and an older page with an unknown cursor is not placed", async () => {
	const { saves, save } = recorder();
	const session         = savingSession( source(), "id", save );
	const signal          = new AbortController().signal;
	await session.read( request( { filters: [ { fieldId: "app", operator: "equals", value: "x" } ] } ), signal );
	await session.read( request( { sort: { fieldId: "id", direction: "ascending" } } ), signal );
	await session.read( request( { cursor: "after-b" } ), signal );
	assert.deepEqual( saves, [] );
} );

test( "a read that fails to save still returns its page", async () => {
	const session = savingSession( source(), "id", async () => {
		throw new Error( "quota" );
	} );
	const page    = await session.read( request(), new AbortController().signal );
	assert.equal( page.records.length, 2 );
} );

test( "an aborted read saves nothing", async () => {
	const { saves, save } = recorder();
	const controller      = new AbortController();
	const session         = savingSession(
		{
			read: async () => {
				controller.abort();
				return pages.first;
			},
		},
		"id",
		save
	);
	await assert.rejects( session.read( request(), controller.signal ) );
	assert.deepEqual( saves, [] );
} );
