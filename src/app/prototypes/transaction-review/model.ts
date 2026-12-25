import { defaultPreFilters, restorePreFilters, type PreFilter, type PreFilterField } from "./preFilters";
import {
	defaultViewLayouts,
	restoreViewLayouts,
	tableItems,
	MAX_NUMBER_PREFIX_LENGTH,
	type ViewLayout,
	type ViewLayouts,
} from "./tableLayouts";
import type {
	LookupDefinition,
	LookupOption,
	LookupSuggestionRule,
	LookupSuggestionSettings,
} from "@/lib/review/types";

export const STORAGE_KEY = "general-data-dashboard.prototype.transaction-review.v1";

export const BASE_CATEGORIES                  = [ "Food", "Petrol", "Parking", "Entertainment" ] as const;
export const MAX_ADDED_TRANSACTIONS           = 100;
export const MAX_USER_LOOKUPS                 = 12;
export const MAX_LOOKUP_VALUES                = 30;
export const MAX_LOOKUP_NAME_LENGTH           = 40;
export const MAX_LOOKUP_VALUE_LENGTH          = 40;
export const TRANSACTION_CATEGORIES_LOOKUP_ID = "transaction-categories";
export const TRANSACTION_TAGS_LOOKUP_ID       = "transaction-tags";
export const PROJECTS_LOOKUP_ID               = "projects";
export const CATEGORY_LOOKUP_FIELD_ID         = "category";

const COMMON_CATEGORIES                  = [
	"Groceries",
	"Tolls",
	"Public transport",
	"Ride-hailing",
	"Housing",
	"Utilities",
	"Shopping",
	"Healthcare",
	"Insurance",
	"Education",
	"Travel",
	"Subscriptions",
	"Income",
	"Transfers",
	"Refunds",
];
const TRANSACTION_TAGS: LookupDefinition = {
	id: TRANSACTION_TAGS_LOOKUP_ID,
	name: "Transaction tags",
	values: [
		"Personal",
		"Work",
		"Recurring",
		"One-off",
		"Shared expense",
		"Receipt needed",
		"Tax records",
		"Gift",
	],
};

export type Category  = string;
export type FieldType = "single-select" | "multi-select" | "boolean" | "text" | "number" | "date" | "lookup";

export type Transaction = {
	id: string;
	merchant: string;
	amount: number;
	date: string;
	automaticCategory: Category | null;
	suggestion: Category | null;
};

export type FieldDefinition = {
	id: string;
	label: string;
	type: FieldType;
	options: string[];
	optionsFromCategories: boolean;
	lookupId?: string;
	prefix?: string;
};

export type LookupAssignment = {
	optionId: string | null;
	origin: "suggestion" | "manual" | "exact_rule" | null;
	confirmation: "pending" | "confirmed" | null;
	matchedRuleId?: string;
	matchedTerm?: string;
	sourceFingerprint?: string;
	suppressedFingerprint?: string;
};

export type MerchantRule = { merchant: string; category: Category };

export type PrototypeState = {
	version: 1;
	categories: Category[];
	manualOverrides: Record<string, Category | null>;
	ruleAssignments: Record<string, Category>;
	annotations: Record<string, Record<string, unknown>>;
	lookupOptions: Record<string, LookupOption[]>;
	suggestionSettings: Record<string, LookupSuggestionSettings>;
	lookupAssignments: Record<string, Record<string, LookupAssignment>>;
	reviewStatusOverrides: Record<string, "needs-review" | "reviewed">;
	fields: FieldDefinition[];
	lookups: LookupDefinition[];
	rules: MerchantRule[];
	visibility: Record<string, string[]>;
	fieldOrder: Record<string, string[]>;
	preFilters: Record<string, PreFilter[]>;
	viewLayouts: ViewLayouts;
	addedTransactions: Transaction[];
};

