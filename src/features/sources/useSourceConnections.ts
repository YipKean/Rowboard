"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import type {
	DatasetAdapter,
	DatasetBinding,
	SourceConnections,
	SourceStatus,
} from "@/lib/datasets/contracts";
import { discoveringSession } from "./discoveringSession";
import { savingSession } from "./savingSession";
import type { SavedLiveRecords } from "./useSavedLiveRecords";
import type { FieldObserver } from "./useSourceFieldDiscovery";

type SavedRecords = Pick<SavedLiveRecords, "saverFor" | "forget" | "withSavedRecords">;

type SourceState = { id: string; label: string; status: SourceStatus; bindings: DatasetBinding[] };

function initialSources( adapters: readonly DatasetAdapter[] ) {
	const sources = new Map<string, SourceState>();
	for ( const adapter of adapters ) {
		const { sourceId, sourceLabel, dataset, authentication } = adapter;
		const source: SourceState                                = sources.get( sourceId ) ?? {
			id: sourceId,
			label: sourceLabel || dataset.label,
			status: authentication === "none" ? "not-required" : "disconnected",
			bindings: [],
		};
		source.bindings.push( {
			sourceId,
			dataset,
			authentication,
			createSession: authentication === "none" ? () => adapter.createSession( "" ) : undefined,
		} );
		sources.set( sourceId, source );
	}
	return sources;
}

function sessionFor(
	adapter: DatasetAdapter,
	credential: string,
	observer?: FieldObserver,
	saved?: SavedRecords
) {
	const session               = adapter.createSession( credential );
	const discovered            =
		observer && adapter.discoversFields
			? discoveringSession( session, adapter.dataset.id, observer )
			: session;
	if ( !saved ) {
		return discovered;
	}
	const { sourceId, dataset } = adapter;
	return savingSession(
		discovered,
		dataset.recordId,
		saved.saverFor( sourceId, dataset.id, dataset.recordId )
	);
}

export function useSourceConnections(
	adapters: readonly DatasetAdapter[],
	observer?: FieldObserver,
	saved?: SavedRecords
): SourceConnections {
	const initial               = useMemo( () => initialSources( adapters ), [ adapters ] );
	const [ states, setStates ] = useState( initial );
	// The bindings of each source's latest connection, so a late rejection from an earlier one deletes nothing.
	const latest                = useRef( new Map<string, readonly DatasetBinding[]>() );

	const connect = useCallback(
		( sourceId: string, input: string ) => {
			const credential                 = input.trim();
			const source                     = initial.get( sourceId );
			if ( !credential || !source || source.status === "not-required" ) {
				return;
			}
			const bindings: DatasetBinding[] = adapters
				.filter( ( adapter ) => adapter.sourceId === sourceId )
				.map( ( adapter ) => ( {
					sourceId,
					dataset: adapter.dataset,
					authentication: adapter.authentication,
					createSession: () => sessionFor( adapter, credential, observer, saved ),
					onReadSuccess: () => {
						setStates( ( previous ) => {
							const active = previous.get( sourceId );
							if (
								active?.bindings !== bindings ||
								( active.status !== "connecting" && active.status !== "error" )
							) {
								return previous;
							}
							return new Map( previous ).set( sourceId, { ...active, status: "ready" } );
						} );
					},
					onReadFailure: () => {
						setStates( ( previous ) => {
							const active = previous.get( sourceId );
							return active?.bindings === bindings && active.status === "connecting"
								? new Map( previous ).set( sourceId, { ...active, status: "error" } )
								: previous;
						} );
					},
					onAuthenticationRejected: () => {
						if ( latest.current.get( sourceId ) === bindings ) {
							saved?.forget( sourceId );
						}
						setStates( ( previous ) =>
							previous.get( sourceId )?.bindings === bindings
								? new Map( previous ).set( sourceId, { ...source, status: "rejected" } )
								: previous
						);
					},
				} ) );
			latest.current.set( sourceId, bindings );
			setStates( ( previous ) =>
				new Map( previous ).set( sourceId, { ...source, status: "connecting", bindings } )
			);
		},
		[ adapters, initial, observer, saved ]
	);

	const disconnect = useCallback(
		( sourceId: string ) => {
			const source = initial.get( sourceId );
			if ( source?.status === "disconnected" ) {
				setStates( ( previous ) => new Map( previous ).set( sourceId, source ) );
			}
		},
		[ initial ]
	);

	return useMemo(
		() => ( {
			sources: [ ...states.values() ].map( ( { id, label, status } ) => ( { id, label, status } ) ),
			bindings: new Map(
				[ ...states.values() ].flatMap( ( { bindings } ) =>
					bindings.map(
						( binding ) =>
							[ binding.dataset.id, saved?.withSavedRecords( binding ) ?? binding ] as const
					)
				)
			),
			connect,
			disconnect,
		} ),
		[ states, connect, disconnect, saved ]
	);
}
