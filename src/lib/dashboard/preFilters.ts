import { validDays, type Period, type PeriodRule } from "./periods";
export type PreFilterField = {
	id: string;
	label: string;
	type: "lookup" | "text" | "date" | "boolean" | "number";
	options?: string[];
};

export type EmptyOperator = "empty" | "notEmpty";

export type PreFilterCondition =
	| ( { fieldId: string } & PeriodRule )
	| { fieldId: string; operator: EmptyOperator }
	| { fieldId: string; operator: "in"; values: string[] }
	| { fieldId: string; operator: "notIn"; values: string[] }
	| { fieldId: string; operator: "contains" | "equals"; value: string }
	| { fieldId: string; operator: "before" | "after"; value: string }
	| { fieldId: string; operator: "is"; value: boolean }
	| { fieldId: string; operator: ">" | "<" | ">=" | "<=" | "="; value: number };

export type PreFilter = { id: string; label: string; enabled: boolean; conditions: PreFilterCondition[] };

export const MAX_PRE_FILTERS       = 12;
export const MAX_FILTER_CONDITIONS = 8;

export class PreFilterError extends Error {
	constructor(
		public readonly code: "fieldRequired" | "fieldUnavailable" | "invalidCondition" | "invalidFilter",
		message: string,
		public readonly field?: string
	) {
		super( message );
	}
}
export const numericOperators = [ ">", "<", ">=", "<=", "=" ] as const;

export function defaultPreFilters(): PreFilter[] {
	return [
		[ "needs-review", "Needs review" ],
		[ "uncategorised", "Uncategorised" ],
		[ "suggested", "Suggested" ],
	].map( ( [ id, label ] ) => ( {
		id,
		label,
		enabled: true,
		conditions: [ { fieldId: "status", operator: "in", values: [ label ] } ],
	} ) );
}

export function validFilterDate( value: unknown ): value is string {
	if ( typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test( value ) ) {
		return false;
	}
	const date = new Date( `${ value }T00:00:00Z` );
	return Number.isFinite( date.getTime() ) && date.toISOString().slice( 0, 10 ) === value;
}

function isObject( value: unknown ): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray( value );
}

