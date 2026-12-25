import "server-only";
import {
	isLiveSourceId,
	isLiveSourceLabel,
	MAX_LIVE_SOURCES,
	type LiveSource,
} from "@/lib/datasets/liveSources";
import { httpOrigin, receiverOrigin } from "./env";

/** What the phone sends with, and what the browser reads with. */
export type SourceTokens = { uploadToken: string; readToken: string };

// A source is read at an address of its own, or kept by the built-in receiver under its own tokens.
type ConfiguredSource = LiveSource & ( { origin: string } | { tokens: SourceTokens } );

type Setting = { sources: ConfiguredSource[]; problems: string[] };

let current: Setting & { setting: string } = { setting: "", sources: [], problems: [] };

function _entries( setting: string ): unknown[] | null {
	try {
		const value = JSON.parse( setting );
		return Array.isArray( value ) ? value : null;
	} catch {
		return null;
	}
}

function _origin( url: unknown ) {
	try {
		return typeof url === "string" && url ? httpOrigin( url ) : null;
	} catch {
		return null;
	}
}

function _token( value: unknown ) {
	return typeof value === "string" ? value.trim() : "";
}

/** Where a source's records come from, or what its entry needs instead. */
function _place( entry: Record<string, unknown> ) {
	const tokens = { uploadToken: _token( entry.uploadToken ), readToken: _token( entry.readToken ) };
	const origin = _origin( entry.url );
	if ( entry.url === undefined ) {
		return tokens.uploadToken && tokens.readToken
			? { tokens }
			: "needs a url, or an uploadToken and a readToken for the built-in receiver.";
	}
	if ( tokens.uploadToken || tokens.readToken ) {
		return "has a url and tokens. Keep the url, or the tokens for the built-in receiver.";
	}
	return origin ? { origin } : "needs a url with only http(s), a host and a port.";
}

/**
 * The usable entries of LIVE_SOURCES, and what is wrong with the rest. A problem never quotes an
 * address or a token.
 */
export function parseLiveSourceSetting( setting: string ): Setting {
	const sources: ConfiguredSource[] = [];
	const problems: string[]          = [];
	const entries                     = _entries( setting );
	if ( !entries ) {
		return { sources, problems: [ "It is not a JSON list, so none of it is used." ] };
	}
	for ( const [ index, entry ] of entries.entries() ) {
		const { id, label } = ( entry ?? {} ) as Record<string, unknown>;
		const place         = _place( ( entry ?? {} ) as Record<string, unknown> );
		if ( !isLiveSourceId( id ) ) {
			problems.push( `Entry ${ index + 1 } has no usable id.` );
		} else if ( sources.some( ( source ) => source.id === id ) ) {
			problems.push( `"${ id }" is listed twice. The first one is used.` );
		} else if ( !isLiveSourceLabel( label ) ) {
			problems.push( `"${ id }" has no usable label.` );
		} else if ( typeof place === "string" ) {
			problems.push( `"${ id }" ${ place }` );
		} else if ( sources.length === MAX_LIVE_SOURCES ) {
			problems.push( `"${ id }" is over the limit of ${ MAX_LIVE_SOURCES } sources.` );
		} else {
			sources.push( { id, label, ...place } );
		}
	}
	return { sources, problems };
}

function _configured() {
	const setting = process.env.LIVE_SOURCES?.trim() ?? "";
	if ( setting !== current.setting ) {
		const parsed = setting ? parseLiveSourceSetting( setting ) : { sources: [], problems: [] };
		parsed.problems.forEach( ( problem ) => console.warn( `LIVE_SOURCES: ${ problem }` ) );
		current      = { setting, ...parsed };
	}
	return current;
}

/** What the browser may know about the sources beside the first one. */
export function liveSources(): LiveSource[] {
	return _configured().sources.map( ( { id, label } ) => ( { id, label } ) );
}

/** The address to read a source from. No ID means the first source; undefined means no source has one. */
export function sourceOrigin( sourceId: string | null ) {
	if ( sourceId === null ) {
		return receiverOrigin();
	}
	const source = _configured().sources.find( ( { id } ) => id === sourceId );
	return source && "origin" in source ? source.origin : undefined;
}

/**
 * The listed sources the built-in receiver keeps. `complete` is false when an entry was left out, so
 * an unknown token may belong to a source with a mistake in its entry.
 */
export function builtInSources() {
	const { sources, problems } = _configured();
	return {
		sources: sources.flatMap( ( source ) =>
			"tokens" in source ? [ { id: source.id, ...source.tokens } ] : []
		),
		complete: !problems.length,
	};
}
