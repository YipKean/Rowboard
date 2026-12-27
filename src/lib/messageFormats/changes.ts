import {
	allFormats,
	formatsUsing,
	MAX_FORMAT_FIELDS,
	MAX_FORMATS,
	MAX_GROUPS,
	newFields,
	type FormatDocument,
	type FormatGroup,
	type MessageFormat,
} from "./document";
import type { FieldKind } from "./wording";

// Each change is a function of the document as it is stored now, so one that meets a newer copy from
// another device is made again on that copy and neither person's work is lost.

export type ChangeProblem =
	| "groupLimit"
	| "formatLimit"
	| "fieldLimit"
	| "groupGone"
	| "formatGone"
	| "fieldInUse"
	| "fieldExists"
	| "changedElsewhere"
	| "fieldTypeChanged";
export type Change        = ( current: FormatDocument ) => FormatDocument | ChangeProblem;

export function switchSet( setId: string, on: boolean ): Change {
	return ( current ) => {
		const others = current.builtInOff.filter( ( id ) => id !== setId );
		return { ...current, builtInOff: on ? others : [ ...others, setId ] };
	};
}

export function addGroup( id: string, name: string ): Change {
	return ( current ) =>
		current.groups.length >= MAX_GROUPS
			? "groupLimit"
			: { ...current, groups: [ ...current.groups, { id, name: name.trim(), formats: [] } ] };
}

export function renameGroup( id: string, expectedName: string, name: string ): Change {
	return ( current ) => {
		const group    = current.groups.find( ( item ) => item.id === id );
		if ( !group ) {
			return "groupGone";
		}
		const nextName = name.trim();
		if ( group.name !== expectedName && group.name !== nextName ) {
			return "changedElsewhere";
		}
		return {
			...current,
			groups: current.groups.map( ( item ) => ( item.id === id ? { ...item, name: nextName } : item ) ),
		};
	};
}

export function removeGroup( expected: FormatGroup ): Change {
	return ( current ) => {
		const group = current.groups.find( ( item ) => item.id === expected.id );
		if ( group && !_same( group, expected ) ) {
			return "changedElsewhere";
		}
		return { ...current, groups: current.groups.filter( ( item ) => item.id !== expected.id ) };
	};
}

export function addField( key: string, type: FieldKind ): Change {
	return ( current ) => {
		if ( Object.hasOwn( current.fields, key ) ) {
			return "fieldExists";
		}
		return Object.keys( current.fields ).length >= MAX_FORMAT_FIELDS
			? "fieldLimit"
			: { ...current, fields: { ...current.fields, [ key ]: { type } } };
	};
}

export function removeField( key: string ): Change {
	return ( current ) =>
		formatsUsing( current, key ).length > 0
			? "fieldInUse"
			: {
					...current,
					fields: Object.fromEntries(
						Object.entries( current.fields ).filter( ( [ name ] ) => name !== key )
					),
				};
}

function _same( a: unknown, b: unknown ) {
	return JSON.stringify( a ) === JSON.stringify( b );
}

export function removeFormat( expected: MessageFormat, expectedGroupId: string ): Change {
	return ( current ) => {
		const group = current.groups.find( ( item ) => item.formats.some( ( format ) => format.id === expected.id ) );
		const found = group?.formats.find( ( format ) => format.id === expected.id );
		if ( found && ( group?.id !== expectedGroupId || !_same( found, expected ) ) ) {
			return "changedElsewhere";
		}
		return {
			...current,
			groups: current.groups.map( ( group ) => ( {
				...group,
				formats: group.formats.filter( ( format ) => format.id !== expected.id ),
			} ) ),
		};
	};
}

function _withFields( current: FormatDocument, wording: string, types: Readonly<Record<string, FieldKind>> ) {
	const fields = { ...current.fields };
	for ( const key of newFields( wording, fields ) ) {
		fields[ key ] = { type: Object.hasOwn( types, key ) ? types[ key ] : "text" };
	}
	return fields;
}

type Saved = {
	format: MessageFormat;
	/** The group to keep it in, made with this name when nobody has it yet. */
	group: { id: string; name: string };
	/** The types of the fields this wording introduces. */
	types: Readonly<Record<string, FieldKind>>;
	/** False for a format that was already saved, so one deleted elsewhere does not come back. */
	isNew: boolean;
	original?: { format: MessageFormat; groupId: string };
};

/** Merge independent edits, but refuse conflicting edits to the same property. */
function _mergeFormat(
	original: MessageFormat,
	edited: MessageFormat,
	latest: MessageFormat
): MessageFormat | null {
	const merged = { ...latest };
	for ( const key of [ "wording", "from", "direction", "currency", "merchant" ] as const ) {
		if ( _same( original[ key ], edited[ key ] ) ) {
			continue;
		}
		if ( !_same( original[ key ], latest[ key ] ) && !_same( edited[ key ], latest[ key ] ) ) {
			return null;
		}
		Object.assign( merged, { [ key ]: edited[ key ] } );
	}
	return merged;
}

/** Adds a format on top of its group, or replaces it where it is unless its group changed. */
export function saveFormat( { format: edited, group: target, types, isNew, original }: Saved ): Change {
	return ( current ) => {
		const currentGroup = current.groups.find( ( item ) =>
			item.formats.some( ( entry ) => entry.id === edited.id )
		);
		const latest       = currentGroup?.formats.find( ( entry ) => entry.id === edited.id );
		if ( !isNew && !latest ) {
			return "formatGone";
		}
		if ( ( !isNew && !original ) || ( isNew && latest ) ) {
			return "changedElsewhere";
		}
		let format         = edited;
		let group          = target;
		if ( !isNew && original && latest && currentGroup ) {
			const merged = _mergeFormat( original.format, edited, latest );
			if ( !merged ) {
				return "changedElsewhere";
			}
			format       = merged;
			if ( original.groupId === group.id ) {
				group = currentGroup;
			} else if ( original.groupId !== currentGroup.id && group.id !== currentGroup.id ) {
				return "changedElsewhere";
			}
		}
		for ( const [ key, type ] of Object.entries( types ) ) {
			if ( Object.hasOwn( current.fields, key ) && current.fields[ key ].type !== type ) {
				return "fieldTypeChanged";
			}
		}
		if ( isNew && allFormats( current ).length >= MAX_FORMATS ) {
			return "formatLimit";
		}
		const fields       = _withFields( current, format.wording, types );
		if ( Object.keys( fields ).length > MAX_FORMAT_FIELDS ) {
			return "fieldLimit";
		}
		const present      = current.groups.some( ( item ) => item.id === group.id );
		if ( !present && current.groups.length >= MAX_GROUPS ) {
			return "groupLimit";
		}
		const groups       = present ? current.groups : [ ...current.groups, { ...group, formats: [] } ];
		return {
			...current,
			fields,
			groups: groups.map( ( item ) => {
				const at      = item.formats.findIndex( ( entry ) => entry.id === format.id );
				const formats = item.formats.filter( ( entry ) => entry.id !== format.id );
				return item.id === group.id
					? { ...item, formats: formats.toSpliced( Math.max( at, 0 ), 0, format ) }
					: { ...item, formats };
			} ),
		};
	};
}
