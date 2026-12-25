import "server-only";
import * as sqliteAccounts from "./accounts/accountDb.mjs";
import * as postgresAccounts from "./accounts/accountPg.mjs";
import { loginLimits } from "./accounts/loginLimits";
import { postgresLoginLimits } from "./accounts/loginLimitsPg";
import { login, loginWith, logout, sessionUser, type SessionUser } from "./accounts/sessions";
import {
	lockedSessionUser,
	postgresLogout,
	postgresSessions,
	postgresSessionUser,
} from "./accounts/sessionsPg";
import { keepsInDatabase } from "./dataDir.mjs";
import { postgresDocuments } from "./documentPg";
import type { DocumentStorage } from "./documentStore";
import { dataDir, fileDocuments } from "./fileStore";
import type { Postgres } from "./postgres.mjs";
import { postgresDatabase } from "./postgresDatabase";
import { postgresSourceTokens } from "./sourceTokenPg";
import { sourceTokens, sqliteSourceTokens } from "./sourceTokenStore";
import { workspaceDatabase } from "./workspaceDatabase";
import { workspacePg } from "./workspacePg.mjs";

export type Workspace = ReturnType<typeof fileWorkspace> | ReturnType<typeof postgresWorkspace>;

/** Throws when this user, or nobody, may not save. */
type SaveCheck        = ( user: SessionUser | null ) => void;
type SaveWork<Result> = ( documents: DocumentStorage ) => Promise<Result>;

type Row<Result>          = Result | Promise<Result>;
/** The account functions accountDb.mjs and accountPg.mjs share. */
type AccountFunctions<Db> = {
	listAccounts( db: Db ): Row<sqliteAccounts.AccountSummary[]>;
	createAccount(
		db: Db,
		username: unknown,
		password: unknown,
		role: unknown
	): Promise<{ ok: true; account: sqliteAccounts.AccountSummary } | sqliteAccounts.AccountRefusal>;
	setAccountRole( db: Db, username: unknown, role: unknown, createdAt: string ): Row<Changed>;
	resetAccountPassword( db: Db, username: unknown, password: unknown, createdAt: string ): Promise<Changed>;
	removeAccount( db: Db, username: unknown, createdAt: string ): Row<Changed>;
};
type Changed              = { ok: true } | sqliteAccounts.AccountRefusal;

function _accounts<Db>( functions: AccountFunctions<Db>, open: () => Db ) {
	return {
		list: async () => functions.listAccounts( open() ),
		create: async ( username: unknown, password: unknown, role: unknown ) =>
			functions.createAccount( open(), username, password, role ),
		setRole: async ( username: unknown, role: unknown, createdAt: string ) =>
			functions.setAccountRole( open(), username, role, createdAt ),
		resetPassword: async ( username: unknown, password: unknown, createdAt: string ) =>
			functions.resetAccountPassword( open(), username, password, createdAt ),
		remove: async ( username: unknown, createdAt: string ) =>
			functions.removeAccount( open(), username, createdAt ),
	};
}

// Vercel refuses requests and responses above 4.5 MB before this code sees them. This leaves room for the
// text around a document, whether a megabyte there is 1,000,000 or 1,048,576 bytes.
const HOSTED_MAX_BYTES = 4_400_000;

/** The workspace kept in the folder `dir`: a SQLite database and JSON files. */
export function fileWorkspace( dir: string ) {
	/** Runs `work`, whose writes are stored only while the token's user passes `check`. */
	async function save<Result>( token: string | undefined, check: SaveCheck, work: SaveWork<Result> ) {
		const checkNow = () => check( sessionUser( dir, token ) );
		checkNow();
		return work( fileDocuments( dir, checkNow ) );
	}

	return {
		sessionUser: async ( token: string | undefined ) => sessionUser( dir, token ),
		login: ( username: unknown, password: unknown, address: string ) =>
			login( dir, username, password, address, loginLimits ),
		logout: async ( token: string | undefined ) => logout( dir, token ),
		accounts: _accounts( sqliteAccounts, () => workspaceDatabase( dir ) ),
		documents: fileDocuments( dir ),
		sourceTokens: sourceTokens( sqliteSourceTokens( dir ) ),
		save,
		/** The largest request the host lets through. */
		maxRequestBytes: Infinity,
		/** The folder with the shared imports. Null when every browser keeps its own. */
		importsDir: dir as string | null,
	};
}

/** The workspace kept in PostgreSQL, for hosts without a disk. Imported files stay in each browser. */
export function postgresWorkspace( connection: Postgres ) {
	const db       = workspacePg( connection );
	const sessions = postgresSessions( db );
	const limits   = postgresLoginLimits( db );

	// The check comes after the writes, which may wait for another save. Until the commit, the account
	// cannot change any more. Account changes lock no documents, so they never wait for a waiting save.
	function save<Result>( token: string | undefined, check: SaveCheck, work: SaveWork<Result> ) {
		return db.transaction( async ( query ) => {
			const result = await work( postgresDocuments( { query } ) );
			check( await lockedSessionUser( query, token ) );
			return result;
		} );
	}

	return {
		sessionUser: ( token: string | undefined ) => postgresSessionUser( db, token ),
		login: ( username: unknown, password: unknown, address: string ) =>
			loginWith( sessions, limits, username, password, address ),
		logout: ( token: string | undefined ) => postgresLogout( db, token ),
		accounts: _accounts( postgresAccounts, () => db ),
		documents: postgresDocuments( db ),
		sourceTokens: sourceTokens( postgresSourceTokens( db ) ),
		save,
		maxRequestBytes: HOSTED_MAX_BYTES,
		importsDir: null,
	};
}

async function _noDatabase(): Promise<never> {
	throw new Error( "DATA_DIR=database needs DATABASE_URL." );
}

let connected: { url: string; workspace: Workspace } | null = null;

function _databaseWorkspace( url: string ) {
	if ( connected?.url !== url ) {
		// Without an address every request fails. Answering "off" instead would open the page to anyone.
		const db  = url ? postgresDatabase( url ) : { query: _noDatabase, transaction: _noDatabase };
		connected = { url, workspace: postgresWorkspace( db ) };
	}
	return connected.workspace;
}

/** The workspace DATA_DIR names, or null when it is `off` and each browser keeps its own. */
export function currentWorkspace(): Workspace | null {
	if ( keepsInDatabase( process.env.DATA_DIR ) ) {
		return _databaseWorkspace( process.env.DATABASE_URL?.trim() ?? "" );
	}
	const dir = dataDir();
	return dir ? fileWorkspace( dir ) : null;
}
