// Types for accountPg.mjs (allowJs is off). Keep in sync with that file.
import type { Postgres } from "../postgres.mjs";
import type { AccountRefusal, AccountResult, AccountSummary } from "./accountDb.mjs";

export function createOwner( db: Postgres, username: unknown, password: unknown ): Promise<AccountResult>;
export function resetOwnerPassword( db: Postgres, username: unknown, password: unknown ): Promise<AccountResult>;
export function listAccounts( db: Postgres ): Promise<AccountSummary[]>;
export function createAccount(
	db: Postgres,
	username: unknown,
	password: unknown,
	role: unknown
): Promise<{ ok: true; account: AccountSummary } | AccountRefusal>;
export function setAccountRole(
	db: Postgres,
	username: unknown,
	role: unknown,
	createdAt: string
): Promise<{ ok: true } | AccountRefusal>;
export function resetAccountPassword(
	db: Postgres,
	username: unknown,
	password: unknown,
	createdAt: string
): Promise<{ ok: true } | AccountRefusal>;
export function removeAccount(
	db: Postgres,
	username: unknown,
	createdAt: string
): Promise<{ ok: true } | AccountRefusal>;
