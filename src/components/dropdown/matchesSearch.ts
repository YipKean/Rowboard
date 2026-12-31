// "/", "_" and "-" count as spaces, so "kuala lumpur" finds Asia/Kuala_Lumpur.
function words( text: string ) {
	return text
		.toLowerCase()
		.split( /[\s/_-]+/ )
		.filter( Boolean );
}

/** Whether every typed word appears somewhere in the label, in any order. */
export function matchesSearch( label: string, query: string ) {
	const text = words( label ).join( " " );
	return words( query ).every( ( word ) => text.includes( word ) );
}
