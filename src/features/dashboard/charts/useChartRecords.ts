"use client";
import type { ReadNeed } from "./chartDemand";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DatasetReadError, type DatasetBinding, type DatasetSession } from "@/lib/datasets/contracts";
import { readChartRecords, type ChartRead } from "./readChartRecords";

export type ChartReadState =
	| { status: "loading" }
	| ( { status: "ready"; savedAt?: string; stale?: boolean } & ChartRead )
	| { status: "unavailable"; reason: "connection-required" | "read-failed" | "dataset-missing" };

type ReadIdentity = { key: string; binding: DatasetBinding };

type Entry = ReadIdentity & {
	controller: AbortController;
	session: DatasetSession | null;
	read?: ChartRead;
	busy?: boolean;
	background?: boolean;
	retry?: boolean;
};

function stopEntry( entry: Entry | undefined ) {
	entry?.controller.abort();
	entry?.session?.close?.();
}

// A single entry owns each dataset, including a replacement being built beside its last good read.
export function useChartRecords(
	bindings: ReadonlyMap<string, DatasetBinding>,
	demand: ReadonlyMap<string, ReadNeed[]>,
	intervals: ReadonlyMap<string, number>
) {
	const [ results, setResults ] = useState<Record<string, ReadIdentity & { state: ChartReadState }>>( {} );
	const entries                 = useRef( new Map<string, Entry>() );
	const wantedKey               = JSON.stringify( [ ...demand ] );
	const wanted                  = useMemo( () => new Map<string, ReadNeed[]>( JSON.parse( wantedKey ) ), [ wantedKey ] );

	const start = useCallback(
		( datasetId: string, binding: DatasetBinding, needs: ReadNeed[], background = false ) => {
			const prior      = entries.current.get( datasetId );
			const key        = JSON.stringify( needs );
			const same       = prior?.binding === binding && prior.key === key;
			if ( same && prior.busy ) {
				return;
			}
			const previous   = same ? prior.read : undefined;
			stopEntry( prior );
			const controller = new AbortController();

			const entry: Entry = {
				key,
				binding,
				controller,
				session: null,
				read: previous,
				background,
				retry: same && prior.retry,
			};
			const setState     = ( state: ChartReadState ) =>
				setResults( ( previous ) => ( { ...previous, [ datasetId ]: { key, binding, state } } ) );
			entries.current.set( datasetId, entry );
			if ( !binding.createSession ) {
				setState( { status: "unavailable", reason: "connection-required" } );
				return;
			}
			entry.busy         = true;
			if ( !previous && !background ) {
				setState( { status: "loading" } );
			}
			const fail         = ( error: unknown ) => {
				if ( controller.signal.aborted ) {
					return;
				}
				entry.busy  = false;
				if ( error instanceof DatasetReadError && error.code.startsWith( "authentication" ) ) {
					entry.read  = undefined;
					entry.retry = false;
					binding.onAuthenticationRejected?.();
					setState( { status: "unavailable", reason: "connection-required" } );
					return;
				}
				entry.retry = true;
				binding.onReadFailure?.();
				setState(
					previous
						? { status: "ready", ...previous, stale: true, savedAt: binding.savedAt }
						: { status: "unavailable", reason: "read-failed" }
				);
			};
			try {
				entry.session = binding.createSession();
			} catch ( error ) {
				fail( error );
				return;
			}
			readChartRecords(
				entry.session,
				binding.dataset,
				controller.signal,
				needs,
				undefined,
				background ? previous : undefined
			)
				.then( ( read ) => {
					if ( controller.signal.aborted ) {
						return;
					}
					const stalled = read.extent.stop === "stalled";
					const scoped  = needs.some( ( need ) => need.scope );
					if (
						( stalled && ( previous || scoped ) ) ||
						( background &&
							previous &&
							read.extent.sourcePartial &&
							!previous.extent.sourcePartial )
					) {
						fail( new Error( "Incomplete refresh" ) );
						return;
					}
					entry.read    = read;
					entry.retry   = false;
					if ( stalled ) {
						binding.onReadFailure?.();
					} else {
						binding.onReadSuccess?.();
					}
					setState( { status: "ready", ...read, savedAt: binding.savedAt } );
				}, fail )
				.finally( () => {
					entry.busy    = false;
					entry.session?.close?.();
					entry.session = null;
				} );
		},
		[]
	);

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
				start( datasetId, binding, bound );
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

	const scheduleKey = JSON.stringify( [ ...intervals ] );
	useEffect( () => {
		const timers: ReturnType<typeof setInterval>[] = [];
		const scheduled                                = new Map<string, number>( JSON.parse( scheduleKey ) );
		const cancelBackground                         = ( entry: Entry ) => {
			if ( entry.background && entry.busy ) {
				entry.controller.abort();
				entry.busy = false;
			}
		};
		function sync() {
			for ( const timer of timers.splice( 0 ) ) {
				clearInterval( timer );
			}
			for ( const [ id, needs ] of wanted ) {
				const entry   = entries.current.get( id );
				const seconds = scheduled.get( id );
				if ( !entry || !entry.binding.dataset.capabilities.refresh || entry.binding.savedAt ) {
					continue;
				}
				if ( !seconds || document.hidden || !navigator.onLine ) {
					cancelBackground( entry );
					continue;
				}
				timers.push(
					setInterval( () => {
						const current = entries.current.get( id );
						if (
							( current?.read || current?.retry ) &&
							!current.busy &&
							!document.hidden &&
							navigator.onLine
						) {
							start( id, current.binding, needs, true );
						}
					}, seconds * 1000 )
				);
			}
		}
		sync();
		document.addEventListener( "visibilitychange", sync );
		window.addEventListener( "online", sync );
		window.addEventListener( "offline", sync );
		return () => {
			timers.forEach( clearInterval );
			document.removeEventListener( "visibilitychange", sync );
			window.removeEventListener( "online", sync );
			window.removeEventListener( "offline", sync );
		};
	}, [ scheduleKey, wanted, bindings, start ] );

	const reload = useCallback(
		( datasetId: string ) => {
			const binding = bindings.get( datasetId );
			const needs   = demand.get( datasetId );
			if ( binding && needs ) {
				start( datasetId, binding, needs );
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
