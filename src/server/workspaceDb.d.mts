import type { DatabaseSync } from "node:sqlite";

export const DATABASE_FILE: string;
export function openWorkspaceDb( dir: string ): DatabaseSync;
export function inTransaction<T>( db: DatabaseSync, work: () => T ): T;
