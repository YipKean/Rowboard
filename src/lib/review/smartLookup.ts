import type { LookupOption, LookupSuggestionRule, LookupSuggestionSettings } from "./types";

// Room for the longest valid rule file, so Copy JSON always imports back: 30 options of 100
// keywords of 100 characters, each character escaped to six ("\u0001"), pretty-printed, plus
// labels and source field IDs (about 1.85 million characters). The text is read in one pass.
export const MAX_RULE_JSON_LENGTH = 2_000_000;
export const MAX_RULE_KEYWORDS    = 100;

type LookupRuleIssue =
	| {
			code:
				| "size"
				| "invalidJson"
				| "invalidVersion"
				| "invalidSources"
				| "invalidRules"
				| "invalidName"
				| "valueLimit"
				| "noRules";
	  }
	| { code: "unknownSource" | "mergeLimit"; label: string }
	| { code: "valueLabel"; position: number }
	| {
			code:
				| "ruleObject"
				| "ambiguousOption"
				| "unknownOption"
				| "invalidMatch"
				| "keywordCount"
				| "blankKeyword"
				| "longKeyword"
				| "invalidKeyword";
			position: number;
	  }
	| { code: "repeatedOption"; position: number; label: string };

export class LookupRuleError extends Error {
	constructor(
		public readonly issue: LookupRuleIssue,
		message: string
	) {
		super( message );
	}
}

export type LookupMatch =
	| { kind: "none"; fingerprint: string }
	| { kind: "single"; optionId: string; ruleId: string; term: string; fingerprint: string }
	| { kind: "multiple"; optionIds: string[]; terms: string[]; fingerprint: string };

export type ParsedRuleImport = {
	settings: Omit<LookupSuggestionSettings, "lookupId">;
	duplicateKeywords: number;
	conflicts: string[];
};

export type RuleImportOutcome = {
	settings: LookupSuggestionSettings | null;
	newKeywords: number;
	existingKeywords: number;
	duplicateKeywordsRemoved: number;
	currentKeywordsRemoved: number;
	optionGroups: number;
	keywordCount: number;
	conflicts: string[];
	error?: string;
	issue?: LookupRuleIssue;
};

export type LookupRuleImportPreview = {
	imported: ParsedRuleImport;
	merge: RuleImportOutcome;
	replace: RuleImportOutcome;
};

export function normalizeMatchText( value: unknown ) {
	if ( typeof value !== "string" ) {
		return "";
	}
	return value
		.normalize( "NFKC" )
		.toLocaleLowerCase()
		.replace( /[^\p{L}\p{N}]+/gu, " " )
		.trim()
		.replace( /\s+/g, " " );
}

function compact( value: string ) {
	return value.replace( /[^\p{L}\p{N}]/gu, "" );
}

type PreparedKeyword = {
	term: string;
	padded: string;
	// Only a one-word, three-character keyword can match through an apostrophe abbreviation.
	stem: string | null;
};
type PreparedRule    = { ruleId: string; optionId: string; keywords: PreparedKeyword[] };
type PreparedSource  = { padded: string; raw: string; tokens?: string[] };

// Keyed by the rules array, not the settings object: a field on its list's rules gets a
// new settings object per match but the list's array. A saved change builds a new array.
const preparedRules = new WeakMap<LookupSuggestionRule[], PreparedRule[]>();

function _prepareKeyword( term: string ): PreparedKeyword | null {
	const normalized = normalizeMatchText( term );
	if ( !normalized ) {
		return null;
	}
	const compacted  = compact( normalized );
	const isStem     = !normalized.includes( " " ) && Array.from( compacted ).length === 3;
	return { term, padded: ` ${ normalized } `, stem: isStem ? compacted : null };
}

function _preparedRulesFor( rules: LookupSuggestionRule[] ) {
	const cached   = preparedRules.get( rules );
	if ( cached ) {
		return cached;
	}
	const prepared = rules.map( ( rule ) => ( {
		ruleId: rule.id,
		optionId: rule.optionId,
		keywords: rule.keywords.flatMap( ( term ) => _prepareKeyword( term ) ?? [] ),
	} ) );
	preparedRules.set( rules, prepared );
	return prepared;
}

function _prepareSource( value: unknown ): PreparedSource | null {
	const raw        = String( value ?? "" );
	const normalized = normalizeMatchText( raw );
	return normalized ? { padded: ` ${ normalized } `, raw } : null;
}

function _apostropheTokens( source: PreparedSource ) {
	source.tokens ??=
		source.raw
			.normalize( "NFKC" )
			.toLocaleLowerCase()
			.match( /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu ) ?? [];
	return source.tokens;
}

