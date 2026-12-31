"use client";

import { useId, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button/Button";
import { ReloadIcon } from "@/components/charts/ChartIcons";
import ActionIcon from "@/components/ui/icons/ActionIcon";
import { checkSummaryCard, type SummaryCard } from "@/lib/cards/summaryCards";
import type { ChartDataset, ChartRecordsState } from "@/lib/charts/chartTypes";
import type { DashboardCardsItem } from "@/lib/dashboard/contracts";
import type { ReviewField } from "@/lib/review/state";
import { CardReading } from "./CardReading";
import styles from "./cards.module.css";

type Props = {
	item: DashboardCardsItem;
	chartDatasets: readonly ChartDataset[];
	reviewFields: readonly ReviewField[];
	source: ( card: SummaryCard ) => ChartRecordsState;
	handle: ReactNode;
	itemCount: number;
	onRemove: () => void;
	onEdit: ( cardId: string | null, opener: HTMLButtonElement ) => void;
	onReorder: ( fromId: string, toId: string ) => void;
	onReload: ( datasetId: string ) => void;
	onConnect: ( datasetId: string, opener: HTMLButtonElement ) => void;
};

export default function SummaryCards( {
	item,
	chartDatasets,
	reviewFields,
	source,
	handle,
	itemCount,
	onRemove,
	onEdit,
	onReorder,
	onReload,
	onConnect,
}: Props ) {
	const t         = useTranslations( "cards" );
	const headingId = useId();
	const entries   = item.cards.map( ( card ) => {
		const dataset = chartDatasets.find( ( candidate ) => candidate.id === card.datasetId );
		const checked =
			dataset &&
			checkSummaryCard(
				card,
				dataset,
				reviewFields.filter( ( field ) => field.datasetId === dataset.id )
			);
		return { card, dataset, state: checked?.ok ? source( checked.card ) : null };
	} );
	const datasets  = new Map(
		entries.filter( ( entry ) => entry.state ).map( ( entry ) => [ entry.card.datasetId, entry ] )
	);
	return (
		<section data-cards-id={ item.id } className={ styles.row } aria-labelledby={ headingId }>
			<header className={ styles.rowHeader }>
				<div className={ styles.rowHeading }>
					{ handle }
					<h2 id={ headingId }>{ item.title }</h2>
				</div>
				<div className={ styles.rowActions }>
					{ [ ...datasets ].map( ( [ id, { dataset, state } ] ) => {
						if ( !dataset || !state ) {
							return null;
						}
						const connect =
							( state.status === "unavailable" && state.reason === "connection-required" ) ||
							( state.status === "ready" && !!state.savedAt );
						const retry   =
							state.status === "unavailable" || ( state.status === "ready" && state.stale );
						const action  = t( connect ? "connect" : retry ? "retry" : "reload" );
						return (
							<Button
								key       ={ id }
								iconOnly  ={ !connect && !retry }
								disabled  ={ state.status === "loading" }
								title     ={ action + " " + dataset.label }
								aria-label={ action + " " + dataset.label }
								onClick   ={ ( event ) =>
									connect ? onConnect( id, event.currentTarget ) : onReload( id )
								}
							>
								{ connect || retry ? action : <ReloadIcon /> }
							</Button>
						);
					} ) }
					{ itemCount > 1 && (
						<Button iconOnly variant="destructive" onClick={ onRemove } aria-label={ t( "removeRow" ) }>
							<ActionIcon action="delete" />
						</Button>
					) }
					{ item.cards.length < 5 && (
						<Button
							iconOnly
							aria-label={ t( "addCard" ) }
							onClick   ={ ( event ) => onEdit( null, event.currentTarget ) }
						>
							<ActionIcon action="add" />
						</Button>
					) }
				</div>
			</header>
			<div
				className={ styles.grid }
				style    ={ { "--cards": Math.min( 5, item.cards.length ) } as React.CSSProperties }
			>
				{ entries.map( ( { card, dataset, state } ) => (
					<button
						type         ="button"
						className    ={ styles.cardButton }
						key          ={ card.id }
						data-card-id ={ card.id }
						aria-haspopup="dialog"
						onClick      ={ ( event ) => onEdit( card.id, event.currentTarget ) }
						draggable
						onDragStart  ={ ( event ) =>
							event.dataTransfer.setData( "application/x-summary-card", card.id )
						}
						onDragOver   ={ ( event ) => event.preventDefault() }
						onDrop       ={ ( event ) => {
							event.preventDefault();
							const from = event.dataTransfer.getData( "application/x-summary-card" );
							if ( from && from !== card.id ) {
								onReorder( from, card.id );
							}
						} }
					>
						<span className={ styles.hidden }>{ t( "edit" ) } </span>
						<span className={ styles.cardName }>{ card.name }</span>
						<CardReading card={ card } dataset={ dataset } state={ state } />
						{ datasets.size > 1 && <span className={ styles.cardMeta }>{ dataset?.label }</span> }
					</button>
				) ) }
			</div>
		</section>
	);
}
