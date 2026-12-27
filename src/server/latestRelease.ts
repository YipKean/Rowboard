import "server-only";
import { isNewerVersion, releaseVersion } from "@/lib/version/version";

const TAGS_URL  = "https://api.github.com/repos/YipKean/Rowboard/tags";
const KEEP_MS   = 60 * 60 * 1000;
const PER_PAGE  = 100;
const MAX_PAGES = 10;

let cached: { version: string | null; expiresAt: number } | undefined;
let pending: Promise<string | null> | undefined;

function retryAt( response: Response ) {
	if ( response.status !== 429 && response.status !== 403 ) {
		return 0;
	}
	const retryAfter = response.headers.get( "retry-after" ) ?? "";
	const retryDate  = /^[0-9]+$/.test( retryAfter )
		? Date.now() + Number( retryAfter ) * 1000
		: Date.parse( retryAfter );
	const reset      = Number( response.headers.get( "x-ratelimit-reset" ) ) * 1000;
	return Math.max( Number.isFinite( retryDate ) ? retryDate : 0, Number.isFinite( reset ) ? reset : 0 );
}

async function readLatest() {
	const signal              = AbortSignal.timeout( 8000 );
	let newest: string | null = null;
	for ( let page = 1; page <= MAX_PAGES; page++ ) {
		const response      = await fetch( `${ TAGS_URL }?per_page=${ PER_PAGE }&page=${ page }`, {
			headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
			cache: "no-store",
			credentials: "omit",
			redirect: "error",
			signal,
		} );
		if ( !response.ok ) {
			return { version: null, retryAt: retryAt( response ) };
		}
		const tags: unknown = await response.json();
		if ( !Array.isArray( tags ) || tags.length > PER_PAGE ) {
			break;
		}
		for ( const tag of tags ) {
			if ( !tag || typeof tag.name !== "string" ) {
				return { version: null, retryAt: 0 };
			}
			const candidate = releaseVersion( tag.name );
			if ( candidate && ( newest === null || isNewerVersion( candidate, newest ) ) ) {
				newest = candidate;
			}
		}
		const hasNext       = /;\s*rel="next"/.test( response.headers.get( "link" ) ?? "" );
		if ( tags.length < PER_PAGE && !hasNext ) {
			return { version: newest, retryAt: 0 };
		}
	}
	return { version: null, retryAt: 0 };
}

/** One anonymous scan per process per hour, including failed scans. */
export function latestRelease() {
	if ( cached && Date.now() < cached.expiresAt ) {
		return Promise.resolve( cached.version );
	}
	pending ??= readLatest()
		.catch( () => ( { version: null, retryAt: 0 } ) )
		.then( ( { version, retryAt } ) => {
			cached = { version, expiresAt: Math.max( Date.now() + KEEP_MS, retryAt ) };
			return version;
		} )
		.finally( () => {
			pending = undefined;
		} );
	return pending;
}
