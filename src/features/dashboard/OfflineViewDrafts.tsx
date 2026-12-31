"use client";

import { useZone } from "@/lib/dashboard/useTimeZone";
import { useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/dialog/Modal";
import { ModalPresence } from "@/components/ui/dialog/ModalPresence";
import {
	DEFAULT_PAGE_SIZE,
	type DashboardCardsItem,
	type DashboardChartItem,
	type DashboardTableItem,
	type DashboardViewItem,
} from "@/lib/dashboard/contracts";
import type { PublishNotice } from "./controllers/useOfflineViews";
import type { OfflineViewDraft } from "./persistence/offlineViewDrafts";
import styles from "./offlineViewDrafts.module.css";

type OfflineViewDraftStatus =
	"offline" | "checking" | "ready" | "conflict" | "signedOut" | "forbidden" | "updateRequired" | "failed";
// `blocked`: ready, but publishing would turn the workspace's unsaved edits into conflicts.
type ShownStatus            = OfflineViewDraftStatus | "blocked";
type InlineDetail           = "conflict" | "signedOut" | "forbidden" | "updateRequired" | "failed" | "blocked";

function hasInlineDetail( status: ShownStatus ): status is InlineDetail {
	return [ "conflict", "signedOut", "forbidden", "updateRequired", "failed", "blocked" ].includes( status );
}
type ReviewTarget = { draftId: string; opener: HTMLButtonElement };

export function formatSavedAt( value: string, locale: string, zone?: string ) {
	const date = new Date( value );
	if ( Number.isNaN( date.getTime() ) ) {
		return value;
	}
	return new Intl.DateTimeFormat( locale, {
		timeZone: zone,
		dateStyle: "medium",
		timeStyle: "short",
	} ).format( date );
}

function Setting( { label, value }: { label: string; value: string | number } ) {
	return (
		<div className={ styles.setting }>
			<dt>{ label }</dt>
			<dd>{ value }</dd>
		</div>
	);
}

function TableSummary( { item, index }: { item: DashboardTableItem; index: number } ) {
	const t       = useTranslations( "dashboard.workspace.offlineDrafts" );
	const title   = item.title || t( "itemNumber", { number: index + 1 } );
	const visible =
		item.fields
			.map( ( field ) => field.label )
			.filter( Boolean )
			.join( ", " ) || t( "none" );
	const width   = item.span === "full" ? t( "fullWidth" ) : t( "halfWidth" );

	return (
		<li className={ styles.viewItem }>
			<div className={ styles.itemHeading }>
				<span className={ styles.itemType }>{ t( "table" ) }</span>
				<h4>{ title }</h4>
			</div>
			<dl className={ styles.settings }>
				<Setting label={ t( "dataset" ) } value={ item.datasetId } />
				<Setting label={ t( "width" ) } value={ width } />
				<Setting label={ t( "visibleRows" ) } value={ item.visibleRows } />
				<Setting label={ t( "recordsPerPage" ) } value={ item.pageSize ?? DEFAULT_PAGE_SIZE } />
				<Setting label={ t( "refreshSeconds" ) } value={ item.refreshSeconds } />
				<Setting label={ t( "filters" ) } value={ item.filters.length } />
				<Setting label={ t( "fields" ) } value={ visible } />
			</dl>
		</li>
	);
}

function ChartSummary( { item, index }: { item: DashboardChartItem; index: number } ) {
	const t     = useTranslations( "dashboard.workspace.offlineDrafts" );
	const title = item.title || t( "itemNumber", { number: index + 1 } );
	const width = item.span === "full" ? t( "fullWidth" ) : t( "halfWidth" );
	const mode  = item.config.mode === "summary" ? t( "summaryMode" ) : t( "individualMode" );
	let fields  = "";

	if ( item.config.mode === "summary" ) {
		let measure = t( "countRecords" );
		if ( item.config.measure.calc !== "count" ) {
			measure = t( "measureField", {
				measure: t( item.config.measure.calc ),
				field: item.config.measure.fieldId,
			} );
		}
		fields      = t( "groupedBy", { field: item.config.group.fieldId, measure } );
	} else {
		fields = t( "axes", { x: item.config.xFieldId, y: item.config.yFieldId } );
	}

	return (
		<li className={ styles.viewItem }>
			<div className={ styles.itemHeading }>
				<span className={ styles.itemType }>{ t( "chart" ) }</span>
				<h4>{ title }</h4>
			</div>
			<dl className={ styles.settings }>
				<Setting label={ t( "dataset" ) } value={ item.config.datasetId } />
				<Setting label={ t( "width" ) } value={ width } />
				<Setting label={ t( "chartMode" ) } value={ mode } />
				<Setting label={ t( "fields" ) } value={ fields } />
				<Setting label={ t( "filters" ) } value={ item.config.filters.length } />
			</dl>
		</li>
	);
}

function CardFilter( { rule }: { rule: DashboardCardsItem["cards"][number]["filters"][number] } ) {
	const t = useTranslations( "review.preFilters" );
	function describe() {
		switch ( rule.operator ) {
			case "in":
			case "notIn":
				return t( rule.operator === "in" ? "isAnyOf" : "isNoneOf" ) + " " + rule.values.join( ", " );
			case "empty":
			case "notEmpty":
				return t( rule.operator === "empty" ? "isEmpty" : "isNotEmpty" );
			case "is":
				return t( rule.value ? "isTrue" : "isFalse" );
			case "thisMonth":
			case "lastMonth":
				return t( rule.operator );
			case "before":
			case "after":
			case "contains":
			case "equals":
			case "pastDays":
				return t( rule.operator ) + " " + rule.value;
			default:
				return rule.operator + " " + rule.value;
		}
	}
	return <Setting label={ rule.fieldId } value={ describe() } />;
}

function CardsSummary( { item, index }: { item: DashboardCardsItem; index: number } ) {
	const t           = useTranslations( "dashboard.workspace.offlineDrafts" );
	const title       = item.title || t( "itemNumber", { number: index + 1 } );
	const moneyLabels = { out: t( "moneyOut" ), in: t( "moneyIn" ), net: t( "moneyNet" ) };
	return (
		<li className={ styles.viewItem }>
			<div className={ styles.itemHeading }>
				<span className={ styles.itemType }>{ t( "cards" ) }</span>
				<h4>{ title }</h4>
			</div>
			<ul className={ styles.viewItems }>
				{ item.cards.map( ( card ) => {
					const measure =
						card.measure.calc === "count"
							? t( "countRecords" )
							: t( "measureField", {
									measure: t( card.measure.calc ),
									field: card.measure.fieldId,
								} );
					return (
						<li className={ styles.viewItem } key={ card.id }>
							<div className={ styles.itemHeading }>
								<h5>{ card.name }</h5>
							</div>
							<dl className={ styles.settings }>
								<Setting label={ t( "dataset" ) } value={ card.datasetId } />
								<Setting label={ t( "measure" ) } value={ measure } />
								{ card.money && (
									<Setting label={ t( "moneyMode" ) } value={ moneyLabels[ card.money ] } />
								) }
								<Setting label={ t( "filters" ) } value={ card.filters.length } />
								{ card.filters.map( ( rule, index ) => (
									<CardFilter key={ index } rule={ rule } />
								) ) }
							</dl>
						</li>
					);
				} ) }
			</ul>
		</li>
	);
}

function ViewItemSummary( { item, index }: { item: DashboardViewItem; index: number } ) {
	if ( item.kind === "table" ) {
		return <TableSummary item={ item } index={ index } />;
	}
	if ( item.kind === "chart" ) {
		return <ChartSummary item={ item } index={ index } />;
	}
	return <CardsSummary item={ item } index={ index } />;
}

export default function OfflineViewDrafts( {
	drafts,
	status,
	busy,
	blocked,
	notice,
	cacheWarning,
	onRecover,
	onPublish,
	onCheck,
}: {
	drafts: OfflineViewDraft[];
	status: ( draft: OfflineViewDraft ) => OfflineViewDraftStatus;
	busy: boolean;
	blocked: boolean;
	notice: PublishNotice;
	cacheWarning: boolean;
	onRecover: () => void;
	onPublish: ( draft: OfflineViewDraft ) => void;
	onCheck: () => void;
} ) {
	const t                     = useTranslations( "dashboard.workspace.offlineDrafts" );
	const { zone }              = useZone();
	const locale                = useLocale();
	const headingId             = useId();
	const dialogId              = useId();
	const [ review, setReview ] = useState<ReviewTarget | null>( null );
	const publishRef            = useRef<HTMLButtonElement>( null );
	const retryRef              = useRef<HTMLButtonElement>( null );
	const closeRef              = useRef<HTMLButtonElement>( null );
	const noticeRef             = useRef<HTMLParagraphElement>( null );
	const activeDraft           = review ? drafts.find( ( draft ) => draft.id === review.draftId ) : undefined;
	const activeStatus          = activeDraft ? shown( activeDraft ) : undefined;

	// When a check or publish ends and its button is gone, focus the next useful action: Publish, Try
	// again or Close in the dialog. After a publish the dialog hands focus to the result line as it closes.
	useEffect( () => {
		if ( busy || activeStatus === "checking" ) {
			return;
		}
		const focused = document.activeElement;
		if ( focused && focused !== document.body ) {
			return;
		}
		( publishRef.current ?? retryRef.current ?? closeRef.current ?? noticeRef.current )?.focus();
	}, [ busy, activeStatus, notice ] );

	function shown( draft: OfflineViewDraft ): ShownStatus {
		const value = status( draft );
		return value === "ready" && blocked ? "blocked" : value;
	}

	function closeReview() {
		setReview( null );
	}

	function retry() {
		if ( activeStatus !== "checking" ) {
			onCheck();
		}
	}

	const noticeLine = (
		<>
			{ notice && (
				<p ref={ noticeRef } tabIndex={ -1 } role="status" className={ styles.notice }>
					{ t( notice.cacheWarning ? "publishedCacheWarning" : "published", { name: notice.name } ) }
				</p>
			) }
			{ cacheWarning && !notice?.cacheWarning && <p role="status">{ t( "cacheWarning" ) }</p> }
			{ ( cacheWarning || notice?.cacheWarning ) && (
				<Button type="button" onClick={ onRecover } disabled={ busy }>
					{ t( "recover" ) }
				</Button>
			) }
		</>
	);

	if ( drafts.length === 0 ) {
		return noticeLine;
	}

	return (
		<>
			{ noticeLine }
			<section className={ styles.drafts } aria-labelledby={ headingId }>
				<div className={ styles.draftsHeading }>
					<h2 id={ headingId }>{ t( "title" ) }</h2>
					<p>{ t( "count", { count: drafts.length } ) }</p>
				</div>
				<ul className={ styles.draftList }>
					{ drafts.map( ( draft ) => {
						const draftStatus = shown( draft );
						return (
							<li className={ styles.draft } key={ draft.id }>
								<div className={ styles.draftDetails }>
									<div className={ styles.draftNameRow }>
										<h3>{ draft.view.name || t( "untitledView" ) }</h3>
										<time dateTime={ draft.savedAt }>
											{ t( "savedAt", {
												time: formatSavedAt( draft.savedAt, locale, zone ),
											} ) }
										</time>
									</div>
									<div className={ styles.statusLine }>
										<p role="status" className={ styles.statusLabel }>
											{ t( `status.${ draftStatus }` ) }
										</p>
										{ hasInlineDetail( draftStatus ) && (
											<p className={ styles.statusDetail }>
												{ t( `inlineDetail.${ draftStatus }` ) }
											</p>
										) }
									</div>
								</div>
								<div className={ styles.actions }>
									{ draftStatus === "failed" && !busy && (
										<Button variant="quiet" type="button" onClick={ onCheck }>
											{ t( "retry" ) }
										</Button>
									) }
									<Button
										type         ="button"
										aria-haspopup="dialog"
										aria-controls={ dialogId }
										onClick      ={ ( event ) =>
											setReview( { draftId: draft.id, opener: event.currentTarget } )
										}
									>
										{ t( "review" ) }
									</Button>
								</div>
							</li>
						);
					} ) }
				</ul>
			</section>
			<ModalPresence>
				{ activeDraft && review && activeStatus && (
					<Modal
						title        ={ t( "reviewTitle", { name: activeDraft.view.name || t( "untitledView" ) } ) }
						id           ={ dialogId }
						opener       ={ review.opener }
						fallbackFocus={ noticeRef }
						onClose      ={ closeReview }
						className    ={ styles.dialog }
						footer       ={
							<>
								<Button ref={ closeRef } type="button" onClick={ closeReview }>
									{ t( "close" ) }
								</Button>
								{ ( activeStatus === "failed" || activeStatus === "checking" ) && (
									<Button
										ref          ={ retryRef }
										variant      ="primary"
										type         ="button"
										aria-disabled={ activeStatus === "checking" }
										onClick      ={ retry }
									>
										{ activeStatus === "checking" ? t( "checking" ) : t( "retry" ) }
									</Button>
								) }
								{ activeStatus === "ready" && !busy && (
									<Button
										ref    ={ publishRef }
										variant="primary"
										type   ="button"
										onClick={ () => onPublish( activeDraft ) }
									>
										{ t( "publish" ) }
									</Button>
								) }
							</>
						}
					>
						<div className={ styles.reviewBody }>
							<p className={ styles.savedAt }>
								{ t( "savedAt", { time: formatSavedAt( activeDraft.savedAt, locale, zone ) } ) }
							</p>
							<div className={ styles.reviewStatus }>
								<p role="status" className={ styles.statusLabel }>
									{ t( `status.${ activeStatus }` ) }
								</p>
								<p>{ t( `statusDetail.${ activeStatus }` ) }</p>
							</div>
							{ activeStatus === "ready" && busy && (
								<p className={ styles.busyStatus } role="status">
									{ t( "publishing" ) }
								</p>
							) }
							<h3 className={ styles.contentsTitle }>{ t( "viewContents" ) }</h3>
							<ol className={ styles.viewItems }>
								{ activeDraft.view.items.map( ( item, index ) => (
									<ViewItemSummary item={ item } index={ index } key={ item.id } />
								) ) }
							</ol>
							<details className={ styles.configuration }>
								<summary>{ t( "fullConfiguration" ) }</summary>
								<pre>{ JSON.stringify( activeDraft.view, null, 2 ) }</pre>
							</details>
						</div>
					</Modal>
				) }
			</ModalPresence>
		</>
	);
}
