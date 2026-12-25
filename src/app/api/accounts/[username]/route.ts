import { removeAccount, resetAccountPassword, setAccountRole } from "@/server/accounts/accountDb.mjs";
import {
	accountFailure,
	MAX_ACCOUNT_BODY_BYTES,
	ownerAccess,
	refusalResponse,
} from "@/server/accounts/accountRoute";
import { jsonResponse, readJsonBody } from "@/server/http";

type AccountContext = { params: Promise<{ username: string }> };

/** Send `{ role }` to switch between editor and viewer, or `{ password }` to reset it and end the account's sessions. */
export async function PATCH( request: Request, { params }: AccountContext ) {
	const access             = ownerAccess( request );
	if ( "response" in access ) {
		return access.response;
	}
	const { username }       = await params;
	const createdAt          = new URL( request.url ).searchParams.get( "createdAt" );
	if ( !createdAt ) {
		return jsonResponse( { error: "Account creation time required." }, 400 );
	}
	const parsed             = await readJsonBody( request, MAX_ACCOUNT_BODY_BYTES, "Account" );
	if ( "response" in parsed ) {
		return parsed.response;
	}
	const { role, password } = parsed.body ?? {};
	if ( ( role === undefined ) === ( password === undefined ) ) {
		return jsonResponse( { error: "Send either a role or a password." }, 400 );
	}
	// A slow upload can outlast the session, so check again before writing.
	const stillOwner         = ownerAccess( request );
	if ( "response" in stillOwner ) {
		return stillOwner.response;
	}
	try {
		const result =
			password === undefined
				? setAccountRole( stillOwner.db, username, role, createdAt )
				: await resetAccountPassword( stillOwner.db, username, password, createdAt );
		return result.ok ? jsonResponse( { ok: true } ) : refusalResponse( result );
	} catch ( error ) {
		return accountFailure( "changed", error );
	}
}

export async function DELETE( request: Request, { params }: AccountContext ) {
	const access    = ownerAccess( request );
	if ( "response" in access ) {
		return access.response;
	}
	const createdAt = new URL( request.url ).searchParams.get( "createdAt" );
	if ( !createdAt ) {
		return jsonResponse( { error: "Account creation time required." }, 400 );
	}
	try {
		const result = removeAccount( access.db, ( await params ).username, createdAt );
		return result.ok ? jsonResponse( { ok: true } ) : refusalResponse( result );
	} catch ( error ) {
		return accountFailure( "removed", error );
	}
}
