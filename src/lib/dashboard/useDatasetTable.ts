"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DatasetBinding, FilterOptions, DatasetRecord, DatasetSession } from "../datasets/contracts";
import { DatasetReadError, isDatasetPage } from "../datasets/contracts";
import { fetchLimitFor, type DashboardTableConfig } from "./contracts";

type RequestMode  = "manual" | "older" | "background";
type RefreshPause =
	| "datasetUnavailable"
	| "connectionRequired"
	| "savedRecords"
	| "noAutoRefresh"
	| "offline"
	| "hidden"
	| "viewingDetails"
	| "viewingOlder"
	| "viewingLaterPage"
	| "backgroundRefresh";

type DetailState = { value: DatasetRecord | null; error: DatasetReadError["code"] | null; loading: boolean };

const emptyDetail: DetailState = { value: null, error: null, loading: false };

export function useDatasetTable( adapter: DatasetBinding | undefined, table: DashboardTableConfig ) {
	const mounted                                        = useRef( true );
	const sessionRef                                     = useRef<DatasetSession | null>( null );
	const controller                                     = useRef<AbortController | null>( null );
	const requestMode                                    = useRef<RequestMode | null>( null );
	const detailControllers                              = useRef( new Map<string, AbortController>() );
	const requestSequence                                = useRef( 0 );
	const cursorRef                                      = useRef<string | null>( null );
	const newestPageRef                                  = useRef( true );
	const laterPageRef                                   = useRef( false );
	const recordsRef                                     = useRef<DatasetRecord[]>( [] );
	const expandedRef                                    = useRef( new Set<string>() );
	const timer                                          = useRef<ReturnType<typeof setTimeout> | null>( null );
	const lastSuccessfulAt                               = useRef<number | null>( null );
	const loadRef                                        = useRef<( mode?: RequestMode, cursor?: string | null ) => Promise<boolean | void>>(
		async () => {}
	);
	const [ options, setOptions ]                        = useState<FilterOptions>( {} );
	const [ records, setRecords ]                        = useState<DatasetRecord[]>( [] );
	const [ expanded, setExpanded ]                      = useState<Set<string>>( new Set() );
	const [ details, setDetails ]                        = useState<Record<string, DetailState>>( {} );
	const [ sourcePartial, setSourcePartial ]            = useState( false );
	const [ cursor, setCursor ]                          = useState<string | null>( null );
	const [ newestPage, setNewestPage ]                  = useState( true );
	const [ viewingLaterPage, setViewingLaterPageState ] = useState( false );
	const [ loading, setLoading ]                        = useState( false );
	const [ backgroundLoading, setBackgroundLoading ]    = useState( false );
	const [ error, setError ]                            = useState<DatasetReadError["code"] | null>( null );
	const [ refreshedAt, setRefreshedAt ]                = useState( "" );
	const [ visible, setVisible ]                        = useState( true );
	const [ online, setOnline ]                          = useState( true );
	const visibleRef                                     = useRef( true );
	const onlineRef                                      = useRef( true );

	const clearTimer = useCallback( () => {
		if ( timer.current !== null ) {
			clearTimeout( timer.current );
			timer.current = null;
		}
	}, [] );

	const abortDetails = useCallback( () => {
		for ( const active of detailControllers.current.values() ) {
			active.abort();
		}
		detailControllers.current.clear();
	}, [] );

	const clearDetail = useCallback( ( recordId: string ) => {
		detailControllers.current.get( recordId )?.abort();
		detailControllers.current.delete( recordId );
		setDetails( ( previous ) => {
			if ( !previous[ recordId ] ) {
				return previous;
			}
			const next = { ...previous };
			delete next[ recordId ];
			return next;
		} );
	}, [] );

	const resetState = useCallback(
		( clearRecords: boolean ) => {
			requestSequence.current += 1;
			controller.current?.abort();
			controller.current       = null;
			requestMode.current      = null;
			abortDetails();
			clearTimer();
			if ( clearRecords ) {
				setRecords( [] );
				setSourcePartial( false );
				setOptions( {} );
				recordsRef.current = [];
			}
			setCursor( null );
			cursorRef.current        = null;
			setNewestPage( true );
			newestPageRef.current    = true;
			setExpanded( new Set() );
			expandedRef.current      = new Set();
			setDetails( {} );
			setLoading( false );
			setBackgroundLoading( false );
			setError( null );
			setRefreshedAt( "" );
			lastSuccessfulAt.current = null;
		},
		[ abortDetails, clearTimer ]
	);

	const lock = useCallback( () => {
		resetState( true );
	}, [ resetState ] );

	const filterCapabilities = adapter?.dataset.capabilities.filters;
	const allowedFilters     = useMemo(
		() =>
			table.filters.filter( ( filter ) => {
				const supported = filterCapabilities?.[ filter.fieldId ];
				return !!supported?.includes( filter.operator );
			} ),
		[ filterCapabilities, table.filters ]
	);
	const sort               = table.sort;
	const queryKey           = JSON.stringify( { filters: allowedFilters, sort } );
	const fetchLimit         = fetchLimitFor( table );

	const schedule = useCallback(
		( delay = table.refreshSeconds * 1000 ) => {
			clearTimer();
			if (
				!adapter ||
				!adapter.dataset.capabilities.refresh ||
				!visibleRef.current ||
				!onlineRef.current ||
				!newestPageRef.current ||
				laterPageRef.current ||
				expandedRef.current.size > 0
			) {
				return;
			}
			timer.current = setTimeout( () => {
				timer.current = null;
				if (
					!visibleRef.current ||
					!onlineRef.current ||
					!newestPageRef.current ||
					laterPageRef.current ||
					expandedRef.current.size > 0 ||
					requestMode.current
				) {
					return;
				}
				void loadRef.current( "background", null );
			}, delay );
		},
		[ adapter, clearTimer, table.refreshSeconds ]
	);

	const load      = useCallback(
		async ( mode: RequestMode = "manual", requestedCursor: string | null = null ) => {
			if ( !adapter?.createSession ) {
				return;
			}
			if (
				mode === "background" &&
				( !newestPageRef.current || laterPageRef.current || expandedRef.current.size )
			) {
				return;
			}
			clearTimer();
			controller.current?.abort();
			const active         = new AbortController();
			const sequence       = ++requestSequence.current;
			const previousCursor = cursorRef.current;
			const previousNewest = newestPageRef.current;
			controller.current   = active;
			requestMode.current  = mode;
			if ( mode === "background" ) {
				setBackgroundLoading( true );
			} else {
				setLoading( true );
				setError( null );
			}
			const before         = mode === "older" ? requestedCursor : null;
			try {
				const session            = ( sessionRef.current ??= adapter.createSession() );
				const page               = await session.read(
					{ limit: fetchLimit, cursor: before, filters: allowedFilters, sort },
					active.signal
				);
				if ( !isDatasetPage( page, adapter.dataset ) ) {
					throw new DatasetReadError( "invalid-response", "The dataset returned an invalid page." );
				}
				if (
					!mounted.current ||
					active.signal.aborted ||
					sequence !== requestSequence.current ||
					controller.current !== active
				) {
					return;
				}
				const next               = mode === "older" ? [ ...recordsRef.current, ...page.records ] : page.records;
				recordsRef.current       = next;
				setRecords( next );
				setSourcePartial( ( previous ) => page.partial === true || ( mode === "older" && previous ) );
				setOptions( page.options || {} );
				cursorRef.current        = page.nextCursor;
				setCursor( page.nextCursor );
				const nowNewest          = mode !== "older";
				newestPageRef.current    = nowNewest;
				setNewestPage( nowNewest );
				lastSuccessfulAt.current = Date.now();
				setRefreshedAt( page.fetchedAt || new Date().toISOString() );
				adapter.onReadSuccess?.();
				setError( null );
				return true;
			} catch ( failure ) {
				if (
					active.signal.aborted ||
					!mounted.current ||
					sequence !== requestSequence.current ||
					controller.current !== active
				) {
					return;
				}
				if ( failure instanceof DatasetReadError && failure.code === "authentication-rejected" ) {
					lock();
					adapter?.onAuthenticationRejected?.();
					return;
				}
				adapter.onReadFailure?.();
				// A failed refresh leaves the visible page and older-page cursor intact.
				cursorRef.current     = previousCursor;
				newestPageRef.current = previousNewest;
				setCursor( previousCursor );
				setNewestPage( previousNewest );
				setError( failure instanceof DatasetReadError ? failure.code : "unavailable" );
			} finally {
				if (
					mounted.current &&
					sequence === requestSequence.current &&
					controller.current === active
				) {
					controller.current  = null;
					requestMode.current = null;
					setLoading( false );
					setBackgroundLoading( false );
					schedule();
				}
			}
		},
		[ adapter, allowedFilters, clearTimer, fetchLimit, lock, schedule, sort ]
	);
	loadRef.current = load;

	useEffect( () => {
		mounted.current = true;
		resetState( true );
		return () => {
			mounted.current          = false;
			requestSequence.current += 1;
			controller.current?.abort();
			requestMode.current      = null;
			abortDetails();
			clearTimer();
			const session            = sessionRef.current;
			sessionRef.current       = null;
			session?.close?.();
		};
	}, [ abortDetails, adapter, clearTimer, resetState ] );

	useEffect( () => {
		if ( !adapter?.createSession ) {
			return;
		}
		resetState( true );
		void loadRef.current( "manual", null );
	}, [ adapter, queryKey, resetState ] );

	useEffect( () => {
		const updateVisibility = () => {
			const next         = document.visibilityState === "visible";
			visibleRef.current = next;
			setVisible( next );
		};
		const updateOnline     = () => {
			const next        = navigator.onLine;
			onlineRef.current = next;
			setOnline( next );
		};
		updateVisibility();
		updateOnline();
		document.addEventListener( "visibilitychange", updateVisibility );
		window.addEventListener( "online", updateOnline );
		window.addEventListener( "offline", updateOnline );
		return () => {
			document.removeEventListener( "visibilitychange", updateVisibility );
			window.removeEventListener( "online", updateOnline );
			window.removeEventListener( "offline", updateOnline );
			clearTimer();
		};
	}, [ clearTimer ] );

	useEffect( () => {
		if (
			!visibleRef.current ||
			!onlineRef.current ||
			expanded.size > 0 ||
			!newestPageRef.current ||
			laterPageRef.current ||
			!lastSuccessfulAt.current
		) {
			if ( requestMode.current === "background" ) {
				controller.current?.abort();
			}
			clearTimer();
			return;
		}
		const elapsed = Date.now() - lastSuccessfulAt.current;
		schedule( Math.max( 0, table.refreshSeconds * 1000 - elapsed ) );
		return clearTimer;
	}, [ clearTimer, expanded.size, online, schedule, table.refreshSeconds, viewingLaterPage, visible ] );

	const refresh = useCallback( () => {
		requestSequence.current += 1;
		controller.current?.abort();
		controller.current       = null;
		requestMode.current      = null;
		abortDetails();
		expandedRef.current      = new Set();
		setExpanded( new Set() );
		setDetails( {} );
		clearTimer();
		return loadRef.current( "manual", null );
	}, [ abortDetails, clearTimer ] );

	// Records on a later numbered page stay where they are: a refresh would
	// shift them under the reader. Set during layout, so a background read
	// already on its way is cancelled before its records can land.
	const setViewingLaterPage = useCallback(
		( value: boolean ) => {
			if ( laterPageRef.current === value ) {
				return;
			}
			laterPageRef.current = value;
			setViewingLaterPageState( value );
			if ( !value ) {
				return;
			}
			if ( requestMode.current === "background" ) {
				controller.current?.abort();
			}
			clearTimer();
		},
		[ clearTimer ]
	);

	const loadOlder = useCallback( () => {
		abortDetails();
		expandedRef.current = new Set();
		setExpanded( new Set() );
		setDetails( {} );
		if ( !cursorRef.current || !adapter?.dataset.capabilities.pagination ) {
			return Promise.resolve();
		}
		return loadRef.current( "older", cursorRef.current );
	}, [ abortDetails, adapter?.dataset.capabilities.pagination ] );

	const toggleExpanded = useCallback(
		async ( recordId: string ) => {
			if ( expandedRef.current.has( recordId ) ) {
				expandedRef.current.delete( recordId );
				setExpanded( new Set( expandedRef.current ) );
				clearDetail( recordId );
				return;
			}
			expandedRef.current.add( recordId );
			setExpanded( new Set( expandedRef.current ) );
			if ( !adapter?.dataset.capabilities.details || !sessionRef.current?.readDetail ) {
				return;
			}
			const active   = new AbortController();
			detailControllers.current.get( recordId )?.abort();
			detailControllers.current.set( recordId, active );
			setDetails( ( previous ) => ( { ...previous, [ recordId ]: { ...emptyDetail, loading: true } } ) );
			const sequence = requestSequence.current;
			try {
				const detail = await sessionRef.current.readDetail( recordId, active.signal );
				if (
					!mounted.current ||
					active.signal.aborted ||
					sequence !== requestSequence.current ||
					!expandedRef.current.has( recordId )
				) {
					return;
				}
				if ( !isDatasetPage( { records: [ detail ], nextCursor: null }, adapter.dataset ) ) {
					throw new DatasetReadError(
						"invalid-response",
						"The dataset returned invalid detail data."
					);
				}
				setDetails( ( previous ) => ( {
					...previous,
					[ recordId ]: { value: detail, error: null, loading: false },
				} ) );
			} catch ( failure ) {
				if ( active.signal.aborted || !mounted.current ) {
					return;
				}
				if ( failure instanceof DatasetReadError && failure.code === "authentication-rejected" ) {
					lock();
					adapter?.onAuthenticationRejected?.();
					return;
				}
				setDetails( ( previous ) => ( {
					...previous,
					[ recordId ]: {
						value: null,
						error: failure instanceof DatasetReadError ? failure.code : "unavailable",
						loading: false,
					},
				} ) );
			}
		},
		[ adapter, clearDetail, lock ]
	);

	const recordId = ( record: DatasetRecord ) => String( record[ adapter?.dataset.recordId || "id" ] ?? "" );

	function _pauseReason(): RefreshPause | null {
		if ( !adapter ) {
			return "datasetUnavailable";
		}
		if ( !adapter.createSession ) {
			return "connectionRequired";
		}
		if ( adapter.savedAt ) {
			return "savedRecords";
		}
		if ( !adapter.dataset.capabilities.refresh ) {
			return "noAutoRefresh";
		}
		if ( !online ) {
			return "offline";
		}
		if ( !visible ) {
			return "hidden";
		}
		if ( expanded.size > 0 ) {
			return "viewingDetails";
		}
		if ( !newestPage ) {
			return "viewingOlder";
		}
		if ( viewingLaterPage ) {
			return "viewingLaterPage";
		}
		return backgroundLoading ? "backgroundRefresh" : null;
	}
	const pauseReason = _pauseReason();

	return {
		records,
		options,
		recordId,
		expanded,
		details,
		cursor,
		extent: { cursor, sourcePartial, stop: cursor !== null ? ( "page" as const ) : ( "end" as const ) },
		newestPage,
		loading,
		backgroundLoading,
		error,
		refreshedAt,
		pauseReason,
		refresh,
		loadOlder,
		setViewingLaterPage,
		toggleExpanded,
		lock,
	};
}
