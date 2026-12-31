import ReadCoverage from "@/components/charts/ReadCoverage";
import type { Coverage } from "@/lib/dashboard/coverage";
import { useFormatter, useTranslations } from "next-intl";
import styles from "../../reviewFields.module.css";

export type ReviewFilterTab = { id: string; label: string; count: number; incomplete: boolean };

export default function ReviewFilterBar( {
	filterTabs,
	activeFilterId,
	unavailableFilterCount,
	coverage,
	hasMore,
	loadedCount,
	onFilterChange,
}: {
	filterTabs: ReviewFilterTab[];
	activeFilterId: string;
	unavailableFilterCount: number;
	coverage: Coverage;
	hasMore: boolean;
	loadedCount: number;
	onFilterChange: ( id: string ) => void;
} ) {
	const t      = useTranslations( "dashboard.reviewFilters" );
	const table  = useTranslations( "dashboard.table" );
	const format = useFormatter();
	return (
		<div className={ styles.reviewFields }>
			<div className={ styles.filterBar }>
				<div className={ styles.filterTabs } role="group" aria-label={ t( "group" ) }>
					<button
						type        ="button"
						aria-pressed={ activeFilterId === "all" }
						onClick     ={ () => onFilterChange( "all" ) }
					>
						{ table( "all" ) }{ " " }
						<span>
							{ format.number( filterTabs[ 0 ]?.count ?? 0 ) }
							{ filterTabs[ 0 ]?.incomplete && "+" }
						</span>
					</button>
					{ filterTabs.slice( 1 ).map( ( tab ) => (
						<button
							key         ={ tab.id }
							type        ="button"
							aria-pressed={ activeFilterId === tab.id }
							onClick     ={ () => onFilterChange( tab.id ) }
						>
							{ tab.label }{ " " }
							<span>
								{ format.number( tab.count ) }
								{ tab.incomplete && "+" }
							</span>
						</button>
					) ) }
				</div>
				<p className={ styles.scopeNote }>
					{ coverage.incomplete ? (
						<>
							<ReadCoverage coverage={ coverage } />
							{ hasMore && t( coverage.stop === "cap" ? "loadOlder" : "more" ) }
						</>
					) : (
						t( "scope", { count: loadedCount, more: hasMore ? "yes" : "no" } )
					) }
				</p>
			</div>
			{ unavailableFilterCount > 0 && (
				<p className={ styles.unavailable }>{ t( "unavailable", { count: unavailableFilterCount } ) }</p>
			) }
		</div>
	);
}
