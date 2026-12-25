"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import {
	DatasetReadError,
	REMEMBERED_TOKEN,
	type DatasetAdapter,
	type DatasetBinding,
	type SourceConnections,
	type SourceCredential,
	type SourceStatus,
} from "@/lib/datasets/contracts";
import { discoveringSession } from "./discoveringSession";
import { savingSession } from "./savingSession";
import { watchingSession } from "./watchingSession";
import type { SavedLiveRecords } from "./useSavedLiveRecords";
import type { FieldObserver } from "./useSourceFieldDiscovery";

type SavedRecords = Pick<SavedLiveRecords, "saverFor" | "forget" | "withSavedRecords">;

export type LiveConnections = Omit<SourceConnections, "connect" | "remembered"> & {
	// `onTokenLost` runs when the source turns the token down or the server no longer remembers it.
	connect: ( sourceId: string, credential: SourceCredential, onTokenLost?: () => void ) => void;
	// Connects with the remembered token once the source answers. Until then the source stays as it is.
	reconnect: (
		sourceId: string,
		refused: boolean,
		onTokenLost: () => void,
		isCurrent: () => boolean
	) => Promise<void>;
};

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
	credential: SourceCredential,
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
): LiveConnections {
	const initial               = useMemo( () => initialSources( adapters ), [ adapters ] );
	const [ states, setStates ] = useState( initial );
	// The bindings of each connected source, so a late rejection from an earlier connection deletes nothing.
	const latest                = useRef( new Map<string, readonly DatasetBinding[]>() );
	const manual                = useRef( new Set<string>() );

	// Ends the connection that `bindings` belongs to. False when a newer one has replaced it.
	const _end = useCallback(
		(
			sourceId: string,
			bindings: readonly DatasetBinding[] | undefined,
			status: "disconnected" | "rejected"
		) => {
			const source = initial.get( sourceId );
			if ( !source || latest.current.get( sourceId ) !== bindings ) {
				return false;
			}
			latest.current.delete( sourceId );
			manual.current.delete( sourceId );
			setStates( ( previous ) => new Map( previous ).set( sourceId, { ...source, status } ) );
			return true;
		},
		[ initial ]
	);

	const connect = useCallback(
		( sourceId: string, input: SourceCredential, onTokenLost?: () => void ) => {
			const credential                 = typeof input === "string" ? input.trim() : input;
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
					createSession: () =>
						watchingSession( sessionFor( adapter, credential, observer, saved ), () => {
							if ( _end( sourceId, bindings, "disconnected" ) ) {
								onTokenLost?.();
							}
						} ),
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
						if ( _end( sourceId, bindings, "rejected" ) ) {
							saved?.forget( sourceId );
							onTokenLost?.();
						}
					},
				} ) );
			latest.current.set( sourceId, bindings );
			if ( credential === REMEMBERED_TOKEN ) {
				manual.current.delete( sourceId );
			} else {
				manual.current.add( sourceId );
			}
			setStates( ( previous ) =>
				new Map( previous ).set( sourceId, { ...source, status: "connecting", bindings } )
			);
		},
		[ adapters, initial, observer, saved, _end ]
	);

	const reconnect = useCallback(
		async ( sourceId: string, refused: boolean, onTokenLost: () => void, isCurrent: () => boolean ) => {
			const adapter  = adapters.find( ( item ) => item.sourceId === sourceId );
			const bindings = latest.current.get( sourceId );
			if ( !adapter || manual.current.has( sourceId ) || ( bindings && !refused ) ) {
				return;
			}
			// A different tab may have already replaced or forgotten the token named by the list.
			const refusal  = await _tokenRefusal( adapter );
			if (
				!isCurrent() ||
				latest.current.get( sourceId ) !== bindings ||
				( refusal === "unavailable" && !refused )
			) {
				return;
			}
			if ( refusal === null ) {
				connect( sourceId, REMEMBERED_TOKEN, onTokenLost );
				return;
			}
			// A failed recheck cannot undo a refusal already confirmed by the server.
			if ( refusal !== "authentication-required" && _end( sourceId, bindings, "rejected" ) ) {
				saved?.forget( sourceId );
			} else if ( bindings ) {
				_end( sourceId, bindings, "disconnected" );
			}
			onTokenLost();
		},
		[ adapters, connect, saved, _end ]
	);

	const disconnect = useCallback(
		( sourceId: string ) => {
			const source = initial.get( sourceId );
			if ( source?.status === "disconnected" ) {
				_end( sourceId, latest.current.get( sourceId ), "disconnected" );
			}
		},
		[ initial, _end ]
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
			reconnect,
			disconnect,
		} ),
		[ states, connect, reconnect, disconnect, saved ]
	);
}

/**
 * Reads one record with the remembered token: null when that works. Any other failure is
 * "unavailable", so saved records stay in place of an empty table and an error.
 */
async function _tokenRefusal( adapter: DatasetAdapter ) {
	const session = adapter.createSession( REMEMBERED_TOKEN );
	try {
		await session.read( { limit: 1, cursor: null, filters: [] }, new AbortController().signal );
		return null;
	} catch ( error ) {
		const code = error instanceof DatasetReadError ? error.code : null;
		return code === "authentication-rejected" || code === "authentication-required"
			? code
			: "unavailable";
	} finally {
		session.close?.();
	}
}
