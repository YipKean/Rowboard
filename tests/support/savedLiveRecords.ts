import { expect, type Page } from "@playwright/test";

/**
 * Waits until this browser has saved records of `count` live tables. A table shows its records without
 * waiting for the save, so a reload or a closed page right after that can come first.
 */
export async function waitForSavedRecords( page: Page, count = 1 ) {
	await expect.poll( () => page.evaluate( _savedTableCount ) ).toBe( count );
}

// Runs in the page. Looks up the names first: opening a database that is not there would create it empty.
async function _savedTableCount() {
	const databases = await indexedDB.databases();
	const counts    = databases
		.map( ( { name = "" } ) => name )
		.filter( ( name ) => name.startsWith( "general-data-dashboard.live-records.v1" ) )
		.map(
			( name ) =>
				new Promise<number>( ( resolve, reject ) => {
					const open     = indexedDB.open( name );
					open.onerror   = () => reject( open.error );
					open.onsuccess = () => {
						const count     = open.result.transaction( "datasets" ).objectStore( "datasets" ).count();
						open.result.close();
						count.onsuccess = () => resolve( count.result );
						count.onerror   = () => reject( count.error );
					};
				} )
		);
	return ( await Promise.all( counts ) ).reduce( ( total, count ) => total + count, 0 );
}
