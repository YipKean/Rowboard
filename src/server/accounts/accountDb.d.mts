// Types for accountDb.mjs (allowJs is off). Keep in sync with that file.
import type { DatabaseSync } from "node:sqlite";

export type AccountRole    = "owner" | "editor" | "viewer";
export type AccountResult  = { ok: true; username: string } | { ok: false; reason: string };
export type AccountSummary = { username: string; role: AccountRole; createdAt: string };
export type AccountError   = "username" | "password" | "role" | "taken" | "missing";
export type AccountRefusal = { ok: false; error: AccountError; reason: string };

export const REASONS: Record<"missing" | "noOwner" | "ownerExists" | "taken", string>;
export function refused( error: AccountError, reason: string ): AccountRefusal;
/** The refusal for a role an owner cannot give, or null. */
export function checkManagedRole( value: unknown ): AccountRefusal | null;
/** The username in its stored form, or null when no account can have it. */
export function managedName( value: unknown ): string | null;

export const DATABASE_FILE: string;

export function openAccountDb( dir: string ): DatabaseSync;
export function checkUsername( value: unknown ): AccountResult;
export function checkPassword( value: unknown ): { ok: true } | { ok: false; reason: string };
export function hashPassword( password: string ): Promise<string>;
export function verifyPassword( password: string, stored: string ): Promise<boolean>;
export function createOwner( db: DatabaseSync, username: unknown, password: unknown ): Promise<AccountResult>;
export function resetOwnerPassword(
	db: DatabaseSync,
	username: unknown,
	password: unknown
): Promise<AccountResult>;
export function listAccounts( db: DatabaseSync ): AccountSummary[];
export function createAccount(
	db: DatabaseSync,
	username: unknown,
	password: unknown,
	role: unknown
): Promise<{ ok: true; account: AccountSummary } | AccountRefusal>;
export function setAccountRole(
	db: DatabaseSync,
	username: unknown,
	role: unknown,
	createdAt: string
): { ok: true } | AccountRefusal;
export function resetAccountPassword(
	db: DatabaseSync,
	username: unknown,
	password: unknown,
	createdAt: string
): Promise<{ ok: true } | AccountRefusal>;
export function removeAccount( db: DatabaseSync, username: unknown, createdAt: string ): { ok: true } | AccountRefusal;
