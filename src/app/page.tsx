"use client";
import { useMemo, useRef } from "react";
import { useSignOut } from "@/components/account/useSignOut";
import SignedOutPanel from "@/components/account/SignedOutPanel";
import { offlineViewDraftIds } from "@/features/dashboard/persistence/offlineViewDrafts";
import { hasPendingReview } from "@/features/dashboard/review/persistence/reviewStorage";
import { useSourceFieldDiscovery } from "@/features/sources/useSourceFieldDiscovery";
import { useSourceConnections } from "@/features/sources/useSourceConnections";
import { useSavedLiveRecords } from "@/features/sources/useSavedLiveRecords";
import { useLiveSources } from "@/features/sources/useLiveSources";
import { useImportedSnapshots } from "@/features/imports/useImportedSnapshots";
import ImportDatasetWizard from "@/features/imports/ImportDatasetWizard";
import Dashboard from "@/features/dashboard/Dashboard";
import type { DatasetAdapter } from "@/lib/datasets/contracts";
import { clearAccountWorkspace } from "./accountWorkspace";
import { dashboardAdapters } from "./sourceCatalogue";
import ServiceWorkerRegistration from "./ServiceWorkerRegistration";
import { useWorkspaceScopeReady } from "./useWorkspaceScopeReady";

export default function Page() {
	const scopeReady      = useWorkspaceScopeReady();
	const liveSources     = useLiveSources( scopeReady.ready );
	const sourceAdapters  = useMemo( () => liveSources && dashboardAdapters( liveSources ), [ liveSources ] );
	const pendingEditsRef = useRef( false );
	const signOut         = useSignOut( {
		// Each stored draft is its own entry, so one saved after the confirmation asks again.
		unsyncedEdits: () => [
			...( pendingEditsRef.current ? [ "view" ] : [] ),
			...( hasPendingReview() ? [ "review" ] : [] ),
			...offlineViewDraftIds().map( ( id ) => `draft:${ id }` ),
		],
		clearWorkspace: clearAccountWorkspace,
	} );
	return (
		<>
			<ServiceWorkerRegistration />
			{ scopeReady.failed && !signOut.hidesWorkspace && (
				<SignedOutPanel failed unconfirmed={ scopeReady.unconfirmed } onRetry={ scopeReady.retry } />
			) }
			{ scopeReady.ready && sourceAdapters && !signOut.hidesWorkspace && (
				<Workspace
					sourceAdapters ={ sourceAdapters }
					pendingEditsRef={ pendingEditsRef }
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
		</>
	);
}

// Mounted once the scope and the live sources are known: every hook here reads this browser's cached
// workspace, and connections start from one fixed list of sources.
function Workspace( {
	sourceAdapters,
	pendingEditsRef,
	signOut,
}: {
	sourceAdapters: DatasetAdapter[];
	pendingEditsRef: { current: boolean };
	signOut: ReturnType<typeof useSignOut>;
} ) {
	const discovery       = useSourceFieldDiscovery( sourceAdapters );
	const savedRecords    = useSavedLiveRecords();
	const liveConnections = useSourceConnections( sourceAdapters, discovery.observer, savedRecords );
	const imports         = useImportedSnapshots();
	const adapters        = useMemo(
		() => [ ...discovery.adapters, ...imports.adapters ],
		[ discovery.adapters, imports.adapters ]
	);
	const connections     = useMemo(
		() => ( {
			...liveConnections,
			bindings: new Map( [
				...liveConnections.bindings,
				...imports.bindings.map( ( binding ) => [ binding.dataset.id, binding ] as const ),
			] ),
		} ),
		[ liveConnections, imports.bindings ]
	);
	return (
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
			renderImport      ={ ( props ) => (
				<ImportDatasetWizard
					{ ...props }
					ready     ={ imports.ready }
					loadFailed={ imports.loadFailed }
					uploads   ={ imports.uploads }
				/>
			) }
		/>
	);
}
