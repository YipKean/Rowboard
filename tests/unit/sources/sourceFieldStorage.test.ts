import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
	fetchSourceFields,
	postSourceFields,
	SourceFieldsSignedOutError,
} from "@/features/sources/sourceFieldStorage";

function fakeFetch( context: TestContext, ...responses: Response[] ) {
	const original = Object.getOwnPropertyDescriptor( globalThis, "fetch" );
	context.after( () => {
		if ( original ) {
			Object.defineProperty( globalThis, "fetch", original );
		}
	} );
	Object.defineProperty( globalThis, "fetch", {
		configurable: true,
		value: async () => responses.shift() ?? new Response( "No response left.", { status: 500 } ),
	} );
}

test( "signed out, the read finds no server copy instead of failing", async ( context ) => {
	fakeFetch( context, Response.json( { signedIn: false }, { status: 401 } ) );
	assert.deepEqual( await fetchSourceFields(), { enabled: false } );
} );

test( "other read failures still throw so the read is retried", async ( context ) => {
	fakeFetch( context, new Response( "Unavailable", { status: 503 } ) );
	await assert.rejects( fetchSourceFields(), /could not be read/ );
} );

test( "a refused post says it was the session, and other failures stay plain errors", async ( context ) => {
	fakeFetch( context, Response.json( {}, { status: 401 } ), Response.json( {}, { status: 500 } ) );
	await assert.rejects( postSourceFields( "notifications", [] ), SourceFieldsSignedOutError );
	await assert.rejects(
		postSourceFields( "notifications", [] ),
		( error ) => error instanceof Error && !( error instanceof SourceFieldsSignedOutError )
	);
} );