export const TRANSACTIONS: Transaction[] = [
	{
		id: "tx-001",
		merchant: "Shell Jalan Ampang",
		amount: 86.4,
		date: "2026-10-02",
		automaticCategory: "Petrol",
		suggestion: null,
	},
	{
		id: "tx-002",
		merchant: "Shell Jalan Ampang",
		amount: 42.8,
		date: "2026-10-03",
		automaticCategory: "Petrol",
		suggestion: null,
	},
	{
		id: "tx-003",
		merchant: "DBKL Parking Plaza",
		amount: 12,
		date: "2026-10-03",
		automaticCategory: "Parking",
		suggestion: null,
	},
	{
		id: "tx-004",
		merchant: "Touch ‘n Go Parking",
		amount: 8.5,
		date: "2026-10-04",
		automaticCategory: "Parking",
		suggestion: null,
	},
	{
		id: "tx-005",
		merchant: "TGV Cinemas 1 Utama",
		amount: 36,
		date: "2026-10-04",
		automaticCategory: "Entertainment",
		suggestion: null,
	},
	{
		id: "tx-006",
		merchant: "Village Grocer Bangsar",
		amount: 68.2,
		date: "2026-10-05",
		automaticCategory: "Food",
		suggestion: null,
	},
	{
		id: "tx-007",
		merchant: "Brew & Crumb, PJ",
		amount: 24.6,
		date: "2026-10-06",
		automaticCategory: null,
		suggestion: "Food",
	},
	{
		id: "tx-008",
		merchant: "Brew & Crumb, PJ",
		amount: 17.5,
		date: "2026-10-07",
		automaticCategory: null,
		suggestion: "Food",
	},
	{
		id: "tx-009",
		merchant: "Grab Malaysia",
		amount: 29.8,
		date: "2026-10-08",
		automaticCategory: null,
		suggestion: null,
	},
	{
		id: "tx-010",
		merchant: "Kedai Buku Ilham",
		amount: 45,
		date: "2026-10-09",
		automaticCategory: null,
		suggestion: null,
	},
	{
		id: "tx-011",
		merchant: "Petronas Jalan Gasing",
		amount: 75,
		date: "2026-10-10",
		automaticCategory: "Petrol",
		suggestion: null,
	},
	{
		id: "tx-012",
		merchant: "Kopi Tepi Taman",
		amount: 15.9,
		date: "2026-10-11",
		automaticCategory: null,
		suggestion: "Food",
	},
];

export const BASE_FIELDS: FieldDefinition[] = [
	{ id: "reimbursable", label: "Reimbursable", type: "boolean", options: [], optionsFromCategories: false },
	{ id: "notes", label: "Notes", type: "text", options: [], optionsFromCategories: false },
];

export const CATEGORY_FIELD: FieldDefinition = {
	id: CATEGORY_LOOKUP_FIELD_ID,
	label: "Category",
	type: "lookup",
	lookupId: TRANSACTION_CATEGORIES_LOOKUP_ID,
	options: [],
	optionsFromCategories: false,
};

export const PROJECTS = [ "Atlas launch", "Client onboarding", "Office move", "Quarterly planning" ] as const;

export function countUserLookups( lookups: LookupDefinition[] ) {
	return lookups.filter( ( { id } ) => id !== PROJECTS_LOOKUP_ID && id !== TRANSACTION_TAGS_LOOKUP_ID ).length;
}

function withStarterLookups( state: PrototypeState ): PrototypeState {
	const savedCategories   = new Set( state.categories.map( ( category ) => category.toLocaleLowerCase() ) );
	const missingCategories = COMMON_CATEGORIES.filter(
		( category ) => !savedCategories.has( category.toLocaleLowerCase() )
	);
	const categories        = [ ...state.categories, ...missingCategories ].slice( 0, MAX_LOOKUP_VALUES );
	const hasTags           = state.lookups.some(
		( { id, name } ) =>
			id === TRANSACTION_TAGS_LOOKUP_ID ||
			name.toLocaleLowerCase() === TRANSACTION_TAGS.name.toLocaleLowerCase()
	);
	const lookups           = hasTags
		? state.lookups
		: [ ...state.lookups, { ...TRANSACTION_TAGS, values: [ ...TRANSACTION_TAGS.values ] } ];
	return {
		...state,
		categories,
		lookups,
		lookupOptions: createLookupOptionRegistry( { categories, lookups }, state.lookupOptions ),
	};
}

export function createDefaultState(): PrototypeState {
	return withStarterLookups( {
		version: 1,
		categories: [ ...BASE_CATEGORIES ],
		manualOverrides: {},
		ruleAssignments: {},
		annotations: {},
		lookupOptions: {},
		suggestionSettings: {},
		lookupAssignments: {},
		reviewStatusOverrides: {},
		fields: [],
		lookups: [ { id: PROJECTS_LOOKUP_ID, name: "Projects", values: [ ...PROJECTS ] } ],
		rules: [],
		visibility: { daily: [ "reimbursable", "notes" ], monthly: [ "notes" ] },
		addedTransactions: [],
		fieldOrder: {},
		viewLayouts: defaultViewLayouts(),
		preFilters: { daily: defaultPreFilters(), monthly: defaultPreFilters() },
	} );
}

function withoutKey<T>( values: Record<string, T>, key: string ) {
	return Object.fromEntries( Object.entries( values ).filter( ( [ id ] ) => id !== key ) );
}

