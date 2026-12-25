/** One SQL statement. `pg` and the engine the tests use both fit. */
export type Query = ( text: string, values?: unknown[] ) => Promise<{ rows: Record<string, unknown>[] }>;

export type Postgres = {
	query: Query;
	/** Runs `work` in one transaction. `work` must use the query function it is given. */
	transaction<T>( work: ( query: Query ) => Promise<T> ): Promise<T>;
};

export function openPostgres( url: string, connectMillis?: number ): Postgres & { close(): Promise<void> };
