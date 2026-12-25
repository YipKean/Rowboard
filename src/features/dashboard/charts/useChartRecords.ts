"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
	DatasetReadError,
	MAX_IMPORT_RECORDS,
	type DatasetBinding,
	type DatasetRecord,
	type DatasetSession,
} from "@/lib/datasets/contracts";
import { readChartRecords } from "./readChartRecords";

export type ChartReadState =
	| { status: "loading" }
	| { status: "ready"; records: DatasetRecord[]; partial: boolean; savedAt?: string }
	| { status: "unavailable"; reason: "connection-required" | "read-failed" | "dataset-missing" };

type Entry = { binding: DatasetBinding; controller: AbortController; session: DatasetSession | null };

function stopEntry( entry: Entry | undefined ) {
	entry?.controller.abort();
	entry?.session?.close?.();
}

// Reads each wanted dataset once and shares the result. There is no timer:
// a dataset is read when it becomes wanted, when its binding changes (a
// connection) and when reload() is called. Everything aborts on unmount.
export function useChartRecords(
	bindings: ReadonlyMap<string, DatasetBinding>,
	datasetIds: readonly string[]
) {
	const [ states, setStates ] = useState<Record<string, ChartReadState>>( {} );
	const entries               = useRef( new Map<string, Entry>() );
	const wantedKey             = [ ...new Set( datasetIds ) ].sort().join( "\n" );

	const setState = useCallback(
		( datasetId: string, state: ChartReadState ) =>
			setStates( ( previous ) => ( { ...previous, [ datasetId ]: state } ) ),
		[]
	);

	const start = useCallback(
		( datasetId: string, binding: DatasetBinding ) => {
			stopEntry( entries.current.get( datasetId ) );
			const controller   = new AbortController();
			const entry: Entry = { binding, controller, session: null };
			entries.current.set( datasetId, entry );
			if ( !binding.createSession ) {
				setState( datasetId, { status: "unavailable", reason: "connection-required" } );
				return;
			}
			setState( datasetId, { status: "loading" } );
			const fail         = ( error: unknown ) => {
				if ( controller.signal.aborted ) {
					return;
				}
				if ( error instanceof DatasetReadError && error.code === "authentication-rejected" ) {
					binding.onAuthenticationRejected?.();
					setState( datasetId, { status: "unavailable", reason: "connection-required" } );
					return;
				}
				binding.onReadFailure?.();
				setState( datasetId, { status: "unavailable", reason: "read-failed" } );
			};
			try {
				entry.session = binding.createSession();
			} catch ( error ) {
				fail( error );
				return;
			}
			readChartRecords( entry.session, binding.dataset, controller.signal, MAX_IMPORT_RECORDS )
				.then( ( read ) => {
					if ( controller.signal.aborted ) {
						return;
					}
					binding.onReadSuccess?.();
					setState( datasetId, { status: "ready", ...read, savedAt: binding.savedAt } );
				}, fail )
				.finally( () => entry.session?.close?.() );
		},
		[ setState ]
	);

	useEffect( () => {
		const wanted = new Set( wantedKey ? wantedKey.split( "\n" ) : [] );
		for ( const [ datasetId, entry ] of entries.current ) {
			if ( !wanted.has( datasetId ) ) {
				stopEntry( entry );
				entries.current.delete( datasetId );
				setStates( ( previous ) => {
					const rest = { ...previous };
					delete rest[ datasetId ];
					return rest;
				} );
			}
		}
		for ( const datasetId of wanted ) {
			const binding = bindings.get( datasetId );
			if ( !binding ) {
				setState( datasetId, { status: "unavailable", reason: "dataset-missing" } );
			} else if ( entries.current.get( datasetId )?.binding !== binding ) {
				start( datasetId, binding );
			}
		}
	}, [ wantedKey, bindings, start, setState ] );

	useEffect( () => {
		const active = entries.current;
		return () => {
			for ( const entry of active.values() ) {
				stopEntry( entry );
			}
			active.clear();
		};
	}, [] );

	const reload = useCallback(
		( datasetId: string ) => {
			const binding = bindings.get( datasetId );
			if ( binding ) {
				start( datasetId, binding );
			}
		},
		[ bindings, start ]
	);

	return { states, reload };
}