export function deleteCustomField( state: PrototypeState, fieldId: string ): PrototypeState {
	if ( !state.fields.some( ( field ) => field.id === fieldId ) ) {
		return state;
	}
	const suggestionSettings = withoutKey( state.suggestionSettings, fieldId );
	// Charts use a fixed schema, so only tables can reference a custom field.
	const clearPin           = ( layout: ViewLayout ): ViewLayout => ( {
		items: layout.items.map( ( item ) =>
			item.kind === "table" && item.mobilePinnedFields?.includes( fieldId )
				? { ...item, mobilePinnedFields: item.mobilePinnedFields.filter( ( pin ) => pin !== fieldId ) }
				: item
		),
	} );
	for ( const [ id, settings ] of Object.entries( suggestionSettings ) ) {
		const sourceFieldIds     = settings.sourceFieldIds.filter( ( sourceId ) => sourceId !== fieldId );
		suggestionSettings[ id ] = {
			...settings,
			sourceFieldIds,
			enabled: settings.enabled && sourceFieldIds.length > 0,
		};
	}
	return {
		...state,
		fields: state.fields.filter( ( field ) => field.id !== fieldId ),
		viewLayouts: {
			daily: clearPin( state.viewLayouts.daily ),
			monthly: clearPin( state.viewLayouts.monthly ),
		},
		annotations: Object.fromEntries(
			Object.entries( state.annotations ).map( ( [ id, values ] ) => [ id, withoutKey( values, fieldId ) ] )
		),
		lookupAssignments: Object.fromEntries(
			Object.entries( state.lookupAssignments ).map( ( [ id, values ] ) => [ id, withoutKey( values, fieldId ) ] )
		),
		suggestionSettings,
		visibility: Object.fromEntries(
			Object.entries( state.visibility ).map( ( [ id, fields ] ) => [
				id,
				fields.filter( ( id ) => id !== fieldId ),
			] )
		),
		fieldOrder: Object.fromEntries(
			Object.entries( state.fieldOrder ).map( ( [ id, fields ] ) => [
				id,
				fields.filter( ( id ) => id !== fieldId ),
			] )
		),
		preFilters: Object.fromEntries(
			Object.entries( state.preFilters ).map( ( [ id, filters ] ) => [
				id,
				filters.filter(
					( filter ) => !filter.conditions.some( ( condition ) => condition.fieldId === fieldId )
				),
			] )
		),
	};
}

function optionIdFor( lookupId: string, label: string ) {
	let first  = 2166136261;
	let second = 5381;
	for ( const character of `${ lookupId }\u0000${ label }` ) {
		const point = character.codePointAt( 0 )!;
		first       = Math.imul( first ^ point, 16777619 ) >>> 0;
		second      = ( Math.imul( second, 33 ) ^ point ) >>> 0;
	}
	return `option-${ first.toString( 16 ).padStart( 8, "0" ) }${ second.toString( 16 ).padStart( 8, "0" ) }`;
}

export function createLookupOptionRegistry(
	state: Pick<PrototypeState, "categories" | "lookups">,
	previous: Record<string, LookupOption[]> = {}
): Record<string, LookupOption[]> {
	const lists = [ { id: TRANSACTION_CATEGORIES_LOOKUP_ID, values: state.categories }, ...state.lookups ];
	return Object.fromEntries(
		lists.map( ( lookup ) => {
			const existing = previous[ lookup.id ] ?? [];
			return [
				lookup.id,
				lookup.values.map( ( label ) => ( {
					id:
						existing.find( ( option ) => option.label === label )?.id ??
						optionIdFor( lookup.id, label ),
					label,
				} ) ),
			];
		} )
	);
}

export function relabelLookupOptionInRegistry(
	registry: Record<string, LookupOption[]>,
	lookupId: string,
	optionId: string,
	label: string
) {
	const trimmed = label.trim();
	const options = registry[ lookupId ];
	if ( !options?.some( ( option ) => option.id === optionId ) ) {
		throw new Error( "Lookup option is no longer available." );
	}
	if (
		!trimmed ||
		options.some(
			( option ) =>
				option.id !== optionId && option.label.toLocaleLowerCase() === trimmed.toLocaleLowerCase()
		)
	) {
		throw new Error( "Lookup option labels must be non-empty and unique." );
	}
	return {
		...registry,
		[ lookupId ]: options.map( ( option ) =>
			option.id === optionId ? { ...option, label: trimmed } : option
		),
	};
}

function parseLookupOptionRegistry( input: unknown, state: Pick<PrototypeState, "categories" | "lookups"> ) {
	if ( input === undefined ) {
		return createLookupOptionRegistry( state );
	}
	if ( !isObject( input ) ) {
		throw new Error( "Invalid saved lookup options" );
	}
	const previous: Record<string, LookupOption[]> = {};
	for ( const [ lookupId, rawOptions ] of Object.entries( input ) ) {
		if ( !Array.isArray( rawOptions ) ) {
			throw new Error( "Invalid saved lookup options" );
		}
		previous[ lookupId ] = rawOptions.map( ( raw ) => {
			if (
				!isObject( raw ) ||
				typeof raw.id !== "string" ||
				!/^option-[a-f0-9]{16}$/i.test( raw.id ) ||
				typeof raw.label !== "string"
			) {
				throw new Error( "Invalid saved lookup options" );
			}
			return { id: raw.id, label: raw.label };
		} );
	}
	const registry                                 = createLookupOptionRegistry( state, previous );
	const identities                               = Object.values( registry )
		.flat()
		.map( ( option ) => option.id );
	if ( new Set( identities ).size !== identities.length ) {
		throw new Error( "Duplicate saved lookup option IDs" );
	}
	return registry;
}

