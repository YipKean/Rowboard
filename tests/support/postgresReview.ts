import { openPostgres } from "../../src/server/postgres.mjs";
import { workspacePg } from "../../src/server/workspacePg.mjs";
import { createOwner } from "../../src/server/accounts/accountPg.mjs";
import { testAccounts } from "./accounts";
import { racePostgresUrl } from "./racePostgres";

const schema                      = "rowboard_playwright_review";
export const postgresReviewOrigin = "http://127.0.0.1:3105";

function reviewDatabaseUrl() {
	if ( !racePostgresUrl ) {
		return "";
	}
	const url = new URL( racePostgresUrl );
	url.searchParams.set( "options", `-c search_path=${ schema }` );
	return url.href;
}

export const postgresReviewUrl = reviewDatabaseUrl();

/** A schema for the browser checks, separate from the unit-test race schemas. */
export async function preparePostgresReview() {
	if ( !postgresReviewUrl ) {
		return;
	}
	const admin      = openPostgres( racePostgresUrl );
	try {
		await admin.query( `CREATE SCHEMA ${ schema }` );
	} catch ( error ) {
		await admin.close();
		throw error;
	}
	const remove     = async () => {
		try {
			await admin.query( `DROP SCHEMA ${ schema } CASCADE` );
		} finally {
			await admin.close();
		}
	};
	const connection = openPostgres( postgresReviewUrl );
	try {
		const { username, password } = testAccounts.owner;
		const created                = await createOwner( workspacePg( connection ), username, password );
		if ( !created.ok ) {
			throw new Error( "Could not seed the disposable PostgreSQL review account." );
		}
	} catch ( error ) {
		await remove();
		throw error;
	} finally {
		await connection.close();
	}
	return remove;
}
