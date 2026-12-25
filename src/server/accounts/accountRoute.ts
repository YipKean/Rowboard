import "server-only";
import { jsonResponse } from "../http";
import { currentWorkspace, type Workspace } from "../workspace";
import type { AccountError, AccountRefusal } from "./accountDb.mjs";
import { authorize } from "./authorize";

export const MAX_ACCOUNT_BODY_BYTES = 4 * 1024;

const REFUSAL_STATUS: Record<AccountError, number> = {
	username: 400,
	password: 400,
	role: 400,
	taken: 409,
	missing: 404,
};

/** The accounts when the request comes from the owner, or the 401, 403, 404 or 500 response to send. */
export async function ownerAccess(
	request: Request
): Promise<{ accounts: Workspace["accounts"] } | { response: Response }> {
	const workspace  = currentWorkspace();
	if ( !workspace ) {
		return { response: jsonResponse( { error: "Server storage is off." }, 404 ) };
	}
	const authorized = await authorize( workspace, request, "owner" );
	if ( "response" in authorized ) {
		return authorized;
	}
	return { accounts: workspace.accounts };
}

/** The response for a refused account change; `code` lets the page show its own sentence. */
export function refusalResponse( refusal: AccountRefusal ) {
	return jsonResponse( { error: refusal.reason, code: refusal.error }, REFUSAL_STATUS[ refusal.error ] );
}

export function accountFailure( action: string, error: unknown ) {
	console.error( `Account ${ action } failed.`, error );
	return jsonResponse( { error: `The account could not be ${ action }.` }, 500 );
}