function parseSuggestionSettings(
	input: unknown,
	fields: FieldDefinition[],
	lookupOptions: Record<string, LookupOption[]>
) {
	if ( input === undefined ) {
		return {};
	}
	if ( !isObject( input ) ) {
		throw new Error( "Invalid saved suggestion settings" );
	}
	const knownFields                                      = new Map( fields.map( ( field ) => [ field.id, field ] ) );
	const validSources                                     = new Set( [
		"merchant",
		...fields.filter( ( field ) => field.type === "text" ).map( ( field ) => field.id ),
	] );
	const result: Record<string, LookupSuggestionSettings> = {};
	for ( const [ fieldId, raw ] of Object.entries( input ) ) {
		if ( !isObject( raw ) || typeof raw.lookupId !== "string" || typeof raw.enabled !== "boolean" ) {
			throw new Error( "Invalid saved suggestion settings" );
		}
		const field                         = knownFields.get( fieldId );
		const lookupId                      =
			fieldId === CATEGORY_LOOKUP_FIELD_ID
				? TRANSACTION_CATEGORIES_LOOKUP_ID
				: field?.type === "lookup"
					? field.lookupId
					: undefined;
		if ( !lookupId || lookupId !== raw.lookupId ) {
			throw new Error( "Suggestion settings refer to an unavailable lookup field" );
		}
		if (
			!Array.isArray( raw.sourceFieldIds ) ||
			!raw.sourceFieldIds.every( ( id ) => typeof id === "string" && validSources.has( id ) ) ||
			new Set( raw.sourceFieldIds ).size !== raw.sourceFieldIds.length ||
			!Array.isArray( raw.rules )
		) {
			throw new Error( "Invalid saved suggestion source fields" );
		}
		const availableOptions              = new Set( ( lookupOptions[ lookupId ] ?? [] ).map( ( option ) => option.id ) );
		const rules: LookupSuggestionRule[] = raw.rules.map( ( rule ) => {
			if (
				!isObject( rule ) ||
				typeof rule.id !== "string" ||
				typeof rule.optionId !== "string" ||
				!availableOptions.has( rule.optionId ) ||
				rule.match !== "contains" ||
				!Array.isArray( rule.keywords ) ||
				!rule.keywords.every( ( item ) => typeof item === "string" && item.trim() && item.length <= 100 )
			) {
				throw new Error( "Saved suggestion rule refers to an unavailable option" );
			}
			return {
				id: rule.id,
				optionId: rule.optionId,
				keywords: [ ...new Set( ( rule.keywords as string[] ).map( ( item ) => item.trim() ) ) ],
				match: "contains",
			};
		} );
		if (
			new Set( rules.map( ( rule ) => rule.id ) ).size !== rules.length ||
			new Set( rules.map( ( rule ) => rule.optionId ) ).size !== rules.length
		) {
			throw new Error( "Duplicate saved suggestion rules" );
		}
		result[ fieldId ]                   = {
			lookupId,
			enabled: raw.enabled,
			sourceFieldIds: raw.sourceFieldIds as string[],
			rules,
		};
	}
	return result;
}

function parseLookupAssignments(
	input: unknown,
	validIds: Set<string>,
	fields: FieldDefinition[],
	lookupOptions: Record<string, LookupOption[]>
) {
	if ( input === undefined ) {
		return {};
	}
	if ( !isObject( input ) ) {
		throw new Error( "Invalid saved lookup assignments" );
	}
	const fieldsById                                  = new Map( fields.map( ( field ) => [ field.id, field ] ) );
	const result: PrototypeState["lookupAssignments"] = {};
	for ( const [ transactionId, rawAssignments ] of Object.entries( input ) ) {
		if ( !validIds.has( transactionId ) || !isObject( rawAssignments ) ) {
			throw new Error( "Invalid saved lookup assignment record" );
		}
		const assignments: Record<string, LookupAssignment> = {};
		for ( const [ fieldId, raw ] of Object.entries( rawAssignments ) ) {
			const lookupId         =
				fieldId === CATEGORY_LOOKUP_FIELD_ID
					? TRANSACTION_CATEGORIES_LOOKUP_ID
					: fieldsById.get( fieldId )?.type === "lookup"
						? fieldsById.get( fieldId )?.lookupId
						: undefined;
			if ( !lookupId || !isObject( raw ) ) {
				throw new Error( "Lookup assignment refers to an unavailable field" );
			}
			const available        = new Set( ( lookupOptions[ lookupId ] ?? [] ).map( ( option ) => option.id ) );
			if (
				!(
					raw.optionId === null ||
					( typeof raw.optionId === "string" && available.has( raw.optionId ) )
				) ||
				!(
					raw.origin === null || [ "suggestion", "manual", "exact_rule" ].includes( String( raw.origin ) )
				) ||
				!( raw.confirmation === null || [ "pending", "confirmed" ].includes( String( raw.confirmation ) ) ) ||
				![ "matchedRuleId", "matchedTerm", "sourceFingerprint", "suppressedFingerprint" ].every(
					( key ) => !( key in raw ) || typeof raw[ key ] === "string"
				)
			) {
				throw new Error( "Invalid saved lookup assignment" );
			}
			assignments[ fieldId ] = raw as LookupAssignment;
		}
		result[ transactionId ]                             = assignments;
	}
	return result;
}

