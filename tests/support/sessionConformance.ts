import assert from "node:assert/strict";
import {
	isDatasetDefinition,
	isDatasetPage,
	isDatasetRecord,
	type DatasetDefinition,
	type DatasetSession,
} from "../../src/lib/datasets/contracts";

export async function assertPagedSession( dataset: DatasetDefinition, openSession: () => DatasetSession ) {
	assert.ok( isDatasetDefinition( dataset ) );
	assert.equal( dataset.capabilities.pagination, true );
	assert.equal( dataset.capabilities.details, true );
	const session = openSession();
	const query   = { limit: 1, cursor: null, filters: [] };
	const signal  = new AbortController().signal;
	try {
		const first  = await session.read( query, signal );
		assert.ok( isDatasetPage( first, dataset ) );
		assert.equal( first.records.length, 1 );
		assert.ok( first.nextCursor );
		const second = await session.read( { ...query, cursor: first.nextCursor }, signal );
		assert.ok( isDatasetPage( second, dataset ) );
		assert.equal( second.records.length, 1 );
		const id     = first.records[ 0 ][ dataset.recordId ];
		assert.notEqual( second.records[ 0 ][ dataset.recordId ], id );
		assert.ok( session.readDetail );
		const detail = await session.readDetail( String( id ), signal );
		assert.ok( isDatasetRecord( detail, dataset ) );
		assert.equal( detail[ dataset.recordId ], id );
		await assert.rejects(
			session.read(
				{ ...query, filters: [ { fieldId: dataset.recordId, operator: "greaterThan", value: "1" } ] },
				signal
			),
			{ code: "unsupported-query" }
		);
		await assert.rejects(
			session.read( { ...query, sort: { fieldId: dataset.recordId, direction: "ascending" } }, signal ),
			{ code: "unsupported-query" }
		);
		await assert.rejects( session.read( query, AbortSignal.abort() ), { name: "AbortError" } );
		await assert.rejects( session.readDetail( "missing", signal ), { code: "missing-record" } );
	} finally {
		session.close?.();
	}
}
