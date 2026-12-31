"use client";
import type { ReadBound } from "@/lib/dashboard/orderedRead";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	DatasetReadError,
	MAX_IMPORT_RECORDS,
	type DatasetBinding,
	type DatasetSession,
} from "@/lib/datasets/contracts";
import { readChartRecords, type ChartRead } from "./readChartRecords";

export type ChartReadState =
	| { status: "loading" }
	| ( { status: "ready"; savedAt?: string } & ChartRead )
	| { status: "unavailable"; reason: "connection-required" | "read-failed" | "dataset-missing" };

type ReadIdentity = { key: string; binding: DatasetBinding };

type Entry = ReadIdentity & { controller: AbortController; session: DatasetSession | null };

function stopEntry( entry: Entry | undefined ) {
	entry?.controller.abort();
	entry?.session?.close?.();
}

// Reads each wanted dataset once and shares the result. There is no timer:
// a dataset is read when it becomes wanted, when its binding changes (a
// connection) and when reload() is called. Everything aborts on unmount.
export function useChartRecords(
	bindings: ReadonlyMap<string, DatasetBinding>,
	demand: ReadonlyMap<string, ReadBound | undefined>
) {
	const [ results, setResults ] = useState<Record<string, ReadIdentity & { state: ChartReadState }>>( {} );
	const entries                 = useRef( new Map<string, Entry>() );
	const wantedKey               = JSON.stringify( [ ...demand ] );
	const wanted                  = useMemo( () => new Map<string, ReadBound | null>( JSON.parse( wantedKey ) ), [ wantedKey ] );

	const start = useCallback( ( datasetId: string, binding: DatasetBinding, bound?: ReadBound ) => {
		stopEntry( entries.current.get( datasetId ) );
		const controller   = new AbortController();
		const key          = JSON.stringify( bound ?? null );
		const entry: Entry = { key, binding, controller, session: null };
		const setState     = ( state: ChartReadState ) =>
			setResults( ( previous ) => ( { ...previous, [ datasetId ]: { key, binding, state } } ) );
		entries.current.set( datasetId, entry );
		if ( !binding.createSession ) {
			setState( { status: "unavailable", reason: "connection-required" } );
			return;
		}
		setState( { status: "loading" } );
		const fail         = ( error: unknown ) => {
			if ( controller.signal.aborted ) {
				return;
			}
			if ( error instanceof DatasetReadError && error.code === "authentication-rejected" ) {
				binding.onAuthenticationRejected?.();
				setState( { status: "unavailable", reason: "connection-required" } );
				return;
			}
			binding.onReadFailure?.();
			setState( { status: "unavailable", reason: "read-failed" } );
		};
		try {
			entry.session = binding.createSession();
		} catch ( error ) {
			fail( error );
			return;
		}
		readChartRecords( entry.session, binding.dataset, controller.signal, MAX_IMPORT_RECORDS, bound )
			.then( ( read ) => {
				if ( controller.signal.aborted ) {
					return;
				}
				if ( read.extent.stop === "stalled" ) {
					binding.onReadFailure?.();
				} else {
					binding.onReadSuccess?.();
				}
				setState( { status: "ready", ...read, savedAt: binding.savedAt } );
			}, fail )
			.finally( () => entry.session?.close?.() );
	}, [] );

	useEffect( () => {
		for ( const [ datasetId, entry ] of entries.current ) {
			if ( !wanted.has( datasetId ) || !bindings.has( datasetId ) ) {
				stopEntry( entry );
				entries.current.delete( datasetId );
				setResults( ( previous ) => {
					const rest = { ...previous };
					delete rest[ datasetId ];
					return rest;
				} );
			}
		}
		for ( const [ datasetId, bound ] of wanted ) {
			const binding = bindings.get( datasetId );
			const entry   = entries.current.get( datasetId );
			if ( binding && ( entry?.binding !== binding || entry.key !== JSON.stringify( bound ) ) ) {
				start( datasetId, binding, bound ?? undefined );
			}
		}
	}, [ wanted, bindings, start ] );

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
				start( datasetId, binding, demand.get( datasetId ) );
			}
		},
		[ bindings, start, demand ]
	);

	// The first render with new demand must never expose the old read or its coverage.
	const states = useMemo( () => {
		const current: Record<string, ChartReadState> = {};
		for ( const [ datasetId, bound ] of wanted ) {
			const binding = bindings.get( datasetId );
			const result  = results[ datasetId ];
			if ( !binding ) {
				current[ datasetId ] = { status: "unavailable", reason: "dataset-missing" };
			} else if ( result?.binding === binding && result.key === JSON.stringify( bound ) ) {
				current[ datasetId ] = result.state;
			} else {
				current[ datasetId ] = { status: "loading" };
			}
		}
		return current;
	}, [ bindings, results, wanted ] );

	return { states, reload };
}
