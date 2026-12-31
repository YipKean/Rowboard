import { useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useDashboardCharts } from "@/features/dashboard/charts/useDashboardCharts";
import { notificationSchema } from "@/features/notifications/notificationSchema";
import type { ReadBound } from "@/lib/dashboard/orderedRead";
import type { DatasetBinding } from "@/lib/datasets/contracts";

const dataset                                          = {
	...notificationSchema,
	id: "receipts",
	capabilities: { ...notificationSchema.capabilities, newestFirstBy: "receivedAt" },
};
const datasets                                         = [ dataset ];
const bound: ReadBound                                 = { field: "receivedAt", start: "2027-01-01", zone: "UTC", today: "2027-01-12" };
const review: Parameters<typeof useDashboardCharts>[2] = {
	lookups: [],
	fields: [],
	getReviewStatus: () => undefined,
	resolve: () => {
		throw new Error( "The synthetic chart has no review fields." );
	},
	ready: true,
	revision: 0,
};

function bindingsFor( sourceId: string ) {
	const binding: DatasetBinding = {
		dataset,
		sourceId,
		authentication: "none",
		createSession: () => ( {
			async read( { cursor }, signal ) {
				const search   = new URLSearchParams( { sourceId, cursor: cursor ?? "" } );
				const response = await fetch( "/__chart-fixture/records?" + search, { signal } );
				return response.json();
			},
		} ),
	};
	return new Map( [ [ dataset.id, binding ] ] );
}

const original    = bindingsFor( "original" );
const reconnected = bindingsFor( "reconnected" );

function ChartReadFixture() {
	const [ wide, setWide ]         = useState( false );
	const [ bindings, setBindings ] = useState( original );
	const log                       = useRef<HTMLOutputElement>( null );
	const { source }                = useDashboardCharts(
		datasets,
		bindings,
		review,
		new Map( [ [ dataset.id, wide ? undefined : bound ] ] )
	);
	const state                     = source( dataset.id );
	useLayoutEffect( () => {
		const demand = wide ? "wide" : "narrow";
		const phase  = bindings === reconnected ? "reconnected" : demand;
		const result =
			state.status === "ready"
				? [ state.status, state.extent?.stop, state.records.length ].join( ":" )
				: state.status;
		log.current?.append( phase + ":" + result + "\n" );
	} );
	return (
		<>
			<button type="button" onClick={ () => setWide( true ) }>
				Widen demand
			</button>
			<button type="button" onClick={ () => setBindings( reconnected ) }>
				Reconnect
			</button>
			<output ref={ log } data-testid="chart-commits" />
		</>
	);
}

createRoot( document.body ).render( <ChartReadFixture /> );
