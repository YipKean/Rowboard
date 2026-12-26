import {
	allFormats,
	formatsUsing,
	MAX_FORMAT_FIELDS,
	MAX_FORMATS,
	MAX_GROUPS,
	newFields,
	type FormatDocument,
	type MessageFormat,
} from "./document";
import type { FieldKind } from "./wording";

// Each change is a function of the document as it is stored now, so one that meets a newer copy from
// another device is made again on that copy and neither person's work is lost.

export type ChangeProblem =
	"groupLimit" | "formatLimit" | "fieldLimit" | "groupGone" | "formatGone" | "fieldInUse" | "fieldExists";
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

export function renameGroup( id: string, name: string ): Change {
	return ( current ) =>
		current.groups.some( ( group ) => group.id === id )
			? {
					...current,
					groups: current.groups.map( ( group ) =>
						group.id === id ? { ...group, name: name.trim() } : group
					),
				}
			: "groupGone";
}

export function removeGroup( id: string ): Change {
	return ( current ) => ( { ...current, groups: current.groups.filter( ( group ) => group.id !== id ) } );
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

export function removeFormat( id: string ): Change {
	return ( current ) => ( {
		...current,
		groups: current.groups.map( ( group ) => ( {
			...group,
			formats: group.formats.filter( ( format ) => format.id !== id ),
		} ) ),
	} );
}

function _withFields( current: FormatDocument, wording: string, types: Readonly<Record<string, FieldKind>> ) {
	const fields = { ...current.fields };
	for ( const key of newFields( wording, fields ) ) {
		fields[ key ] = { type: types[ key ] ?? "text" };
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
};

/** Adds a format on top of its group, or replaces it where it is unless its group changed. */
export function saveFormat( { format, group, types, isNew }: Saved ): Change {
	return ( current ) => {
		if ( !isNew && !allFormats( current ).some( ( item ) => item.id === format.id ) ) {
			return "formatGone";
		}
		if ( isNew && allFormats( current ).length >= MAX_FORMATS ) {
			return "formatLimit";
		}
		const fields  = _withFields( current, format.wording, types );
		if ( Object.keys( fields ).length > MAX_FORMAT_FIELDS ) {
			return "fieldLimit";
		}
		const present = current.groups.some( ( item ) => item.id === group.id );
		if ( !present && current.groups.length >= MAX_GROUPS ) {
			return "groupLimit";
		}
		const groups  = present ? current.groups : [ ...current.groups, { ...group, formats: [] } ];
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