export function allTransactions( state: PrototypeState ): Transaction[] {
	return [ ...TRANSACTIONS, ...state.addedTransactions ];
}

export function allLookups( state: PrototypeState ): LookupDefinition[] {
	return [
		{ id: TRANSACTION_CATEGORIES_LOOKUP_ID, name: "Transaction categories", values: state.categories },
		...state.lookups,
	];
}

function fieldOptionsFromLists(
	field: FieldDefinition,
	categories: Category[],
	lookups: LookupDefinition[]
): string[] {
	if ( field.lookupId === TRANSACTION_CATEGORIES_LOOKUP_ID ) {
		return categories;
	}
	if ( field.lookupId ) {
		return lookups.find( ( lookup ) => lookup.id === field.lookupId )?.values ?? [];
	}
	if ( field.optionsFromCategories ) {
		return categories;
	}
	if ( field.type === "lookup" ) {
		return [ ...PROJECTS ];
	}
	return field.options;
}

export function fieldOptions( field: FieldDefinition, state: PrototypeState ): string[] {
	return fieldOptionsFromLists( field, state.categories, state.lookups );
}

export function preFilterFields(
	state: Pick<PrototypeState, "fields" | "categories" | "lookups">
): PreFilterField[] {
	const fields: PreFilterField[] = [
		{
			id: "status",
			label: "Status",
			type: "lookup",
			options: [ "Needs review", "Uncategorised", "Suggested", "Auto", "Reviewed" ],
		},
		{ id: "category", label: "Category", type: "lookup", options: state.categories },
		{ id: "date", label: "Date created", type: "date" },
		{ id: "amount", label: "Amount", type: "number" },
	];
	for ( const field of [ ...BASE_FIELDS, ...state.fields ] ) {
		if ( field.type === "text" ) {
			continue;
		}
		const isLookup = [ "lookup", "single-select", "multi-select" ].includes( field.type );
		fields.push( {
			id: field.id,
			label: field.label,
			type: isLookup ? "lookup" : ( field.type as "date" | "number" | "boolean" ),
			...( isLookup ? { options: fieldOptionsFromLists( field, state.categories, state.lookups ) } : {} ),
		} );
	}
	return fields;
}

function isObject( value: unknown ): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray( value );
}

function uniqueStrings( values: unknown[] ): values is string[] {
	const normalized = values.map( ( value ) =>
		typeof value === "string" ? value.trim().toLocaleLowerCase() : ""
	);
	return normalized.every( Boolean ) && new Set( normalized ).size === normalized.length;
}

function parseTransaction( value: unknown ): Transaction {
	if ( !isObject( value ) ) {
		throw new Error( "Invalid demo transaction" );
	}
	if (
		typeof value.id !== "string" ||
		!/^added-[a-z0-9-]+$/i.test( value.id ) ||
		typeof value.merchant !== "string" ||
		!value.merchant.trim() ||
		value.merchant.length > 100 ||
		typeof value.amount !== "number" ||
		!Number.isFinite( value.amount ) ||
		value.amount < 0 ||
		typeof value.date !== "string" ||
		!/^\d{4}-\d{2}-\d{2}$/.test( value.date ) ||
		!( value.automaticCategory === null || typeof value.automaticCategory === "string" ) ||
		!( value.suggestion === null || typeof value.suggestion === "string" )
	) {
		throw new Error( "Invalid demo transaction" );
	}
	return {
		id: value.id,
		merchant: value.merchant.trim(),
		amount: value.amount,
		date: value.date,
		automaticCategory: value.automaticCategory,
		suggestion: value.suggestion,
	};
}

