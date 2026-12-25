"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DatasetAdapter, DatasetDefinition, DatasetRecord } from "@/lib/datasets/contracts";
import {
	cachedEffectiveDefinition,
	conformRecord,
	EMPTY_FIELD_MAPPING,
	type FieldMapping,
} from "@/lib/datasets/fieldDiscovery";
import { documentFromMappings } from "@/lib/datasets/fieldMappingDocument";
import {
	adoptDocument,
	clearSent,
	missingFromDocument,
	observeInto,
	queueFields,
	type MappingMap,
	type PendingFields,
} from "./sourceFieldSync";
import {
	fetchSourceFields,
	cacheSourceFields,
	postSourceFields,
	SourceFieldsSignedOutError,
} from "./sourceFieldStorage";

export type FieldObserver = {
	observe: ( datasetId: string, records: DatasetRecord[] ) => void;
	conform: ( datasetId: string, record: DatasetRecord ) => DatasetRecord;
};

const NO_MAPPINGS: MappingMap = new Map();

function _limitReachedIds( mappings: MappingMap ): ReadonlySet<string> {
	return new Set( [ ...mappings ].filter( ( [ , mapping ] ) => mapping.limitReached ).map( ( [ id ] ) => id ) );
}

const wrappedAdapters = new WeakMap<
	DatasetAdapter,
	{ dataset: DatasetDefinition; adapter: DatasetAdapter }
>();

// Keeps an adapter's identity while its definition is unchanged.
function _withDefinition( adapter: DatasetAdapter, dataset: DatasetDefinition ): DatasetAdapter {
	const known   = wrappedAdapters.get( adapter );
	if ( known?.dataset === dataset ) {
		return known.adapter;
	}
	const wrapped = { ...adapter, dataset };
	wrappedAdapters.set( adapter, { dataset, adapter: wrapped } );
	return wrapped;
}

export function useSourceFieldDiscovery( adapters: readonly DatasetAdapter[] ) {
	const discovering               = useMemo( () => adapters.filter( ( adapter ) => adapter.discoversFields ), [ adapters ] );
	const [ mappings, setMappings ] = useState<MappingMap>( NO_MAPPINGS );
	const [ hydrated, setHydrated ] = useState( false );
	const mappingsRef               = useRef<MappingMap>( NO_MAPPINGS );
	const pendingRef                = useRef<PendingFields>( new Map() );
	const sendingRef                = useRef( false );
	const serverOffRef              = useRef( false );
	const discoveringRef            = useRef( discovering );

	useEffect( () => {
		discoveringRef.current = discovering;
	}, [ discovering ] );

	const publish = useCallback( ( next: MappingMap ) => {
		if ( next === mappingsRef.current ) {
			return;
		}
		mappingsRef.current = next;
		setMappings( next );
	}, [] );

	const commit = useCallback(
		( next: MappingMap, shared = false ) => {
			if ( next === mappingsRef.current ) {
				return;
			}
			publish( next );
			void cacheSourceFields( documentFromMappings( next ), shared ).then( ( cached ) => {
				if ( mappingsRef.current === next && cached ) {
					publish( adoptDocument( next, cached ) );
				}
			} );
		},
		[ publish ]
	);

	const flush = useCallback( async () => {
		if ( sendingRef.current || serverOffRef.current ) {
			return;
		}
		sendingRef.current = true;
		try {
			for ( ;; ) {
				const [ datasetId, fields ] = [ ...pendingRef.current ][ 0 ] ?? [];
				if ( !datasetId || !fields ) {
					return;
				}
				const document              = await postSourceFields( datasetId, fields );
				pendingRef.current          = clearSent( pendingRef.current, datasetId, fields );
				commit( adoptDocument( mappingsRef.current, document ), true );
			}
		} catch ( error ) {
			// Kept pending; the next observation or the online event retries. A refused session stops
			// the posts until the next read finds a session again.
			if ( error instanceof SourceFieldsSignedOutError ) {
				serverOffRef.current = true;
			}
		} finally {
			sendingRef.current = false;
		}
	}, [ commit ] );

	useEffect( () => {
		if ( discovering.length === 0 ) {
			return;
		}
		let active  = true;
		let reading = false;
		let retryTimer: number | undefined;

		async function refresh() {
			if ( reading || !active ) {
				return;
			}
			reading = true;
			window.clearTimeout( retryTimer );
			try {
				const server         = await fetchSourceFields();
				if ( !active ) {
					return;
				}
				serverOffRef.current = !server.enabled;
				if ( server.enabled ) {
					const adopted      = adoptDocument( mappingsRef.current, server.document );
					pendingRef.current = missingFromDocument( adopted, server.document );
					commit( adopted, true );
				}
			} catch {
				if ( active ) {
					retryTimer = window.setTimeout( refresh, 30_000 );
				}
			} finally {
				reading = false;
				if ( active ) {
					setHydrated( true );
					void flush();
				}
			}
		}

		async function open() {
			const cached = await cacheSourceFields();
			if ( active ) {
				publish( adoptDocument( mappingsRef.current, cached ) );
				await refresh();
			}
		}

		void open();
		window.addEventListener( "online", refresh );
		return () => {
			active = false;
			window.clearTimeout( retryTimer );
			window.removeEventListener( "online", refresh );
		};
	}, [ discovering.length, commit, flush, publish ] );

	const observer = useMemo<FieldObserver>(
		() => ( {
			observe( datasetId, records ) {
				const adapter = discoveringRef.current.find( ( item ) => item.dataset.id === datasetId );
				if ( !adapter ) {
					return;
				}
				const change  = observeInto( mappingsRef.current, datasetId, records, adapter.dataset.fields );
				if ( change.mappings === mappingsRef.current ) {
					void flush();
					return;
				}
				if ( !serverOffRef.current ) {
					pendingRef.current = queueFields( pendingRef.current, datasetId, change.added );
				}
				commit( change.mappings );
				void flush();
			},
			conform( datasetId, record ) {
				const adapter = discoveringRef.current.find( ( item ) => item.dataset.id === datasetId );
				if ( !adapter ) {
					return record;
				}
				const mapping = mappingsRef.current.get( datasetId ) ?? EMPTY_FIELD_MAPPING;
				return conformRecord( record, cachedEffectiveDefinition( adapter.dataset, mapping ) );
			},
		} ),
		[ commit, flush ]
	);

	const effective    = useMemo(
		() =>
			discovering.length === 0
				? adapters
				: adapters.map( ( adapter ) => {
						if ( !adapter.discoversFields ) {
							return adapter;
						}
						const mapping: FieldMapping = mappings.get( adapter.dataset.id ) ?? EMPTY_FIELD_MAPPING;
						return _withDefinition( adapter, cachedEffectiveDefinition( adapter.dataset, mapping ) );
					} ),
		[ adapters, discovering.length, mappings ]
	);
	const limitReached = useMemo( () => _limitReachedIds( mappings ), [ mappings ] );
	return { adapters: effective, ready: discovering.length === 0 || hydrated, observer, limitReached };
}
