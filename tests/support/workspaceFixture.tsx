import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import { createRoot } from "react-dom/client";
import Dashboard from "@/features/dashboard/Dashboard";
import { writeViewConfig } from "@/features/dashboard/persistence/viewConfigStorage";
import { createDemoSession, demoProvider, demoSchema } from "@/features/demo/demoProvider";
import { createSourceCatalogue } from "@/features/sources/catalogue";
import { useSourceConnections } from "@/features/sources/useSourceConnections";
import { defaultDashboardConfig, defaultTableForDataset, tableItem } from "@/lib/dashboard/contracts";
import { DatasetReadError, type SourceProvider } from "@/lib/datasets/contracts";
import { locale, messages } from "@/lib/i18n/messages";
import "@/app/globals.css";

const tokenProvider = {
	authentication: "read-token",
	datasets: {
		notes: {
			definition: { ...demoSchema, label: "Protected notes" },
			createSession( { sourceId, credential } ) {
				if ( credential !== `token-${ sourceId }` ) {
					throw new DatasetReadError( "authentication-rejected", "Rejected test credential." );
				}
				return createDemoSession();
			},
		},
	},
} satisfies SourceProvider;

const adapters         = createSourceCatalogue( { token: tokenProvider, public: demoProvider }, [
	{
		id: "alpha",
		label: "Alpha receiver",
		providerId: "token",
		datasets: [
			{ key: "notes", datasetId: "alpha-notes" },
			{ key: "notes", datasetId: "alpha-audit" },
		],
	},
	{
		id: "beta",
		label: "Beta receiver",
		providerId: "token",
		datasets: [ { key: "notes", datasetId: "beta-notes" } ],
	},
	{ id: "demo", providerId: "public", datasets: [ { key: "field-notes", datasetId: "public-notes" } ] },
] );
const datasets         = adapters.map( ( { dataset } ) => dataset );
const titles           = [ "Alpha notes", "Alpha audit", "Beta notes", "Public notes" ];
const pseudo           = new URLSearchParams( location.search ).has( "pseudo" );
const saved            = defaultDashboardConfig( datasets );
saved.views[ 0 ].items = datasets.map( ( dataset, index ) =>
	tableItem( { ...defaultTableForDataset( dataset, `fixture-${ dataset.id }`, "full" ), title: titles[ index ] } )
);
if ( pseudo ) {
	const filtered = saved.views[ 0 ].items[ 3 ];
	if ( filtered.kind === "table" ) {
		filtered.filters = [
			{ fieldId: "region", operator: "contains", value: "North" },
			{ fieldId: "status", operator: "equals", value: "Blocked" },
		];
	}
}
if ( !localStorage.getItem( "general-data-dashboard.view-config.v1" ) ) {
	writeViewConfig( saved );
}

function pseudoMessages( value: AbstractIntlMessages ): AbstractIntlMessages {
	return Object.fromEntries(
		Object.entries( value ).map( ( [ key, child ] ) => [
			key,
			typeof child === "string" ? `［${ child } ·········］` : pseudoMessages( child ),
		] )
	);
}

function WorkspaceFixture() {
	const connections = useSourceConnections( adapters );
	return <Dashboard adapters={ adapters } connections={ connections } />;
}

createRoot( document.getElementById( "workspace" )! ).render(
	<NextIntlClientProvider locale={ locale } messages={ pseudo ? pseudoMessages( messages ) : messages }>
		<WorkspaceFixture />
	</NextIntlClientProvider>
);