function parseField( value: unknown ): FieldDefinition {
	if ( !isObject( value ) ) {
		throw new Error( "Invalid custom field" );
	}
	const types: FieldType[] = [
		"single-select",
		"multi-select",
		"boolean",
		"text",
		"number",
		"date",
		"lookup",
	];
	if (
		typeof value.id !== "string" ||
		!/^field-[a-z0-9-]+$/i.test( value.id ) ||
		typeof value.label !== "string" ||
		!value.label.trim() ||
		value.label.length > 40 ||
		!types.includes( value.type as FieldType ) ||
		!Array.isArray( value.options ) ||
		!value.options.every(
			( option ) => typeof option === "string" && option.trim().length > 0 && option.length <= 40
		) ||
		typeof value.optionsFromCategories !== "boolean"
	) {
		throw new Error( "Invalid custom field" );
	}
	const type               = value.type as FieldType;
	if (
		value.prefix !== undefined &&
		( type !== "number" ||
			typeof value.prefix !== "string" ||
			value.prefix.length > MAX_NUMBER_PREFIX_LENGTH )
	) {
		throw new Error( "Invalid numeric prefix" );
	}
	if ( "lookupId" in value && ( typeof value.lookupId !== "string" || !value.lookupId.trim() ) ) {
		throw new Error( "Invalid custom field lookup" );
	}
	const lookupId           =
		typeof value.lookupId === "string"
			? value.lookupId
			: type === "lookup"
				? PROJECTS_LOOKUP_ID
				: undefined;
	const choiceType         = [ "single-select", "multi-select", "lookup" ].includes( type );
	if ( lookupId && ( !choiceType || value.optionsFromCategories || value.options.length > 0 ) ) {
		throw new Error( "Invalid custom field lookup" );
	}
	if ( !choiceType && value.optionsFromCategories ) {
		throw new Error( "Invalid custom field options" );
	}
	if (
		[ "single-select", "multi-select" ].includes( type ) &&
		!lookupId &&
		!value.optionsFromCategories &&
		( value.options.length < 1 || value.options.length > 20 || !uniqueStrings( value.options ) )
	) {
		throw new Error( "Invalid custom field options" );
	}
	if (
		( type === "boolean" ||
			type === "text" ||
			type === "number" ||
			type === "date" ||
			type === "lookup" ) &&
		value.options.length > 0
	) {
		throw new Error( "Unexpected custom field options" );
	}
	return {
		id: value.id,
		label: value.label.trim(),
		type,
		options: value.options.map( ( option ) => option.trim() ),
		optionsFromCategories: value.optionsFromCategories,
		...( value.prefix !== undefined ? { prefix: value.prefix.trim() } : {} ),
		...( lookupId ? { lookupId } : {} ),
	};
}

function parseLookup( value: unknown ): LookupDefinition {
	if ( !isObject( value ) ) {
		throw new Error( "Invalid saved lookup" );
	}
	if (
		typeof value.id !== "string" ||
		( value.id !== PROJECTS_LOOKUP_ID &&
			value.id !== TRANSACTION_TAGS_LOOKUP_ID &&
			!/^lookup-[a-z0-9-]+$/i.test( value.id ) ) ||
		value.id.length > 100 ||
		typeof value.name !== "string" ||
		!value.name.trim() ||
		value.name.trim().length > MAX_LOOKUP_NAME_LENGTH ||
		!Array.isArray( value.values ) ||
		value.values.length > MAX_LOOKUP_VALUES ||
		!uniqueStrings( value.values ) ||
		value.values.some( ( item ) => typeof item !== "string" || item.trim().length > MAX_LOOKUP_VALUE_LENGTH )
	) {
		throw new Error( "Invalid saved lookup" );
	}
	if ( value.id === PROJECTS_LOOKUP_ID && value.values.length === 0 ) {
		throw new Error( "Invalid saved Projects lookup" );
	}
	return { id: value.id, name: value.name.trim(), values: value.values.map( ( item ) => item.trim() ) };
}

function parseLookups( input: unknown ): LookupDefinition[] {
	if ( input === undefined ) {
		return [ { id: PROJECTS_LOOKUP_ID, name: "Projects", values: [ ...PROJECTS ] } ];
	}
	if ( !Array.isArray( input ) || input.length < 1 || input.length > MAX_USER_LOOKUPS + 2 ) {
		throw new Error( "Invalid saved lookups" );
	}
	const lookups = input.map( parseLookup );
	if (
		countUserLookups( lookups ) > MAX_USER_LOOKUPS ||
		lookups.filter( ( lookup ) => lookup.id === PROJECTS_LOOKUP_ID ).length !== 1 ||
		lookups.some( ( lookup ) => lookup.id === TRANSACTION_CATEGORIES_LOOKUP_ID ) ||
		new Set( lookups.map( ( lookup ) => lookup.id ) ).size !== lookups.length
	) {
		throw new Error( "Invalid saved lookup identities" );
	}
	const names   = [ "Transaction categories", ...lookups.map( ( lookup ) => lookup.name ) ].map( ( name ) =>
		name.trim().toLocaleLowerCase()
	);
	if ( new Set( names ).size !== names.length ) {
		throw new Error( "Duplicate saved lookup names" );
	}
	return lookups;
}

