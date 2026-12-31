"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DatasetBinding, DatasetRecord } from "@/lib/datasets/contracts";
import { snapshotSession } from "@/lib/datasets/snapshotSession";
import { nextExpiry, retentionHours, unexpiredRecords, type SavedDataset } from "./liveRecordCache";
import {
	forgetSource,
	readSavedDatasets,
	saveLivePage,
	savedRetentionHours,
	storeRetentionHours,
} from "./liveRecordStorage";
import type { SavePage } from "./savingSession";

export type SavedLiveRecords = {
	hours: number;
	setHours: ( hours: number ) => void;
	saverFor: ( sourceId: string, datasetId: string, recordIdField: string ) => SavePage;
	forget: ( sourceId: string ) => void;
	// Replaces a binding that has no connection with one that reads this device's saved records, when there are any.
	withSavedRecords: ( binding: DatasetBinding ) => DatasetBinding;
};

// setTimeout runs at once for delays above about 24.8 days.
const MAX_TIMER_MS = 2_147_483_647;

/** Live records saved on this device: loaded once, dropped when they expire or the source rejects its token. */
export function useSavedLiveRecords( zone: string ): SavedLiveRecords {
	// Null until read from storage, so a first load cannot expire records by the default.
	const [ hours, setHoursState ] = useState<number | null>( null );
	const [ saved, setSaved ]      = useState<ReadonlyMap<string, SavedDataset>>( new Map() );
	const [ loadCount, setLoads ]  = useState( 0 );
	const rejected                 = useRef( new Map<string, number>() );

	useEffect( () => {
		let active    = true;
		// Stored hours first: another tab may have changed them since this one read them.
		const current = savedRetentionHours() ?? hours ?? retentionHours( undefined );
		const before  = new Map( rejected.current );
		readSavedDatasets( current )
			.then( ( datasets ) => {
				if ( active ) {
					setHoursState( current );
					const kept = datasets.filter(
						( { sourceId } ) => before.get( sourceId ) === rejected.current.get( sourceId )
					);
					setSaved( new Map( kept.map( ( entry ) => [ entry.datasetId, entry ] ) ) );
				}
			} )
			.catch( () => {
				// The store could not be read: still stop showing what has expired.
				if ( active ) {
					setHoursState( current );
					setSaved( ( previous ) => _unexpired( previous, current, Date.now() ) );
				}
			} );
		return () => {
			active = false;
		};
	}, [ hours, loadCount ] );

	useEffect( () => {
		if ( hours === null ) {
			return;
		}
		const expiries = [ ...saved.values() ]
			.map( ( entry ) => nextExpiry( entry.records, hours ) )
			.filter( ( time ): time is number => time !== null );
		if ( expiries.length === 0 ) {
			return;
		}
		const delay    = Math.min( MAX_TIMER_MS, Math.max( 0, Math.min( ...expiries ) - Date.now() ) );
		const timer    = setTimeout( () => setLoads( ( count ) => count + 1 ), delay );
		return () => clearTimeout( timer );
	}, [ hours, saved ] );

	const setHours = useCallback( ( next: number ) => {
		storeRetentionHours( next );
		setHoursState( retentionHours( next ) );
	}, [] );

	const saverFor = useCallback(
		( sourceId: string, datasetId: string, recordIdField: string ): SavePage =>
			( records, after, readAt ) =>
				saveLivePage( { sourceId, datasetId, recordIdField, records, after, readAt } ),
		[]
	);

	const forget = useCallback( ( sourceId: string ) => {
		rejected.current.set( sourceId, ( rejected.current.get( sourceId ) ?? 0 ) + 1 );
		setSaved( ( previous ) => {
			const next = new Map( [ ...previous ].filter( ( [ , entry ] ) => entry.sourceId !== sourceId ) );
			return next.size === previous.size ? previous : next;
		} );
		void forgetSource( sourceId ).catch( () => {} );
	}, [] );

	const withSavedRecords = useCallback(
		( binding: DatasetBinding ) => {
			const entry = saved.get( binding.dataset.id );
			if ( binding.createSession || !entry || entry.sourceId !== binding.sourceId ) {
				return binding;
			}
			return _savedBinding(
				binding,
				entry.records.map( ( item ) => item.record ),
				_newest( entry ),
				zone
			);
		},
		[ saved, zone ]
	);

	return useMemo(
		() => ( { hours: hours ?? retentionHours( undefined ), setHours, saverFor, forget, withSavedRecords } ),
		[ hours, setHours, saverFor, forget, withSavedRecords ]
	);
}

function _unexpired( saved: ReadonlyMap<string, SavedDataset>, hours: number, now: number ) {
	const kept = [ ...saved.values() ]
		.map( ( entry ) => ( { ...entry, records: unexpiredRecords( entry.records, hours, now ) } ) )
		.filter( ( entry ) => entry.records.length > 0 );
	return new Map( kept.map( ( entry ) => [ entry.datasetId, entry ] ) );
}

function _newest( entry: SavedDataset ) {
	return new Date( Math.max( ...entry.records.map( ( item ) => item.savedAt ) ) ).toISOString();
}

function _savedBinding(
	binding: DatasetBinding,
	records: DatasetRecord[],
	savedAt: string,
	zone: string
): DatasetBinding {
	// Saved records are one fixed page: nothing to refresh and no older page to ask for.
	const dataset = {
		...binding.dataset,
		capabilities: { ...binding.dataset.capabilities, pagination: false, refresh: false },
	};
	return {
		...binding,
		dataset,
		savedAt,
		createSession: () => {
			const session = snapshotSession( dataset, records, zone );
			return {
				...session,
				read: async ( request, signal ) => ( {
					...( await session.read( request, signal ) ),
					partial: true,
					fetchedAt: savedAt,
				} ),
			};
		},
	};
}
