"use client";

import {
	allLookups,
	BASE_FIELDS,
	countUserLookups,
	MAX_LOOKUP_VALUES,
	MAX_USER_LOOKUPS,
	PROJECTS_LOOKUP_ID,
	TRANSACTION_CATEGORIES_LOOKUP_ID,
	TRANSACTION_TAGS_LOOKUP_ID,
} from "./model";
import type { PrototypeState } from "./model";
import { SharedLookupLibrary } from "@/components/review/SharedLookupLibrary";

type Props = {
	state: PrototypeState;
	onCreateLookup: ( name: string ) => string | null;
	onRenameLookup: ( id: string, name: string ) => string | null;
	onAddValues: ( id: string, text: string ) => string | null;
};

export default function LookupLibrary( { state, onCreateLookup, onRenameLookup, onAddValues }: Props ) {
	const lookups         = allLookups( state );
	const fields          = [ ...BASE_FIELDS, ...state.fields ].map( ( field ) => ( {
		label: field.label,
		lookupId:
			field.lookupId ?? ( field.optionsFromCategories ? TRANSACTION_CATEGORIES_LOOKUP_ID : undefined ),
	} ) );
	const userLookupCount = countUserLookups( state.lookups );

	return (
		<SharedLookupLibrary
			lookups       ={ lookups }
			fields        ={ fields }
			onCreateLookup={ onCreateLookup }
			onRenameLookup={ onRenameLookup }
			onAddValues   ={ onAddValues }
			limits        ={ { userLookupCount, maxUserLookups: MAX_USER_LOOKUPS, maxLookupValues: MAX_LOOKUP_VALUES } }
			meta          ={ {
				categoryLookupId: TRANSACTION_CATEGORIES_LOOKUP_ID,
				demoLookupIds: [ PROJECTS_LOOKUP_ID, TRANSACTION_TAGS_LOOKUP_ID ],
			} }
		/>
	);
}
