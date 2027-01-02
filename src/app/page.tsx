"use client";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSignOut, type KeptImports } from "@/components/account/useSignOut";
import SignedOutPanel from "@/components/account/SignedOutPanel";
import { createUnsavedEditors, UnsavedEditorsContext } from "@/components/ui/unsaved/unsavedEditors";
import { offlineViewDraftIds } from "@/features/dashboard/persistence/offlineViewDrafts";
import { viewWorkingCopyEntries } from "@/features/dashboard/persistence/viewWorkingCopy";
import { hasPendingReview } from "@/features/dashboard/review/persistence/reviewStorage";
import { setAsideReviewIds } from "@/features/dashboard/review/persistence/setAsideReviews";
import { useSourceFieldDiscovery } from "@/features/sources/useSourceFieldDiscovery";
import { useRememberedTokens } from "@/features/sources/useRememberedTokens";
import { useSourceConnections } from "@/features/sources/useSourceConnections";
import { useSavedLiveRecords } from "@/features/sources/useSavedLiveRecords";
import { useLiveSources } from "@/features/sources/useLiveSources";
import { ZoneContext, useTimeZone } from "@/lib/dashboard/useTimeZone";
import { useImportedSnapshots } from "@/features/imports/useImportedSnapshots";
import ImportDatasetWizard from "@/features/imports/ImportDatasetWizard";
import Dashboard from "@/features/dashboard/Dashboard";
import MessageFormatsScreen from "@/features/messageFormats/MessageFormatsScreen";
import { useMessageFormats } from "@/features/messageFormats/useMessageFormats";
import type { DatasetAdapter, DatasetBinding } from "@/lib/datasets/contracts";
import { sourceKeyLabel } from "@/lib/datasets/fieldDiscovery";
import { createFormatDesk, type FormatDesk } from "@/lib/messageFormats/recentMessages";
import { customFieldId, customFieldKey, type FieldKind } from "@/lib/messageFormats/wording";
import { clearAccountWorkspace } from "./accountWorkspace";
import { dashboardAdapters } from "./sourceCatalogue";
import ServiceWorkerRegistration from "./ServiceWorkerRegistration";
import { useWorkspaceScopeReady } from "./useWorkspaceScopeReady";

export default function Page() {
	const [ editors ]     = useState( createUnsavedEditors );
	const scopeReady      = useWorkspaceScopeReady();
	const liveSources     = useLiveSources( scopeReady.ready );
	const [ formatDesk ]  = useState( createFormatDesk );
	const sourceAdapters  = useMemo(
		() =>
			liveSources &&
			dashboardAdapters( liveSources.sources, formatDesk, liveSources.receivedOrder, liveSources.demo ),
		[ liveSources, formatDesk ]
	);
	const pendingEditsRef = useRef( false );
	const keptImportsRef  = useRef<KeptImports>( { account: 0, device: 0 } );
	const signOut         = useSignOut( {
		// Each stored draft and kept view edit is its own entry, so one saved after the confirmation asks again.
		unsyncedEdits: () => [
			...( pendingEditsRef.current ? [ "view" ] : [] ),
			...( hasPendingReview() ? [ "review" ] : [] ),
			...setAsideReviewIds().map( ( id ) => `set-aside:${ id }` ),
			...offlineViewDraftIds().map( ( id ) => `draft:${ id }` ),
			...viewWorkingCopyEntries().map( ( id ) => `working:${ id }` ),
			...editors.entries(),
		],
		keptImports: () => keptImportsRef.current,
		clearWorkspace: clearAccountWorkspace,
	} );
	return (
		<UnsavedEditorsContext value={ editors }>
			<ServiceWorkerRegistration />
			{ scopeReady.failed && !signOut.hidesWorkspace && (
				<SignedOutPanel failed unconfirmed={ scopeReady.unconfirmed } onRetry={ scopeReady.retry } />
			) }
			{ scopeReady.ready && sourceAdapters && !signOut.hidesWorkspace && (
				<Workspace
					sourceAdapters ={ sourceAdapters }
					formatDesk     ={ formatDesk }
					pendingEditsRef={ pendingEditsRef }
					keptImportsRef ={ keptImportsRef }
					signOut        ={ signOut }
				/>
			) }
			{ signOut.hidesWorkspace && (
				<SignedOutPanel
					failed     ={ signOut.step !== "clearing" }
					unconfirmed={ signOut.step === "unconfirmed" }
					onRetry    ={ signOut.retry }
				/>
			) }
		</UnsavedEditorsContext>
	);
}

const rereadBindings = new WeakMap<object, WeakMap<DatasetBinding, DatasetBinding>>();

