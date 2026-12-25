import { isImportedSnapshot } from "@/lib/datasets/importedSnapshot";
import type { ImportSnapshot } from "./model";
import { readImportedSnapshots, storeWorkspaceSnapshot, type StoredSnapshot } from "./storage";

type WorkspaceList = { canWrite: boolean; datasets: { id: string; revision: string }[] };

export type WorkspaceUpload =
	| { status: "saved"; revision: string }
	| { status: "conflict" }
	| { status: "refused" }
	| { status: "failed" };

function _isList( value: unknown ): value is WorkspaceList {
	const list = value as WorkspaceList;
	return (
		!!value &&
		typeof list.canWrite === "boolean" &&
		Array.isArray( list.datasets ) &&
		list.datasets.every( ( item ) => typeof item?.id === "string" && typeof item.revision === "string" )
	);
}

/**
 * The workspace list; "off" when server storage is off or the account is signed out (nothing uploads),
 * or null when the server could not be asked.
 */
async function _readList(): Promise<WorkspaceList | "off" | null> {
	try {
		const response = await fetch( "/api/datasets", { cache: "no-store" } );
		if ( response.status === 401 ) {
			return "off";
		}
		if ( !response.ok ) {
			return null;
		}
		const body     = ( await response.json() ) as { enabled?: boolean };
		if ( body.enabled === false ) {
			return "off";
		}
		return _isList( body ) ? body : null;
	} catch {
		return null;
	}
}

async function _readDataset( datasetId: string ) {
	try {
		const response = await fetch( `/api/datasets/${ encodeURIComponent( datasetId ) }`, { cache: "no-store" } );
		if ( !response.ok ) {
			return null;
		}
		const body     = ( await response.json() ) as { revision?: unknown; snapshot?: unknown };
		if (
			typeof body.revision !== "string" ||
			!isImportedSnapshot( body.snapshot ) ||
			body.snapshot.dataset.id !== datasetId
		) {
			return null;
		}
		return { revision: body.revision, snapshot: body.snapshot };
	} catch {
		return null;
	}
}

/** Send a snapshot to the workspace: `baseRevision` "" creates it, a revision replaces that revision. */
export async function uploadWorkspaceSnapshot(
	snapshot: ImportSnapshot,
	baseRevision: string
): Promise<WorkspaceUpload> {
	try {
		const response = await fetch( `/api/datasets/${ encodeURIComponent( snapshot.dataset.id ) }`, {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify( { baseRevision, snapshot } ),
		} );
		if ( response.status === 409 ) {
			return { status: "conflict" };
		}
		if ( response.status === 401 || response.status === 403 ) {
			return { status: "refused" };
		}
		const body     = response.ok ? ( ( await response.json() ) as { revision?: unknown } ) : {};
		return typeof body.revision === "string"
			? { status: "saved", revision: body.revision }
			: { status: "failed" };
	} catch {
		return { status: "failed" };
	}
}

async function _download( datasetId: string, expected: StoredSnapshot | undefined ) {
	const fetched = await _readDataset( datasetId );
	if ( fetched ) {
		await storeWorkspaceSnapshot( fetched.snapshot, fetched.revision, expected );
	}
}

async function _create( stored: StoredSnapshot ) {
	const { snapshot } = stored;
	// Reserve the create before sending it. A concurrent replacement must also go through the
	// server's revision check, even if this request's answer never arrives.
	if ( stored.workspaceRevision === undefined && !( await storeWorkspaceSnapshot( snapshot, "", stored ) ) ) {
		return;
	}
	const expected     = stored.workspaceRevision === undefined ? { snapshot, workspaceRevision: "" } : stored;
	const result       = await uploadWorkspaceSnapshot( snapshot, "" );
	if ( result.status === "saved" ) {
		await storeWorkspaceSnapshot( snapshot, result.revision, expected );
	} else if ( result.status === "conflict" ) {
		await _download( snapshot.dataset.id, expected );
	}
}

/** Only an explicit replacement can update an existing workspace dataset. */
export async function syncWorkspaceSnapshots() {
	const list    = await _readList();
	// Read even when offline. Another tab may already have downloaded a newer revision.
	const entries = await readImportedSnapshots();
	if ( !list || list === "off" ) {
		return { canWrite: list === "off" ? false : null, stored: entries };
	}
	const stored  = new Map( entries.map( ( item ) => [ item.snapshot.dataset.id, item ] as const ) );
	let refresh   = false;
	for ( const { id, revision } of list.datasets ) {
		const current = stored.get( id );
		stored.delete( id );
		if ( current?.workspaceRevision !== revision ) {
			await _download( id, current );
			refresh = true;
		}
	}
	if ( list.canWrite ) {
		for ( const item of stored.values() ) {
			// A device import may be someone else's, so signing in does not upload it.
			if ( !item.device ) {
				await _create( item );
				refresh = true;
			}
		}
	}
	return { canWrite: list.canWrite, stored: refresh ? await readImportedSnapshots() : entries };
}