function _keywordMatches( source: PreparedSource, keyword: PreparedKeyword ) {
	if ( source.padded.includes( keyword.padded ) ) {
		return true;
	}
	const stem = keyword.stem;
	return (
		stem !== null &&
		_apostropheTokens( source ).some( ( token ) => /['’]/u.test( token ) && compact( token ).startsWith( stem ) )
	);
}

function fingerprint(
	sources: Record<string, unknown>,
	settings: Pick<LookupSuggestionSettings, "sourceFieldIds" | "rules">
) {
	return JSON.stringify( {
		sourceFieldIds: settings.sourceFieldIds,
		sources: settings.sourceFieldIds.map( ( id ) => [ id, sources[ id ] ?? "" ] ),
		rules: settings.rules.map( ( rule ) => [ rule.id, rule.optionId, rule.keywords ] ),
	} );
}

export function matchLookupSuggestion(
	sources: Record<string, unknown>,
	settings: LookupSuggestionSettings
): LookupMatch {
	const sourceFingerprint = fingerprint( sources, settings );
	if ( !settings.enabled ) {
		return { kind: "none", fingerprint: sourceFingerprint };
	}
	const matches           = new Map<string, { ruleId: string; term: string }>();
	const preparedSources   = settings.sourceFieldIds.flatMap( ( id ) => _prepareSource( sources[ id ] ) ?? [] );
	for ( const rule of _preparedRulesFor( settings.rules ) ) {
		const keyword = rule.keywords.find( ( item ) =>
			preparedSources.some( ( source ) => _keywordMatches( source, item ) )
		);
		if ( keyword && !matches.has( rule.optionId ) ) {
			matches.set( rule.optionId, { ruleId: rule.ruleId, term: keyword.term } );
		}
	}
	if ( matches.size === 0 ) {
		return { kind: "none", fingerprint: sourceFingerprint };
	}
	if ( matches.size === 1 ) {
		const [ optionId, match ] = [ ...matches.entries() ][ 0 ];
		return { kind: "single", optionId, ...match, fingerprint: sourceFingerprint };
	}
	return {
		kind: "multiple",
		optionIds: [ ...matches.keys() ],
		terms: [ ...matches.values() ].map( ( match ) => match.term ),
		fingerprint: sourceFingerprint,
	};
}

function isObject( value: unknown ): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray( value );
}

function normalizeSettingsRules( rules: LookupSuggestionRule[] ) {
	return rules.map( ( rule ) => ( { ...rule, keywords: rule.keywords.map( ( keyword ) => keyword.trim() ) } ) );
}

export function exportLookupRulesJson( settings: LookupSuggestionSettings, options: LookupOption[] ) {
	const labels = new Map( options.map( ( option ) => [ option.id, option.label ] ) );
	return JSON.stringify(
		{
			version: 1,
			sourceFields: settings.sourceFieldIds,
			rules: settings.rules.map( ( rule ) => ( {
				option: labels.get( rule.optionId ),
				keywords: rule.keywords,
				match: rule.match,
			} ) ),
		},
		null,
		2
	);
}

// Checks a rule file's size, JSON syntax and version.
export function readRulesJson( input: string ): Record<string, unknown> {
	if ( input.length > MAX_RULE_JSON_LENGTH ) {
		throw new LookupRuleError(
			{ code: "size" },
			`JSON must be ${ MAX_RULE_JSON_LENGTH } characters or fewer.`
		);
	}
	let value: unknown;
	try {
		value = JSON.parse( input );
	} catch {
		throw new LookupRuleError( { code: "invalidJson" }, "Enter valid JSON." );
	}
	if ( !isObject( value ) || value.version !== 1 ) {
		throw new LookupRuleError( { code: "invalidVersion" }, "JSON must be an object with version 1." );
	}
	return value;
}

export type RuleEntry = { option: LookupOption; keywords: string[] };

// The rules in a rule file, one per option. `optionFor` finds the option a rule
// names and returns null for an unknown one.
export function parseRuleEntries(
	rawRules: unknown,
	maxRules: number,
	optionFor: ( label: string, position: number ) => LookupOption | null
) {
	if ( !Array.isArray( rawRules ) || rawRules.length > maxRules ) {
		throw new LookupRuleError(
			{ code: "invalidRules" },
			"rules must be a list with no more than one rule per option."
		);
	}
	const seenOptions          = new Set<string>();
	// The options each keyword belongs to, counted by ID: a label may itself contain "|".
	const owners               = new Map<string, LookupOption[]>();
	let duplicateKeywords      = 0;
	const entries: RuleEntry[] = [];
	for ( const [ index, raw ] of rawRules.entries() ) {
		const position           = index + 1;
		if ( !isObject( raw ) ) {
			throw new LookupRuleError(
				{ code: "ruleObject", position },
				`Rule ${ position } must be an object.`
			);
		}
		if ( "option" in raw && "category" in raw ) {
			throw new LookupRuleError(
				{ code: "ambiguousOption", position },
				`Rule ${ position } must use option or category, not both.`
			);
		}
		const label              = raw.option ?? raw.category;
		const option             = typeof label === "string" ? optionFor( label, position ) : null;
		if ( !option ) {
			throw new LookupRuleError(
				{ code: "unknownOption", position },
				`Rule ${ position } names an unknown option.`
			);
		}
		if ( seenOptions.has( option.id ) ) {
			throw new LookupRuleError(
				{ code: "repeatedOption", position, label: option.label },
				`Rule ${ position } repeats option “${ option.label }”.`
			);
		}
		seenOptions.add( option.id );
		if ( raw.match !== "contains" ) {
			throw new LookupRuleError(
				{ code: "invalidMatch", position },
				`Rule ${ position } must use match “contains”.`
			);
		}
		if (
			!Array.isArray( raw.keywords ) ||
			!raw.keywords.every( ( keyword ) => typeof keyword === "string" ) ||
			raw.keywords.length > MAX_RULE_KEYWORDS
		) {
			throw new LookupRuleError(
				{ code: "keywordCount", position },
				`Rule ${ position } needs up to ${ MAX_RULE_KEYWORDS } text keywords.`
			);
		}
		const keywords: string[] = [];
		for ( const rawKeyword of raw.keywords as string[] ) {
			const keyword    = rawKeyword.trim();
			if ( !keyword ) {
				throw new LookupRuleError(
					{ code: "blankKeyword", position },
					`Rule ${ position } contains a blank keyword.`
				);
			}
			if ( keyword.length > 100 ) {
				throw new LookupRuleError(
					{ code: "longKeyword", position },
					`Rule ${ position } has a keyword longer than 100 characters.`
				);
			}
			const normalized = normalizeMatchText( keyword );
			if ( !normalized ) {
				throw new LookupRuleError(
					{ code: "invalidKeyword", position },
					`Rule ${ position } contains a keyword with no letters or numbers.`
				);
			}
			if ( keywords.some( ( item ) => normalizeMatchText( item ) === normalized ) ) {
				duplicateKeywords += 1;
				continue;
			}
			keywords.push( keyword );
			owners.set( normalized, [ ...( owners.get( normalized ) ?? [] ), option ] );
		}
		entries.push( { option, keywords } );
	}
	const shared               = [ ...owners.values() ].filter( ( items ) => items.length > 1 );
	return {
		entries,
		duplicateKeywords,
		conflicts: shared.map( ( items ) => items.map( ( item ) => item.label ).join( "|" ) ),
	};
}

export function parseLookupRulesJson(
	input: string,
	options: LookupOption[],
	availableSourceFields: string[]
): ParsedRuleImport {
	const value                                     = readRulesJson( input );
	if (
		!Array.isArray( value.sourceFields ) ||
		!value.sourceFields.every( ( field ) => typeof field === "string" ) ||
		value.sourceFields.length === 0 ||
		new Set( value.sourceFields ).size !== value.sourceFields.length
	) {
		throw new LookupRuleError(
			{ code: "invalidSources" },
			"sourceFields must be a list of unique field IDs."
		);
	}
	const sourceFields                              = value.sourceFields as string[];
	const unknownSource                             = sourceFields.find( ( field ) => !availableSourceFields.includes( field ) );
	if ( unknownSource ) {
		throw new LookupRuleError(
			{ code: "unknownSource", label: unknownSource },
			`Unknown source field “${ unknownSource }”.`
		);
	}
	const byLabel                                   = new Map( options.map( ( option ) => [ option.label, option ] ) );
	const { entries, duplicateKeywords, conflicts } = parseRuleEntries(
		value.rules,
		options.length,
		( label ) => byLabel.get( label ) ?? null
	);
	return {
		settings: { enabled: true, sourceFieldIds: sourceFields, rules: entries.map( ruleFor ) },
		duplicateKeywords,
		conflicts,
	};
}

export function ruleFor( { option, keywords }: RuleEntry ): LookupSuggestionRule {
	return { id: `rule-${ option.id }`, optionId: option.id, keywords, match: "contains" };
}

export function mergeLookupRules(
	current: LookupSuggestionSettings,
	incoming: Omit<LookupSuggestionSettings, "lookupId">,
	mode: "merge" | "replace"
): LookupSuggestionSettings {
	if ( mode === "replace" ) {
		return { ...current, ...incoming, rules: normalizeSettingsRules( incoming.rules ) };
	}
	const merged = new Map( current.rules.map( ( rule ) => [ rule.optionId, rule ] ) );
	for ( const rule of incoming.rules ) {
		const previous = merged.get( rule.optionId );
		const keywords = [ ...( previous?.keywords ?? [] ) ];
		for ( const keyword of rule.keywords ) {
			if ( !keywords.some( ( item ) => normalizeMatchText( item ) === normalizeMatchText( keyword ) ) ) {
				keywords.push( keyword );
			}
		}
		if ( keywords.length > MAX_RULE_KEYWORDS ) {
			throw new LookupRuleError(
				{ code: "mergeLimit", label: rule.optionId },
				`Option ${ rule.optionId } would exceed ${ MAX_RULE_KEYWORDS } keywords.`
			);
		}
		merged.set( rule.optionId, { ...rule, keywords } );
	}
	return {
		...current,
		enabled: true,
		sourceFieldIds: [ ...new Set( [ ...current.sourceFieldIds, ...incoming.sourceFieldIds ] ) ],
		rules: [ ...merged.values() ],
	};
}

function countKeywords( rules: LookupSuggestionRule[] ) {
	return rules.reduce( ( count, rule ) => count + rule.keywords.length, 0 );
}

function conflictsForRules( rules: LookupSuggestionRule[], options: LookupOption[] ) {
	const labels = new Map( options.map( ( option ) => [ option.id, option.label ] ) );
	const order  = new Map( options.map( ( option, index ) => [ option.id, index ] ) );
	const owners = new Map<string, Set<string>>();
	for ( const rule of rules ) {
		for ( const keyword of rule.keywords ) {
			const normalized        = normalizeMatchText( keyword );
			if ( !normalized ) {
				continue;
			}
			const optionsForKeyword = owners.get( normalized ) ?? new Set<string>();
			optionsForKeyword.add( rule.optionId );
			owners.set( normalized, optionsForKeyword );
		}
	}
	return [
		...new Set(
			[ ...owners.values() ]
				.filter( ( optionIds ) => optionIds.size > 1 )
				.map( ( optionIds ) =>
					[ ...optionIds ]
						.sort(
							( left, right ) =>
								( order.get( left ) ?? Number.MAX_SAFE_INTEGER ) -
								( order.get( right ) ?? Number.MAX_SAFE_INTEGER )
						)
						.map( ( optionId ) => labels.get( optionId ) ?? optionId )
						.join( "|" )
				)
		),
	];
}

export function previewLookupRuleImport(
	current: LookupSuggestionSettings,
	imported: ParsedRuleImport,
	options: LookupOption[]
): LookupRuleImportPreview {
	const currentTerms         = new Map(
		current.rules.map( ( rule ) => [ rule.optionId, new Set( rule.keywords.map( normalizeMatchText ) ) ] )
	);
	const existingKeywords     = imported.settings.rules.reduce(
		( count, rule ) =>
			count +
			rule.keywords.filter( ( keyword ) =>
				currentTerms.get( rule.optionId )?.has( normalizeMatchText( keyword ) )
			).length,
		0
	);
	const incomingKeywordCount = countKeywords( imported.settings.rules );
	const currentKeywordCount  = countKeywords( current.rules );
	const newKeywords          = incomingKeywordCount - existingKeywords;
	const outcome              = ( mode: "merge" | "replace" ): RuleImportOutcome => {
		try {
			const settings = mergeLookupRules( current, imported.settings, mode );
			return {
				settings,
				newKeywords,
				existingKeywords,
				duplicateKeywordsRemoved:
					imported.duplicateKeywords + ( mode === "merge" ? existingKeywords : 0 ),
				currentKeywordsRemoved: mode === "replace" ? currentKeywordCount - existingKeywords : 0,
				optionGroups: settings.rules.length,
				keywordCount: countKeywords( settings.rules ),
				conflicts: conflictsForRules( settings.rules, options ),
			};
		} catch ( error ) {
			return {
				settings: null,
				newKeywords,
				existingKeywords,
				duplicateKeywordsRemoved: imported.duplicateKeywords,
				currentKeywordsRemoved: 0,
				optionGroups: 0,
				keywordCount: 0,
				conflicts: [],
				issue: error instanceof LookupRuleError ? error.issue : undefined,
				error:
					error instanceof Error
						? error.message
						: "This import cannot be merged with the current rules.",
			};
		}
	};
	return { imported, merge: outcome( "merge" ), replace: outcome( "replace" ) };
}
