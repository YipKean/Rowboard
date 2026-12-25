declare module "sql.js" {
	type SqlValue     = string | number | bigint | Uint8Array | null;
	type SqlResult    = { columns: string[]; values: SqlValue[][] };
	type SqlStatement = {
		step: () => boolean;
		get: ( params?: null, config?: { useBigInt?: boolean } ) => SqlValue[];
		free: () => void;
	};
	type SqlDatabase  = {
		exec: ( sql: string, params?: null, config?: { useBigInt?: boolean } ) => SqlResult[];
		prepare: ( sql: string ) => SqlStatement;
		export: () => Uint8Array;
		close: () => void;
	};
	type SqlJs        = ( config?: {
		locateFile?: ( file: string ) => string;
	} ) => Promise<{ Database: new ( data?: Uint8Array ) => SqlDatabase }>;
	const initializeSqlJs: SqlJs;
	export default initializeSqlJs;
}
