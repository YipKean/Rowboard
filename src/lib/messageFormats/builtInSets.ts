/** A set of formats that comes from code, as the screen lists it. */
export type BuiltInSet = {
	id: string;
	name: string;
	formats: {
		id: string;
		/** An example message with its values replaced by {amount}, {merchant} and custom fields. */
		wording: string;
		direction: "debit" | "credit" | "none";
	}[];
};

function _isFormat( value: unknown ): value is BuiltInSet["formats"][number] {
	const format = value as Partial<BuiltInSet["formats"][number]> | null;
	return (
		typeof format?.id === "string" &&
		typeof format.wording === "string" &&
		[ "debit", "credit", "none" ].includes( format.direction as string )
	);
}

/** The sets in a GET /api/message-formats/built-in body, or null when it is not that shape. */
export function parseBuiltInSets( body: unknown ): BuiltInSet[] | null {
	const sets  = ( body as { sets?: unknown } | null )?.sets;
	const valid =
		Array.isArray( sets ) &&
		sets.every(
			( set ) =>
				typeof set?.id === "string" &&
				typeof set.name === "string" &&
				Array.isArray( set.formats ) &&
				set.formats.every( _isFormat )
		);
	return valid ? sets : null;
}
