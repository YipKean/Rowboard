export type ViewPickerItem = {
	id: string;
	name: string;
	description: string;
	count?: number;
	tableCount?: number;
	chartCount?: number;
	cardCount?: number;
	itemCount?: number;
};

export function updateRecentIds( recentIds: readonly string[], id: string ) {
	return [ id, ...recentIds.filter( ( item ) => item !== id ) ].slice( 0, 3 );
}

export function projectVisibleOrder(
	currentOrder: readonly string[],
	visibleOrder: readonly string[],
	nextVisibleOrder: readonly string[]
) {
	const visibleIds = new Set( visibleOrder );
	let nextIndex    = 0;
	return currentOrder.map( ( id ) => ( visibleIds.has( id ) ? ( nextVisibleOrder[ nextIndex++ ] ?? id ) : id ) );
}

export function groupViews(
	views: readonly ViewPickerItem[],
	search: string,
	pinnedIds: readonly string[],
	recentIds: readonly string[]
) {
	const filteredViews  = views.filter( ( view ) => {
		const query = search.trim().toLocaleLowerCase();
		return (
			!query ||
			view.name.toLocaleLowerCase().includes( query ) ||
			view.description.toLocaleLowerCase().includes( query )
		);
	} );
	const pinnedViews    = pinnedIds
		.map( ( id ) => filteredViews.find( ( view ) => view.id === id ) )
		.filter( ( view ): view is ViewPickerItem => Boolean( view ) );
	const recentViews    = recentIds
		.map( ( id ) => filteredViews.find( ( view ) => view.id === id ) )
		.filter( ( view ): view is ViewPickerItem => view !== undefined && !pinnedIds.includes( view.id ) );
	const otherViews     = filteredViews.filter( ( view ) => !pinnedIds.includes( view.id ) );
	const remainingViews = filteredViews.filter(
		( view ) => !pinnedIds.includes( view.id ) && !recentIds.includes( view.id )
	);
	return { filteredViews, pinnedViews, recentViews, otherViews, remainingViews };
}
