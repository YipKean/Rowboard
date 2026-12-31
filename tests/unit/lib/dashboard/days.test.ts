import { snapshotSession } from "@/lib/datasets/snapshotSession";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { DatasetFilter, DatasetSort } from "@/lib/datasets/contracts";
import { dayReader, defaultZone } from "@/lib/dashboard/days";
test( "dashboard days preserve calendar labels and normalize valid instants", () => {
	const kl  = dayReader( defaultZone ),
		utc = dayReader( "UTC" ),
		ny = dayReader( "America/New_York" );
	const iso = "2026-11-30T19:00:00Z";
	for ( const value of [ iso, "2026-12-01T03:00:00+08:00", Date.parse( iso ), String( Date.parse( iso ) ) ] ) {
		assert.equal( kl( value, "epoch-ms" ), "2026-12-01" );
		assert.equal( utc( value, "epoch-ms" ), "2026-11-30" );
	}
	assert.equal( kl( String( Date.parse( iso ) ) ), undefined );
	assert.equal( ny( "2026-11-30" ), "2026-11-30" );
	for ( const bad of [ "2026-02-29", "2026-02-30T01:00:00Z", "2026-11-30T01:00:00", NaN, "" ] ) {
		assert.equal( kl( bad ), undefined );
	}
	for ( const [ day, hour ] of [
		[ "03-08", "05" ],
		[ "03-09", "04" ],
		[ "11-01", "04" ],
		[ "11-02", "05" ],
	] ) {
		const start = Date.parse( "2026-" + day + "T" + hour + ":00:00Z" );
		assert.equal( ny( start ), "2026-" + day );
		assert.notEqual( ny( start - 1 ), "2026-" + day );
	}
} );

test( "snapshot calendar filters follow the zone, exact comparisons and sort stay chronological", async () => {
	const records = [
		{ id: "1", when: "2026-12-01T04:00:00+08:00" },
		{ id: "2", when: "2026-11-30T19:00:00Z" },
	];
	async function ids( zone: string, value: string ) {
		const session = snapshotSession(
			{
				id: "test",
				label: "Test",
				recordId: "id",
				fields: [ { id: "when", type: "date", label: "When" } ],
				capabilities: {
					filters: { when: [ "equals" ] },
					sorting: [ "when" ],
					details: false,
					pagination: false,
					refresh: false,
				},
			},
			records,
			zone
		);
		const result  = await session.read(
			{
				limit: 50,
				cursor: null,
				filters: [ { fieldId: "when", operator: "equals", value } ],
				sort: { fieldId: "when", direction: "ascending" },
			},
			new AbortController().signal
		);
		return result.records.map( ( record ) => record.id );
	}
	assert.deepEqual( await ids( defaultZone, "2026-12-01" ), [ "2", "1" ] );
	assert.deepEqual( await ids( "UTC", "2026-12-01" ), [] );
	assert.deepEqual( await ids( "UTC", "2026-11-30T20:00:00Z" ), [ "1" ] );
} );

test( "snapshot date queries and both sort directions treat legacy invalid instants as missing", async () => {
	const valid   = "2026-03-02T01:00:00Z";
	const invalid = "2026-02-30T01:00:00Z";
	const session = snapshotSession(
		{
			id: "legacy",
			label: "Legacy snapshot",
			recordId: "id",
			fields: [ { id: "when", type: "date", label: "When", format: "epoch-ms" } ],
			capabilities: {
				filters: { when: [ "equals", "greaterThan", "lessThan" ] },
				sorting: [ "when" ],
				details: false,
				pagination: false,
				refresh: false,
			},
		},
		[
			{ id: "invalid", when: invalid },
			{ id: "offset", when: "2026-03-02T09:00:00+08:00" },
			{ id: "calendar", when: "2026-03-02" },
			{ id: "epoch", when: String( Date.parse( valid ) ) },
			{ id: "missing", when: null },
		],
		"UTC"
	);
	async function ids(
		direction: DatasetSort["direction"],
		value?: string,
		operator: DatasetFilter["operator"] = "equals"
	) {
		const result = await session.read(
			{
				limit: 50,
				cursor: null,
				filters: value ? [ { fieldId: "when", operator, value } ] : [],
				sort: { fieldId: "when", direction },
			},
			new AbortController().signal
		);
		return result.records.map( ( record ) => record.id );
	}

	assert.deepEqual( await ids( "ascending", valid ), [ "offset", "epoch" ] );
	assert.deepEqual( await ids( "ascending", invalid ), [] );
	assert.deepEqual( await ids( "ascending", "2026-03-02" ), [ "calendar", "offset", "epoch" ] );
	assert.deepEqual( await ids( "ascending", valid, "lessThan" ), [ "calendar" ] );
	assert.deepEqual( await ids( "ascending", "2026-03-02T00:00:00Z", "greaterThan" ), [ "offset", "epoch" ] );
	assert.deepEqual( await ids( "ascending" ), [ "calendar", "offset", "epoch", "invalid", "missing" ] );
	assert.deepEqual( await ids( "descending" ), [ "offset", "epoch", "calendar", "invalid", "missing" ] );
} );
