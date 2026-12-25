"use client";

import { useTranslations } from "next-intl";
import type { DatasetRecord } from "@/lib/datasets/contracts";
import ViewPicker from "@/components/view-picker/ViewPicker";
import { recordsForView, viewFixtures } from "./viewFixtures";

type ViewTabsProps = {
	records: readonly DatasetRecord[];
	activeView: string;
	onSelectView: ( id: string ) => void;
};

const initialPinnedIds = viewFixtures.slice( 0, 3 ).map( ( view ) => view.id );

export default function ViewTabs( { records, activeView, onSelectView }: ViewTabsProps ) {
	const t     = useTranslations( "prototypes.dailyReview.views" );
	const views = viewFixtures.map( ( view ) => ( {
		id: view.id,
		name: t( `${ view.id }.name` ),
		description: t( `${ view.id }.description` ),
		count: recordsForView( records, view ).length,
	} ) );

	return (
		<ViewPicker
			views           ={ views }
			activeView      ={ activeView }
			onSelectView    ={ onSelectView }
			initialPinnedIds={ initialPinnedIds }
		/>
	);
}
