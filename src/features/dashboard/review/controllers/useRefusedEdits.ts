"use client";
import { useEffect, useMemo, useState, type RefObject } from "react";
import type { DatasetDefinition } from "@/lib/datasets/contracts";
import { scopedName } from "@/lib/session/workspaceScope";
import {
	discardReviewEdits,
	readReviewRaw,
	refusedReviewBytes,
	restoreSetAsideReview,
	reviewRefusedKey,
} from "../persistence/reviewStorage";
import {
	isSetAsideKey,
	listSetAsideReviews,
	readSetAsideReview,
	removeSetAsideReview,
} from "../persistence/setAsideReviews";

const PROBLEMS                 = [ "pending", "restoreFailed", "discardFailed", "discardChanged", "downloadFailed" ] as const;
type Problem                   = ( typeof PROBLEMS )[number];
/** How the last action ended. */
export type RefusedEditsResult = Problem | "restored" | "discarded";
export type RefusedEdits       = ReturnType<typeof useRefusedEdits>;

export function isRefusedEditsProblem( result: RefusedEditsResult ): result is Problem {
	return ( PROBLEMS as readonly string[] ).includes( result );
}

type Props = {
	ready: boolean;
	/** Counts finished syncs, each of which can refuse edits or set them aside. */
	syncs: number;
	datasetsRef: RefObject<DatasetDefinition[]>;
	displayedRawRef: RefObject<string | null>;
	onReplaced: () => void;
	onRestored: () => void;
};

function _downloadText( text: string, name: string ) {
	const url     = URL.createObjectURL( new Blob( [ text ], { type: "application/json" } ) );
	const link    = document.createElement( "a" );
	link.href     = url;
	link.download = name;
	link.click();
	// The browser reads the address after this task.
	setTimeout( () => URL.revokeObjectURL( url ), 60_000 );
}

/** The review edits the server refused: the ones still in use here, and copies set aside for newer data. */
export function useRefusedEdits( {
	ready,
	syncs,
	datasetsRef,
	displayedRawRef,
	onReplaced,
	onRestored,
}: Props ) {
	const [ changes, setChanges ] = useState( 0 );
	const [ busy, setBusy ]       = useState( false );
	const [ result, setResult ]   = useState<RefusedEditsResult | null>( null );

	useEffect( () => {
		const onStorage = ( event: StorageEvent ) => {
			if (
				event.key === null ||
				event.key === scopedName( reviewRefusedKey ) ||
				isSetAsideKey( event.key )
			) {
				setChanges( ( count ) => count + 1 );
			}
		};
		window.addEventListener( "storage", onStorage );
		return () => window.removeEventListener( "storage", onStorage );
	}, [] );

	const stored = useMemo(
		() => ( ready ? { currentBytes: refusedReviewBytes(), copies: listSetAsideReviews() } : null ),
		// eslint-disable-next-line react-hooks/exhaustive-deps -- both count changes to what is read here
		[ ready, syncs, changes ]
	);

	async function _run( work: () => Promise<RefusedEditsResult>, failure: Problem ) {
		setBusy( true );
		setResult( null );
		setResult( await work().catch( () => failure ) );
		setChanges( ( count ) => count + 1 );
		setBusy( false );
	}

	function restore( id: string ) {
		return _run( async () => {
			const outcome = await restoreSetAsideReview( id, () => datasetsRef.current );
			if ( outcome === "pending" ) {
				return "pending";
			}
			onRestored();
			return "restored";
		}, "restoreFailed" );
	}

	/** Discards one copy, or without an id the edits still in use here. */
	function discard( id: string | null, expected: string | null ) {
		return _run( async () => {
			if ( id !== null ) {
				removeSetAsideReview( id );
				return "discarded";
			}
			const outcome = await discardReviewEdits( expected, () => datasetsRef.current );
			if ( outcome === "changed" ) {
				return "discardChanged";
			}
			if ( outcome !== "pulled" ) {
				return "discardFailed";
			}
			onReplaced();
			return "discarded";
		}, "discardFailed" );
	}

	function download( id: string | null ) {
		try {
			_downloadText( id === null ? readReviewRaw()! : readSetAsideReview( id ), "review-edits.json" );
			setResult( null );
		} catch {
			setResult( "downloadFailed" );
		}
	}

	return {
		currentBytes: stored?.currentBytes ?? null,
		copies: stored?.copies ?? [],
		busy,
		result,
		restore,
		discard,
		readDisplayedCopy: () => displayedRawRef.current,
		download,
	};
}
