import assert from "node:assert/strict";
import { test } from "node:test";
import { dashboardAdapters } from "@/app/sourceCatalogue";
import {
	defaultDashboardConfig,
	parseDashboardConfig,
	serializeDashboardConfig,
} from "@/lib/dashboard/contracts";
import type { SourceConnection, SourceCredential, SourceProvider } from "@/lib/datasets/contracts";
import { createSourceCatalogue } from "@/features/sources/catalogue";

test( "the built-in catalogue resolves the existing v1 dashboard dataset IDs", () => {
	const adapters = dashboardAdapters( [] );
	const datasets = adapters.map( ( { dataset } ) => dataset );
	assert.deepEqual(
		adapters.map( ( { sourceId, dataset, authentication } ) => [ sourceId, dataset.id, authentication ] ),
		[
			[ "configured-notification-receiver", "notifications", "read-token" ],
			[ "bundled-demo", "demo-field-notes", "none" ],
		]
	);

	const saved = JSON.parse( serializeDashboardConfig( defaultDashboardConfig( datasets ) ) );
	assert.deepEqual( parseDashboardConfig( saved, datasets ), saved );
	assert.deepEqual(
		saved.views[ 0 ].items.map( ( table: { datasetId: string } ) => table.datasetId ),
		[ "notifications", "demo-field-notes", "demo-field-notes" ]
	);
} );

test( "listed sources follow the built-in ones, with their own names and dataset IDs", () => {
	const adapters          = dashboardAdapters( [
		{ id: "shop", label: "Shop phone" },
		{ id: "till", label: "Till" },
	] );
	assert.deepEqual(
		adapters.map( ( { sourceId, dataset } ) => [ sourceId, dataset.id, dataset.label ] ),
		[
			[ "configured-notification-receiver", "notifications", "Notifications (live)" ],
			[ "bundled-demo", "demo-field-notes", "Field notes (demo)" ],
			[ "shop", "notifications-shop", "Shop phone" ],
			[ "till", "notifications-till", "Till" ],
		]
	);
	const [ first, , shop ] = adapters;
	assert.deepEqual( shop.dataset.fields, first.dataset.fields );
	assert.equal( shop.discoversFields, true );

	const overview = defaultDashboardConfig( adapters.map( ( { dataset } ) => dataset ) ).views[ 0 ];
	assert.deepEqual(
		overview.items.map( ( item ) => ( item.kind === "table" ? item.datasetId : item.kind ) ),
		[ "notifications", "demo-field-notes", "demo-field-notes" ]
	);
} );

test( "only sources with server-declared Received order can stop at date boundaries", () => {
	const adapters = dashboardAdapters( [ { id: "shop", label: "Shop phone" } ], undefined, [ "shop" ] );
	assert.deepEqual(
		adapters.map( ( { dataset } ) => dataset.capabilities.newestFirstBy ),
		[ undefined, undefined, "receivedAt" ]
	);
} );

const definition = {
	label: "Sample records",
	recordId: "id",
	fields: [ { id: "id", label: "ID", type: "text" as const } ],
	capabilities: { filters: {}, sorting: [], details: false, pagination: false, refresh: false },
};

test( "connections to the same provider open sessions with independent source identities", async () => {
	const contexts: { sourceId: string; credential: SourceCredential }[] = [];
	const datasets: SourceProvider["datasets"]                           = {
		records: {
			definition,
			createSession: ( context ) => {
				contexts.push( context );
				return {
					async read() {
						return { records: [ { id: context.sourceId } ], nextCursor: null };
					},
				};
			},
		},
	};
	const adapters                                                       = createSourceCatalogue(
		{
			privateSource: { authentication: "read-token", datasets },
			publicSource: { authentication: "none", datasets },
		},
		[
			{
				id: "source-a",
				providerId: "privateSource",
				datasets: [ { key: "records", datasetId: "records-a" } ],
			},
			{
				id: "source-b",
				providerId: "privateSource",
				datasets: [ { key: "records", datasetId: "records-b" } ],
			},
			{
				id: "source-c",
				providerId: "publicSource",
				datasets: [ { key: "records", datasetId: "records-c" } ],
			},
		]
	);
	const request                                                        = { filters: [], limit: 10, cursor: null };
	const pages                                                          = await Promise.all(
		adapters.map( ( adapter, index ) =>
			adapter.createSession( `token-${ index }` ).read( request, new AbortController().signal )
		)
	);

	assert.deepEqual(
		adapters.map( ( { dataset } ) => dataset.id ),
		[ "records-a", "records-b", "records-c" ]
	);
	assert.deepEqual(
		pages.map( ( { records } ) => records[ 0 ].id ),
		[ "source-a", "source-b", "source-c" ]
	);
	assert.deepEqual( contexts, [
		{ sourceId: "source-a", credential: "token-0" },
		{ sourceId: "source-b", credential: "token-1" },
		{ sourceId: "source-c", credential: "" },
	] );
} );

test( "the catalogue rejects ambiguous IDs and unknown provider registrations", () => {
	const providers: Record<string, SourceProvider> = {
		demo: {
			authentication: "none",
			datasets: {
				records: {
					definition,
					createSession: () => ( {
						async read() {
							return { records: [], nextCursor: null };
						},
					} ),
				},
			},
		},
	};
	const source: SourceConnection                  = {
		id: "first",
		providerId: "demo",
		datasets: [ { key: "records", datasetId: "first-records" } ],
	};
	assert.throws( () => createSourceCatalogue( providers, [ source, source ] ), /duplicate source ID/i );
	assert.throws(
		() => createSourceCatalogue( providers, [ source, { ...source, id: "second" } ] ),
		/duplicate dataset ID/i
	);
	assert.throws(
		() => createSourceCatalogue( providers, [ { ...source, providerId: "missing" } ] ),
		/unknown provider/i
	);
	assert.throws(
		() =>
			createSourceCatalogue( providers, [
				{ ...source, datasets: [ { key: "missing", datasetId: "first-records" } ] },
			] ),
		/unknown dataset key/i
	);
} );