/**
 * The live bindings as new ones for each set of formats, so tables and charts read their records again
 * when a format changes. On a demo the made-up records are read again too. The same formats and binding give
 * the same result, so nothing else reloads.
 */
function reread( bindings: ReadonlyMap<string, DatasetBinding>, formats: object, demo = false ) {
	const known = rereadBindings.get( formats ) ?? new WeakMap<DatasetBinding, DatasetBinding>();
	rereadBindings.set( formats, known );
	return [ ...bindings ].map( ( [ id, binding ] ) => {
		const next =
			binding.authentication === "none" && !demo ? binding : ( known.get( binding ) ?? { ...binding } );
		known.set( binding, next );
		return [ id, next ] as const;
	} );
}

/** The types of the columns that custom fields already have, by field key. */
function customFieldTypes( adapters: readonly DatasetAdapter[] ) {
	const types: Record<string, FieldKind> = {};
	for ( const field of adapters.flatMap( ( adapter ) => adapter.dataset.fields ) ) {
		const key = customFieldKey( field.id );
		if ( key && ( field.type === "text" || field.type === "number" ) ) {
			types[ key ] = field.type;
		}
	}
	return types;
}

// Mounted once the scope and the live sources are known: every hook here reads this browser's cached
// workspace, and connections start from one fixed list of sources.
function Workspace( {
	sourceAdapters,
	formatDesk,
	pendingEditsRef,
	keptImportsRef,
	signOut,
}: {
	sourceAdapters: DatasetAdapter[];
	formatDesk: FormatDesk;
	pendingEditsRef: { current: boolean };
	keptImportsRef: { current: KeptImports };
	signOut: ReturnType<typeof useSignOut>;
} ) {
	const discovery       = useSourceFieldDiscovery( sourceAdapters );
	const preference      = useTimeZone();
	const savedRecords    = useSavedLiveRecords( preference.zone );
	const liveConnections = useRememberedTokens(
		useSourceConnections( sourceAdapters, discovery.observer, savedRecords )
	);
	const imports         = useImportedSnapshots( preference.zone );
	const formats         = useMessageFormats( formatDesk );
	useLayoutEffect( () => {
		keptImportsRef.current = imports.keptHere;
	}, [ imports.keptHere, keptImportsRef ] );
	const adapters        = useMemo(
		() => [ ...discovery.adapters, ...imports.adapters ],
		[ discovery.adapters, imports.adapters ]
	);
	const connections     = useMemo(
		() => ( {
			...liveConnections,
			bindings: new Map( [
				...reread( liveConnections.bindings, formats.document, formats.demo ),
				...imports.bindings.map( ( binding ) => [ binding.dataset.id, binding ] as const ),
			] ),
		} ),
		[ liveConnections, imports.bindings, formats.document, formats.demo ]
	);
	const { observer }    = discovery;
	const newFields       = useCallback(
		( types: Record<string, FieldKind> ) => {
			const sample = Object.fromEntries(
				Object.entries( types ).map( ( [ key, type ] ) => [ customFieldId( key ), type === "number" ? 0 : "" ] )
			);
			for ( const adapter of sourceAdapters.filter( ( item ) => item.discoversFields ) ) {
				observer.observe( adapter.dataset.id, [ sample ] );
			}
		},
		[ observer, sourceAdapters ]
	);
	const knownTypes      = useMemo( () => customFieldTypes( discovery.adapters ), [ discovery.adapters ] );
	return (
		<ZoneContext.Provider value={ preference }>
			<Dashboard
				adapters          ={ adapters }
				pendingEditsRef   ={ pendingEditsRef }
				signOut           ={ signOut }
				connections       ={ connections }
				imports           ={ imports }
				fieldsReady       ={ discovery.ready }
				fieldLimitReached ={ discovery.limitReached }
				savedRecordHours  ={ savedRecords.hours }
				onSavedRecordHours={ savedRecords.setHours }
				onOpenFormats     ={ formats.refresh }
				renderFormats     ={ ( { onShowFields, ...props } ) => (
					<MessageFormatsScreen
						{ ...props }
						formats     ={ formats }
						desk        ={ formatDesk }
						knownTypes  ={ knownTypes }
						onNewFields ={ newFields }
						onShowFields={ ( types ) =>
							onShowFields(
								Object.entries( types ).map( ( [ key, type ] ) => ( {
									id: customFieldId( key ),
									label: sourceKeyLabel( key ),
									type,
								} ) )
							)
						}
					/>
				) }
				renderImport      ={ ( props ) => (
					<ImportDatasetWizard
						{ ...props }
						ready     ={ imports.ready }
						loadFailed={ imports.loadFailed }
						uploads   ={ imports.uploads }
					/>
				) }
			/>
		</ZoneContext.Provider>
	);
}
