import {
	DASHBOARD_CONFIG_VERSION,
	parseDashboardConfig,
	serializeDashboardConfig,
	type DashboardConfig,
	type DashboardViewConfig,
} from "@/lib/dashboard/contracts";
import type { DatasetDefinition } from "@/lib/datasets/contracts";

/** `raw` as a view this build can open, with only the keys the format knows; null for anything else. */
export function validatedView( raw: unknown ): DashboardViewConfig | null {
	if ( !raw || typeof raw !== "object" || Array.isArray( raw ) ) {
		return null;
	}
	const id = ( raw as { id?: unknown } ).id;
	if ( typeof id !== "string" ) {
		return null;
	}
	try {
		const config     = parseDashboardConfig( {
			version: DASHBOARD_CONFIG_VERSION,
			activeViewId: id,
			views: [ raw ],
		} );
		if ( !config ) {
			return null;
		}
		const normalized = JSON.parse( serializeDashboardConfig( config ) ) as DashboardConfig;
		return normalized.views[ 0 ] ?? null;
	} catch {
		return null;
	}
}

/** True when both are valid views with the same keys and values. */
export function sameView( left: unknown, right: unknown ): boolean {
	const first  = validatedView( left );
	const second = validatedView( right );
	return !!first && !!second && _sameValue( first, second );
}

function _sameValue( left: unknown, right: unknown ): boolean {
	if ( left === right ) {
		return true;
	}
	if ( !left || !right || typeof left !== "object" || typeof right !== "object" ) {
		return false;
	}
	if ( Array.isArray( left ) !== Array.isArray( right ) ) {
		return false;
	}
	const leftKeys  = Object.keys( left );
	const rightKeys = Object.keys( right );
	return (
		leftKeys.length === rightKeys.length &&
		leftKeys.every(
			( key ) =>
				Object.hasOwn( right, key ) &&
				_sameValue( ( left as Record<string, unknown> )[ key ], ( right as Record<string, unknown> )[ key ] )
		)
	);
}

// A name or column label being retyped is blank for a moment, which the view format refuses. A kept view
// stores the rest validated and this text beside it; `labels` are [ item, column, text ].
export type BlankText = { name?: string; labels?: [number, number, string][] };

const STAND_IN = "-";

/** `view` validated, with its blank text set aside; null when it is invalid for another reason. */
export function storableView( view: DashboardViewConfig ) {
	const blanks: BlankText = view.name.trim() ? {} : { name: view.name };
	const labels            = _blankLabels( view );
	if ( labels.length ) {
		blanks.labels = labels;
	}
	const stand             = labels.map( ( [ item, column ] ): [number, number, string] => [ item, column, STAND_IN ] );
	const clean             = validatedView( _withText( view, view.name.trim() ? view.name : STAND_IN, stand ) );
	return clean && { view: clean, blanks };
}

/** A stored view with its blank text put back; null when either part is not what `storableView` wrote. */
export function readStoredView( raw: unknown, blanks: unknown ): DashboardViewConfig | null {
	const view             = validatedView( raw );
	const { name, labels } = ( blanks ?? {} ) as { name?: unknown; labels?: unknown };
	if ( !view || ( name !== undefined && !_isBlank( name ) ) ) {
		return null;
	}
	const list             = labels ?? [];
	if ( !Array.isArray( list ) || !list.every( ( entry ) => _isBlankLabel( view, entry ) ) ) {
		return null;
	}
	return _withText( view, name ?? view.name, list );
}

function _isBlank( text: unknown ): text is string {
	return typeof text === "string" && !text.trim();
}

function _isBlankLabel( view: DashboardViewConfig, entry: unknown ) {
	if ( !Array.isArray( entry ) ) {
		return false;
	}
	const [ item, column, text ] = entry;
	const table                  = view.items[ item ];
	return table?.kind === "table" && !!table.fields[ column ] && _isBlank( text );
}

function _blankLabels( view: DashboardViewConfig ) {
	return view.items.flatMap( ( item, itemIndex ) => {
		if ( item.kind !== "table" ) {
			return [];
		}
		return item.fields.flatMap( ( field, column ): [number, number, string][] =>
			field.label.trim() ? [] : [ [ itemIndex, column, field.label ] ]
		);
	} );
}

function _withText( view: DashboardViewConfig, name: string, labels: [number, number, string][] ) {
	const items = view.items.map( ( item, itemIndex ) => {
		if ( item.kind !== "table" ) {
			return item;
		}
		const fields = item.fields.map( ( field, column ) => {
			const label = labels.find( ( [ at, index ] ) => at === itemIndex && index === column );
			return label ? { ...field, label: label[ 2 ] } : field;
		} );
		return { ...item, fields };
	} );
	return { ...view, name, items };
}

/** True when this device has the datasets and fields the view's tables need. */
export function canOpenView( view: DashboardViewConfig, datasets: DatasetDefinition[] ) {
	const stored = storableView( view );
	return (
		!!stored &&
		!!parseDashboardConfig(
			{ version: DASHBOARD_CONFIG_VERSION, activeViewId: view.id, views: [ stored.view ] },
			datasets
		)
	);
}