function validFieldValue(
	field: FieldDefinition,
	value: unknown,
	categories: string[],
	lookups: LookupDefinition[]
) {
	const options = fieldOptionsFromLists( field, categories, lookups );
	switch ( field.type ) {
		case "boolean":
			return typeof value === "boolean";
		case "text":
			return typeof value === "string" && value.length <= 2000;
		case "number":
			return value === null || ( typeof value === "number" && Number.isFinite( value ) );
		case "date":
			return value === null || ( typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test( value ) );
		case "single-select":
			return typeof value === "string" && ( value === "" || options.includes( value ) );
		case "multi-select":
			return (
				Array.isArray( value ) &&
				value.every( ( item ) => typeof item === "string" && options.includes( item ) ) &&
				new Set( value ).size === value.length
			);
		case "lookup":
			return typeof value === "string" && ( value === "" || options.includes( value ) );
	}
}

export function restoreState( raw: string ): PrototypeState {
	const value: unknown                                                 = JSON.parse( raw );
	if ( !isObject( value ) || value.version !== 1 ) {
		throw new Error( "Unsupported saved prototype version" );
	}
	if ( !Array.isArray( value.categories ) || !uniqueStrings( value.categories ) ) {
		throw new Error( "Invalid saved categories" );
	}
	const categories                                                     = value.categories;
	if (
		!BASE_CATEGORIES.every( ( category ) => categories.includes( category ) ) ||
		categories.length > MAX_LOOKUP_VALUES
	) {
		throw new Error( "Invalid saved categories" );
	}
	const lookups                                                        = parseLookups( value.lookups );
	if ( !Array.isArray( value.fields ) || value.fields.length > 12 ) {
		throw new Error( "Invalid saved fields" );
	}
	const fields                                                         = value.fields.map( parseField );
	const fieldIds                                                       = [ ...BASE_FIELDS, ...fields ].map( ( field ) => field.id );
	const fieldLabels                                                    = [ ...BASE_FIELDS, ...fields ].map( ( field ) => field.label.trim().toLowerCase() );
	if ( new Set( fieldIds ).size !== fieldIds.length || new Set( fieldLabels ).size !== fieldLabels.length ) {
		throw new Error( "Duplicate saved fields" );
	}
	const lookupIds                                                      = new Set( [ TRANSACTION_CATEGORIES_LOOKUP_ID, ...lookups.map( ( lookup ) => lookup.id ) ] );
	if ( fields.some( ( field ) => field.lookupId && !lookupIds.has( field.lookupId ) ) ) {
		throw new Error( "Unknown saved field lookup" );
	}
	const lookupOptions                                                  = parseLookupOptionRegistry( value.lookupOptions, { categories, lookups } );
	const suggestionSettings                                             = parseSuggestionSettings(
		value.suggestionSettings,
		[ ...BASE_FIELDS, ...fields ],
		lookupOptions
	);
	const addedTransactions                                              = Array.isArray( value.addedTransactions )
		? value.addedTransactions.map( parseTransaction )
		: null;
	if ( !addedTransactions || addedTransactions.length > MAX_ADDED_TRANSACTIONS ) {
		throw new Error( "Invalid saved transactions" );
	}
	const transactions                                                   = [ ...TRANSACTIONS, ...addedTransactions ];
	const transactionIds                                                 = transactions.map( ( transaction ) => transaction.id );
	if ( new Set( transactionIds ).size !== transactionIds.length ) {
		throw new Error( "Duplicate saved transactions" );
	}
	const validIds                                                       = new Set( transactionIds );
	const lookupAssignments                                              = parseLookupAssignments(
		value.lookupAssignments,
		validIds,
		fields,
		lookupOptions
	);
	const reviewStatusOverrides: PrototypeState["reviewStatusOverrides"] = {};
	if ( value.reviewStatusOverrides !== undefined ) {
		if ( !isObject( value.reviewStatusOverrides ) ) {
			throw new Error( "Invalid saved review statuses" );
		}
		for ( const [ id, status ] of Object.entries( value.reviewStatusOverrides ) ) {
			if ( !validIds.has( id ) || ( status !== "needs-review" && status !== "reviewed" ) ) {
				throw new Error( "Invalid saved review statuses" );
			}
			reviewStatusOverrides[ id ] = status;
		}
	}
	const parseCategoryRecord                                            = <T extends string | null>(
		input: unknown,
		nullable: boolean
	): Record<string, T> => {
		if ( !isObject( input ) ) {
			throw new Error( "Invalid saved transaction values" );
		}
		const result: Record<string, T> = {};
		for ( const [ id, category ] of Object.entries( input ) ) {
			if (
				!validIds.has( id ) ||
				( !( nullable && category === null ) &&
					( typeof category !== "string" || !categories.includes( category ) ) )
			) {
				throw new Error( "Invalid saved transaction category" );
			}
			result[ id ] = category as T;
		}
		return result;
	};
	const manualOverrides                                                = parseCategoryRecord<Category | null>( value.manualOverrides, true );
	const ruleAssignments                                                = parseCategoryRecord<Category>( value.ruleAssignments, false );
	if ( !isObject( value.annotations ) ) {
		throw new Error( "Invalid saved annotations" );
	}
	const annotations: PrototypeState["annotations"]                     = {};
	for ( const [ id, entry ] of Object.entries( value.annotations ) ) {
		if ( !validIds.has( id ) || !isObject( entry ) ) {
			throw new Error( "Invalid saved annotations" );
		}
		const values: Record<string, unknown> = {};
		for ( const [ fieldId, fieldValue ] of Object.entries( entry ) ) {
			const field       = [ ...BASE_FIELDS, ...fields ].find( ( item ) => item.id === fieldId );
			if ( !field || !validFieldValue( field, fieldValue, categories, lookups ) ) {
				throw new Error( "Invalid saved field value" );
			}
			values[ fieldId ] = fieldValue;
		}
		annotations[ id ]                     = values;
	}
	if ( !Array.isArray( value.rules ) ) {
		throw new Error( "Invalid saved rules" );
	}
	const rules                                                          = value.rules.map( ( rule ): MerchantRule => {
		if (
			!isObject( rule ) ||
			typeof rule.merchant !== "string" ||
			!rule.merchant.trim() ||
			rule.merchant.length > 100 ||
			typeof rule.category !== "string" ||
			!categories.includes( rule.category )
		) {
			throw new Error( "Invalid saved merchant rule" );
		}
		return { merchant: rule.merchant.trim(), category: rule.category };
	} );
	if ( new Set( rules.map( ( rule ) => rule.merchant ) ).size !== rules.length ) {
		throw new Error( "Duplicate saved merchant rules" );
	}
	if ( !isObject( value.visibility ) ) {
		throw new Error( "Invalid saved view settings" );
	}
	const visibility                                                     = {} as PrototypeState["visibility"];
	const viewLayouts                                                    = restoreViewLayouts(
		value.viewLayouts,
		[ "date", "amount", CATEGORY_LOOKUP_FIELD_ID, ...fieldIds ],
		categories
	);
	// Only tables own visibility, field order and pre-filters; a view may hold
	// charts alone.
	const tableIds                                                       = Object.values( viewLayouts ).flatMap( ( layout ) =>
		tableItems( layout ).map( ( table ) => table.id )
	);
	const fieldOrder: PrototypeState["fieldOrder"]                       = {};
	if ( value.fieldOrder !== undefined ) {
		if ( !isObject( value.fieldOrder ) ) {
			throw new Error( "Invalid saved field order" );
		}
		for ( const [ tableId, ids ] of Object.entries( value.fieldOrder ) ) {
			if (
				!tableIds.includes( tableId ) ||
				!Array.isArray( ids ) ||
				!ids.every(
					( id ) =>
						typeof id === "string" && ( id === CATEGORY_LOOKUP_FIELD_ID || fieldIds.includes( id ) )
				) ||
				new Set( ids ).size !== ids.length
			) {
				throw new Error( "Invalid saved field order" );
			}
			fieldOrder[ tableId ] = ids;
		}
	}
	for ( const view of tableIds ) {
		const fieldsForView = value.visibility[ view ];
		if (
			!Array.isArray( fieldsForView ) ||
			!fieldsForView.every( ( fieldId ) => typeof fieldId === "string" && fieldIds.includes( fieldId ) ) ||
			new Set( fieldsForView ).size !== fieldsForView.length
		) {
			throw new Error( "Invalid saved field visibility" );
		}
		visibility[ view ]  = fieldsForView;
	}
	return withStarterLookups( {
		version: 1,
		categories,
		manualOverrides,
		ruleAssignments,
		annotations,
		lookupOptions,
		suggestionSettings,
		lookupAssignments,
		reviewStatusOverrides,
		fields,
		lookups,
		rules,
		visibility,
		fieldOrder,
		viewLayouts,
		preFilters: restorePreFilters(
			value.preFilters,
			preFilterFields( { fields, categories, lookups } ),
			tableIds
		),
		addedTransactions,
	} );
}

export function orderedFieldIdsForTable(
	state: Pick<PrototypeState, "fields" | "fieldOrder">,
	tableId: string
) {
	const ids     = [
		CATEGORY_LOOKUP_FIELD_ID,
		...BASE_FIELDS.map( ( field ) => field.id ),
		...state.fields.map( ( field ) => field.id ),
	];
	const ordered = ( state.fieldOrder[ tableId ] ?? [] ).filter( ( id ) => ids.includes( id ) );
	return [ ...ordered, ...ids.filter( ( id ) => !ordered.includes( id ) ) ];
}