// Discovered source fields are "@" followed by URI-encoded path segments joined with "/".
function validFieldId( value: unknown ): value is string {
	return (
		typeof value === "string" &&
		/^(?:[a-zA-Z0-9][a-zA-Z0-9:_-]{0,119}|@[a-zA-Z0-9%._~!*'()/-]{1,159})$/.test( value )
	);
}

export function isEmptyOperator( operator: unknown ): operator is EmptyOperator {
	return operator === "empty" || operator === "notEmpty";
}

// What a table shows as "—" and a chart groups as "(Missing)". Zero and false are values.
function isEmptyValue( value: unknown ) {
	if ( typeof value === "string" ) {
		return !value.trim();
	}
	return value === null || value === undefined || ( Array.isArray( value ) && value.length === 0 );
}

export function validateCondition( item: unknown, fields?: PreFilterField[] ): PreFilterCondition {
	if ( !isObject( item ) || !validFieldId( item.fieldId ) ) {
		throw new PreFilterError( "fieldRequired", "Choose a field for each condition." );
	}
	const field = fields?.find( ( candidate ) => candidate.id === item.fieldId );
	if ( fields && !field ) {
		throw new PreFilterError( "fieldUnavailable", "A filter field is no longer available." );
	}
	if ( !field || field.type === "date" ) {
		if ( item.operator === "pastDays" && validDays( item.value ) ) {
			return { fieldId: item.fieldId, operator: item.operator, value: item.value };
		}
		if ( item.operator === "thisMonth" || item.operator === "lastMonth" ) {
			return { fieldId: item.fieldId, operator: item.operator };
		}
	}
	if ( isEmptyOperator( item.operator ) ) {
		return { fieldId: item.fieldId, operator: item.operator };
	}
	if (
		( item.operator === "in" || item.operator === "notIn" ) &&
		Array.isArray( item.values ) &&
		item.values.length > 0 &&
		item.values.length <= 100 &&
		item.values.every(
			( option ) =>
				typeof option === "string" &&
				( !field || ( field.type === "lookup" && field.options?.includes( option ) ) )
		) &&
		new Set( item.values ).size === item.values.length
	) {
		return { fieldId: item.fieldId, operator: item.operator, values: item.values as string[] };
	}
	if (
		( item.operator === "contains" || item.operator === "equals" ) &&
		typeof item.value === "string" &&
		item.value.trim().length > 0 &&
		item.value.length <= 500 &&
		( !field || field.type === "text" )
	) {
		return { fieldId: item.fieldId, operator: item.operator, value: item.value.trim() };
	}
	if (
		( item.operator === "before" || item.operator === "after" ) &&
		validFilterDate( item.value ) &&
		( !field || field.type === "date" )
	) {
		return { fieldId: item.fieldId, operator: item.operator, value: item.value };
	}
	if ( item.operator === "is" && typeof item.value === "boolean" && ( !field || field.type === "boolean" ) ) {
		return { fieldId: item.fieldId, operator: "is", value: item.value };
	}
	if (
		numericOperators.includes( item.operator as ( typeof numericOperators )[number] ) &&
		typeof item.value === "number" &&
		Number.isFinite( item.value ) &&
		( !field || field.type === "number" )
	) {
		return {
			fieldId: item.fieldId,
			operator: item.operator as ( typeof numericOperators )[number],
			value: item.value,
		};
	}
	throw new PreFilterError(
		"invalidCondition",
		`Choose a valid condition for ${ field?.label ?? "this field" }.`,
		field?.label
	);
}

export function parsePreFilter( value: unknown, fields?: PreFilterField[] ): PreFilter {
	if (
		!isObject( value ) ||
		typeof value.id !== "string" ||
		!/^[a-z0-9][a-z0-9-]*$/.test( value.id ) ||
		value.id.length > 100 ||
		value.id === "all" ||
		typeof value.label !== "string" ||
		!value.label.trim() ||
		value.label.trim().length > 40 ||
		value.label.trim().toLowerCase() === "all" ||
		typeof value.enabled !== "boolean" ||
		!Array.isArray( value.conditions ) ||
		value.conditions.length === 0 ||
		value.conditions.length > MAX_FILTER_CONDITIONS
	) {
		throw new PreFilterError( "invalidFilter", "Give the filter a name and 1–8 conditions." );
	}
	return {
		id: value.id,
		label: value.label.trim(),
		enabled: value.enabled,
		conditions: value.conditions.map( ( item ) => validateCondition( item, fields ) ),
	};
}

export function restorePreFilters(
	value: unknown,
	fields: PreFilterField[],
	tableIds: string[] = [ "daily", "monthly" ]
): Record<string, PreFilter[]> {
	if ( value === undefined ) {
		return Object.fromEntries( tableIds.map( ( id ) => [ id, defaultPreFilters() ] ) );
	}
	if ( !isObject( value ) ) {
		throw new Error( "Invalid saved pre-filters." );
	}
	const result: Record<string, PreFilter[]> = {};
	for ( const view of tableIds ) {
		const items    = value[ view ];
		if ( !Array.isArray( items ) || items.length > MAX_PRE_FILTERS ) {
			throw new Error( "Invalid saved pre-filters." );
		}
		const filters  = items.map( ( item ) => parsePreFilter( item, fields ) );
		if (
			new Set( filters.map( ( item ) => item.id ) ).size !== filters.length ||
			new Set( filters.map( ( item ) => item.label.toLowerCase() ) ).size !== filters.length
		) {
			throw new Error( "Pre-filter names and identities must be unique." );
		}
		result[ view ] = filters;
	}
	return result;
}

export function matchesPreFilter(
	filter: PreFilter,
	valueFor: ( fieldId: string ) => unknown,
	periods?: ReadonlyMap<PreFilterCondition, Period>
): boolean {
	return matchesConditions( filter.conditions, valueFor, periods );
}

export function matchesConditions(
	conditions: PreFilterCondition[],
	valueFor: ( fieldId: string ) => unknown,
	periods?: ReadonlyMap<PreFilterCondition, Period>
): boolean {
	return conditions.every( ( condition ) => {
		const value = valueFor( condition.fieldId );
		if (
			condition.operator === "pastDays" ||
			condition.operator === "thisMonth" ||
			condition.operator === "lastMonth"
		) {
			const range = periods?.get( condition );
			return !!range && validFilterDate( value ) && value >= range.start && value < range.end;
		}
		if ( condition.operator === "empty" || condition.operator === "notEmpty" ) {
			return isEmptyValue( value ) === ( condition.operator === "empty" );
		}
		if ( condition.operator === "in" || condition.operator === "notIn" ) {
			const overlaps = ( Array.isArray( value ) ? value : [ value ] ).some(
				( item ) => typeof item === "string" && condition.values.includes( item )
			);
			return condition.operator === "in" ? overlaps : isEmptyValue( value ) || !overlaps;
		}
		if ( condition.operator === "contains" ) {
			return (
				typeof value === "string" &&
				value.toLocaleLowerCase().includes( condition.value.toLocaleLowerCase() )
			);
		}
		if ( condition.operator === "equals" ) {
			return (
				typeof value === "string" &&
				value.trim().toLocaleLowerCase() === condition.value.trim().toLocaleLowerCase()
			);
		}
		if ( condition.operator === "is" ) {
			return value === condition.value;
		}
		if ( condition.operator === "before" || condition.operator === "after" ) {
			if ( !validFilterDate( value ) ) {
				return false;
			}
			return condition.operator === "before" ? value < condition.value : value > condition.value;
		}
		if ( typeof value !== "number" || !Number.isFinite( value ) ) {
			return false;
		}
		switch ( condition.operator ) {
			case ">":
				return value > condition.value;
			case "<":
				return value < condition.value;
			case ">=":
				return value >= condition.value;
			case "<=":
				return value <= condition.value;
			case "=":
				return value === condition.value;
		}
	} );
}
