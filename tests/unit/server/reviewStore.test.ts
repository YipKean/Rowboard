import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { cookieFor, tempDataDir } from "../../support/serverSession";
import { fileDocuments } from "@/server/fileStore";
import { documentRoute } from "@/server/documentRoute";
import { reviewStore } from "@/server/reviewStore";

const review = {
	version: 1,
	revision: 3,
	lookups: [ { id: "lookup-a", name: "Category", values: [ "Food" ] } ],
	fields: [],
	annotations: {},
	dismissals: {},
	recordStatuses: {},
};

test( "review data with the review shape is saved; anything else is refused", async ( context ) => {
	const dir   = await mkdtemp( path.join( tmpdir(), "review-" ) );
	context.after( () => rm( dir, { recursive: true, force: true } ) );
	const first = await reviewStore.write( fileDocuments( dir ), "", review );
	assert.ok( first.ok );
	for ( const raw of [
		null,
		[],
		{ ...review, version: 2 },
		{ ...review, revision: "3" },
		{ ...review, revision: -1 },
		{ ...review, lookups: [ null ] },
		{
			...review,
			fields: [
				{
					id: "review-a",
					datasetId: "notes",
					label: "Category",
					type: "lookup",
					lookupId: "missing",
				},
			],
		},
		{ ...review, annotations: { bad: "entry" } },
		{ ...review, extra: true },
		{ ...review, fields: {} },
		{ ...review, annotations: [] },
		{ ...review, recordStatuses: [] },
	] ) {
		assert.deepEqual( await reviewStore.write( fileDocuments( dir ), first.revision, raw ), {
			ok: false,
			reason: "invalid",
		} );
	}
	assert.deepEqual( JSON.parse( await readFile( path.join( dir, "review.json" ), "utf8" ) ), review );
	assert.deepEqual( await reviewStore.read( fileDocuments( dir ) ), { revision: first.revision, value: review } );
} );

test( "the shared route counts streamed UTF-8 bytes and cancels oversized bodies", async ( context ) => {
	const cookie    = await cookieFor( await tempDataDir( context ), "editor" );
	const body      = JSON.stringify( { baseRevision: "", review: "\u732b" } );
	const bytes     = new TextEncoder().encode( body );
	const makeRoute = ( maxBytes: number ) =>
		documentRoute(
			{ read: reviewStore.read, write: async () => ( { ok: true, revision: "r1" } ) },
			{ key: "review", label: "Review", maxBytes }
		);
	const request   = ( body: BodyInit ) =>
		new Request( "http://localhost/api/review", {
			method: "PUT",
			body,
			headers: { "content-type": "application/json", cookie },
			duplex: "half",
		} as RequestInit );
	let cancelled   = false;
	const stream    = new ReadableStream( {
		start( controller ) {
			controller.enqueue( bytes );
		},
		cancel() {
			cancelled = true;
		},
	} );
	assert.equal( ( await makeRoute( bytes.length - 1 ).PUT( request( stream ) ) ).status, 413 );
	assert.ok( cancelled );
	assert.equal( ( await makeRoute( bytes.length ).PUT( request( body ) ) ).status, 200 );
} );
