import {
	candidateFromRows,
	ImportDataError,
	MAX_IMPORT_BYTES,
	MAX_IMPORT_FIELDS,
	MAX_IMPORT_VALUE_BYTES,
	type ImportCandidate,
} from "./model";

const MAX_SQLITE_TABLES = 100;
const MAX_BLOB_BYTES    = Math.floor( ( 3 * MAX_IMPORT_VALUE_BYTES ) / 4 ) - 8;

function quoteIdentifier( value: string ) {
	return `"${ value.replaceAll( '"', '""' ) }"`;
}

function encodeBase64( value: Uint8Array ) {
	let binary = "";
	for ( let offset = 0; offset < value.length; offset += 0x8000 ) {
		binary += String.fromCharCode( ...value.subarray( offset, offset + 0x8000 ) );
	}
	return `base64:${ btoa( binary ) }`;
}

async function openDatabase( data: Uint8Array ) {
	let initSqlJs: ( typeof import( "sql.js" ) )["default"];
	try {
		initSqlJs = ( await import( "sql.js" ) ).default;
	} catch {
		throw new ImportDataError( "sqliteUnavailable" );
	}
	const locateFile =
		typeof window === "undefined"
			? undefined
			: () => new URL( "sql.js/dist/sql-wasm-browser.wasm", import.meta.url ).toString();
	let SQL: Awaited<ReturnType<typeof initSqlJs>>;
	try {
		SQL = await initSqlJs( locateFile ? { locateFile } : undefined );
	} catch ( error ) {
		throw new ImportDataError( "sqliteUnavailable", String( error ) );
	}
	let database: InstanceType<typeof SQL.Database>;
	try {
		database = new SQL.Database( data );
	} catch {
		throw new ImportDataError( "invalidSqlite" );
	}
	try {
		database.exec( "PRAGMA query_only=ON" );
		database.exec( "PRAGMA trusted_schema=OFF" );
		return database;
	} catch {
		database.close();
		throw new ImportDataError( "invalidSqlite" );
	}
}

function tableRows( database: Awaited<ReturnType<typeof openDatabase>> ) {
	const result = database.exec( "PRAGMA main.table_list" )[ 0 ];
	const names  = ( result?.values ?? [] )
		.filter(
			( row ) =>
				row[ 0 ] === "main" &&
				row[ 2 ] === "table" &&
				typeof row[ 1 ] === "string" &&
				!/^sqlite_/i.test( row[ 1 ] )
		)
		.map( ( row ) => String( row[ 1 ] ) );
	if ( names.length > MAX_SQLITE_TABLES ) {
		throw new ImportDataError( "tooManyTables" );
	}
	return names.sort( ( first, second ) => ( first < second ? -1 : first > second ? 1 : 0 ) );
}

export async function inspectSqliteBytes( data: Uint8Array ) {
	if ( data.byteLength > MAX_IMPORT_BYTES ) {
		throw new ImportDataError( "fileTooLarge" );
	}
	const database = await openDatabase( data );
	try {
		const tables = tableRows( database );
		if ( tables.length === 0 ) {
			throw new ImportDataError( "noTables" );
		}
		return tables;
	} catch ( error ) {
		if ( error instanceof ImportDataError ) {
			throw error;
		}
		throw new ImportDataError( "invalidSqlite" );
	} finally {
		database.close();
	}
}

export async function candidateFromSqliteBytes(
	data: Uint8Array,
	tableName: string,
	label: string
): Promise<ImportCandidate> {
	if ( data.byteLength > MAX_IMPORT_BYTES ) {
		throw new ImportDataError( "fileTooLarge" );
	}
	const database = await openDatabase( data );
	try {
		if ( !tableRows( database ).includes( tableName ) ) {
			throw new ImportDataError( "invalidTable" );
		}
		const info                            = database.exec( `PRAGMA main.table_info(${ quoteIdentifier( tableName ) })` )[ 0 ];
		const columns                         = ( info?.values ?? [] )
			.map( ( row ) => ( typeof row[ 1 ] === "string" ? row[ 1 ] : "" ) )
			.filter( Boolean );
		if ( columns.length === 0 ) {
			throw new ImportDataError( "noTableColumns" );
		}
		if ( columns.length > MAX_IMPORT_FIELDS ) {
			throw new ImportDataError( "tooManyFields" );
		}
		const query                           = `SELECT ${ columns.map( quoteIdentifier ).join( ", " ) } FROM ${ quoteIdentifier( tableName ) } LIMIT 1001`;
		const statement                       = database.prepare( query );
		const rows: Record<string, unknown>[] = [];
		try {
			while ( statement.step() ) {
				if ( rows.length >= 1000 ) {
					throw new ImportDataError( "tooManyRows" );
				}
				const values = statement.get( null, { useBigInt: true } );
				const row    = Object.fromEntries(
					columns.map( ( column, index ) => {
						const value = values[ index ];
						if ( value instanceof Uint8Array ) {
							if ( value.byteLength > MAX_BLOB_BYTES ) {
								throw new ImportDataError( "valueTooLarge" );
							}
							return [ column, encodeBase64( value ) ];
						}
						if ( typeof value === "bigint" ) {
							const numeric = Number( value );
							return [ column, Number.isSafeInteger( numeric ) ? numeric : value.toString() ];
						}
						return [ column, value ];
					} )
				);
				rows.push( row );
			}
		} finally {
			statement.free();
		}
		if ( rows.length === 0 ) {
			throw new ImportDataError( "noRows" );
		}
		return candidateFromRows( "sqlite", label, rows );
	} catch ( error ) {
		if ( error instanceof ImportDataError ) {
			throw error;
		}
		throw new ImportDataError( "invalidSqlite" );
	} finally {
		database.close();
	}
}
