"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { defaultZone } from "@/lib/dashboard/days";
import type { DatasetAdapter, DatasetBinding } from "@/lib/datasets/contracts";
import { adapterForSnapshot } from "./snapshotAdapter";
import { ImportDataError, type ImportSnapshot } from "./model";
import {
	addImportedSnapshot,
	readImportedSnapshot,
	readImportedSnapshots,
	replaceImportedSnapshot,
	storeWorkspaceSnapshot,
	sameSnapshot,
	type StoredSnapshot,
} from "./storage";
import { syncWorkspaceSnapshots, uploadWorkspaceSnapshot, type WorkspaceUpload } from "./workspaceDatasets";

type LoadState = "loading" | "ready" | "error";

function bindingForAdapter( adapter: DatasetAdapter ): DatasetBinding {
	return {
		sourceId: adapter.sourceId,
		dataset: adapter.dataset,
		authentication: adapter.authentication,
		createSession: () => adapter.createSession( "" ),
	};
}

type CatalogueEntry = StoredSnapshot & { adapter: DatasetAdapter; binding: DatasetBinding };
type Catalogue      = Map<string, CatalogueEntry>;

// A confirmed revision identifies the contents. Local snapshots and pending creates have no such guarantee.
function _mergeCatalogue( previous: Catalogue, stored: StoredSnapshot[] ): Catalogue {
	let next = previous;
	for ( const item of stored ) {
		const id        = item.snapshot.dataset.id;
		const current   = previous.get( id );
		if ( current?.workspaceRevision && current.workspaceRevision === item.workspaceRevision ) {
			continue;
		}
		const unchanged = current && sameSnapshot( current.snapshot, item.snapshot );
		if (
			unchanged &&
			current.workspaceRevision === item.workspaceRevision &&
			current.uploadApproved === item.uploadApproved
		) {
			continue;
		}
		if ( next === previous ) {
			next = new Map( previous );
		}
		if ( unchanged ) {
			next.set( id, {
				...current,
				workspaceRevision: item.workspaceRevision,
				device: item.device,
				uploadApproved: item.uploadApproved,
			} );
		} else {
			const adapter = adapterForSnapshot( item.snapshot );
			next.set( id, { ...item, adapter, binding: bindingForAdapter( adapter ) } );
		}
	}
	return next;
}

function _replaceRefusal( status: Exclude<WorkspaceUpload["status"], "saved"> ) {
	if ( status === "conflict" ) {
		return new ImportDataError( "snapshotChanged" );
	}
	return new ImportDataError( status === "refused" ? "workspaceReplaceRefused" : "workspaceUnavailable" );
}

export function useImportedSnapshots( zone: string ) {
	const [ catalogue, setCatalogue ] = useState<Catalogue>( () => new Map() );
	const [ state, setState ]         = useState<LoadState>( "loading" );
	// Whether new imports go to the workspace, from the last sync that reached it.
	const [ uploads, setUploads ]     = useState<boolean | null>( null );
	const syncing                     = useRef( false );
	const syncAgain                   = useRef( false );

	// One sync at a time; a request during a sync runs it once more afterwards, so nothing added waits.
	const sync = useCallback( async () => {
		if ( syncing.current ) {
			syncAgain.current = true;
			return;
		}
		syncing.current = true;
		do {
			syncAgain.current = false;
			try {
				const { canWrite, stored } = await syncWorkspaceSnapshots();
				setUploads( canWrite );
				setCatalogue( ( previous ) => _mergeCatalogue( previous, stored ) );
			} catch {
				setUploads( null );
				// This browser's copies stay as they were; the next sync tries again.
			}
		} while ( syncAgain.current );
		syncing.current = false;
	}, [] );

	useEffect( () => {
		let active = true;
		void readImportedSnapshots().then(
			( stored ) => {
				if ( !active ) {
					return;
				}
				setCatalogue( _mergeCatalogue( new Map(), stored ) );
				setState( "ready" );
				void sync();
			},
			() => {
				if ( active ) {
					setState( "error" );
				}
			}
		);
		function syncWhenShown() {
			if ( document.visibilityState === "visible" ) {
				void sync();
			}
		}
		function syncWhenOnline() {
			void sync();
		}
		document.addEventListener( "visibilitychange", syncWhenShown );
		window.addEventListener( "online", syncWhenOnline );
		return () => {
			active = false;
			document.removeEventListener( "visibilitychange", syncWhenShown );
			window.removeEventListener( "online", syncWhenOnline );
		};
	}, [ sync ] );

	const add = useCallback(
		async ( snapshot: ImportSnapshot, uploadApproved: boolean ) => {
			const stored = await addImportedSnapshot( snapshot, uploadApproved );
			setCatalogue( ( previous ) => _mergeCatalogue( previous, [ stored ] ) );
			void sync();
		},
		[ sync ]
	);

	// A workspace dataset is replaced on the server first, from the revision this browser holds.
	const replace = useCallback(
		async ( expected: ImportSnapshot, snapshot: ImportSnapshot ) => {
			const stored = await readImportedSnapshot( expected.dataset.id );
			if ( !stored || !sameSnapshot( stored.snapshot, expected ) ) {
				throw new ImportDataError( "snapshotChanged" );
			}
			if ( stored.workspaceRevision === undefined ) {
				await replaceImportedSnapshot( expected, snapshot );
				setCatalogue( ( previous ) => _mergeCatalogue( previous, [ { ...stored, snapshot } ] ) );
				void sync();
				return "replaced" as const;
			}

			if ( stored.workspaceRevision === "" && !stored.uploadApproved ) {
				void sync();
				throw new ImportDataError( "workspaceUnavailable" );
			}
			const result = await uploadWorkspaceSnapshot( snapshot, stored.workspaceRevision );
			if ( result.status !== "saved" ) {
				void sync();
				throw _replaceRefusal( result.status );
			}

			// The server committed. A rejected cache write cannot undo it, and another tab may be newer.
			try {
				if ( await storeWorkspaceSnapshot( snapshot, result.revision, stored ) ) {
					setCatalogue( ( previous ) =>
						_mergeCatalogue( previous, [ { snapshot, workspaceRevision: result.revision } ] )
					);
				}
			} catch ( error ) {
				console.warn( "Could not cache the replacement snapshot.", error );
				return "replacedWorkspaceCacheFailed" as const;
			} finally {
				void sync();
			}
			return "replacedWorkspace" as const;
		},
		[ sync ]
	);

	const bindings = useMemo( () => {
		const entries = [ ...catalogue.values() ];
		const local   = entries.filter( ( item ) => !item.workspaceRevision );
		const device  = local.filter( ( item ) => item.device ).length;
		return {
			snapshots: entries.map( ( item ) => item.snapshot ),
			adapters: entries.map( ( item ) => item.adapter ),
			bindings: entries.map( ( item ) =>
				zone === defaultZone
					? item.binding
					: bindingForAdapter( adapterForSnapshot( item.snapshot, zone ) )
			),
			/** How many imports no server has confirmed. They stay in this browser when the account signs out. */
			keptHere: { account: local.length - device, device },
		};
	}, [ catalogue, zone ] );
	return { ...bindings, ready: state === "ready", loadFailed: state === "error", uploads, add, replace };
}
