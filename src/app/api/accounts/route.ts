import { createAccount, listAccounts } from "@/server/accounts/accountDb.mjs";
import {
	accountFailure,
	MAX_ACCOUNT_BODY_BYTES,
	ownerAccess,
	refusalResponse,
} from "@/server/accounts/accountRoute";
import { jsonResponse, readJsonBody } from "@/server/http";

export async function GET( request: Request ) {
	const access = ownerAccess( request );
	if ( "response" in access ) {
		return access.response;
	}
	try {
		return jsonResponse( { accounts: listAccounts( access.db ) } );
	} catch ( error ) {
		return accountFailure( "read", error );
	}
}

export async function POST( request: Request ) {
	const access                       = ownerAccess( request );
	if ( "response" in access ) {
		return access.response;
	}
	const parsed                       = await readJsonBody( request, MAX_ACCOUNT_BODY_BYTES, "Account" );
	if ( "response" in parsed ) {
		return parsed.response;
	}
	// A slow upload can outlast the session, so check again before writing.
	const stillOwner                   = ownerAccess( request );
	if ( "response" in stillOwner ) {
		return stillOwner.response;
	}
	const { username, password, role } = parsed.body ?? {};
	try {
		const result = await createAccount( stillOwner.db, username, password, role );
		return result.ok ? jsonResponse( { account: result.account }, 201 ) : refusalResponse( result );
	} catch ( error ) {
		return accountFailure( "created", error );
	}
}
