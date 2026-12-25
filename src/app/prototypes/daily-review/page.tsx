"use client";

import { Button } from "@/components/ui/button/Button";
import { useFormatter, useTranslations } from "next-intl";
import FilterDropdown from "./FilterDropdown";
import ViewTabs from "./ViewTabs";
import RecordDetails from "./RecordDetails";
import RecordDetailsDialog from "./RecordDetailsDialog";
import { recordsForView, viewFixtures } from "./viewFixtures";
import Link from "next/link";
import { Fragment, useEffect, useState } from "react";
import { createDemoSession } from "@/features/demo/demoProvider";
import type { DatasetRecord } from "@/lib/datasets/contracts";
import { formatUtcDay } from "@/lib/i18n/format";
import styles from "./prototype.module.css";
import ExpandingButton from "@/components/ui/expanding-button/ExpandingButton";
import DisclosurePanel from "@/components/ui/disclosure/DisclosurePanel";
import SettingsDisclosure from "@/components/ui/disclosure/SettingsDisclosure";

const storageKey            = "general-data-dashboard.prototype.daily-review.v1";
const statuses              = [ "Ready", "Review", "Blocked" ];
const regions               = [ "North", "Central", "West", "East", "South" ];
type DetailsDisplay         = "inline" | "popout";
type Preferences            = {
	compact: boolean;
	region: boolean;
	updated: boolean;
	detailsByTable: Record<string, DetailsDisplay>;
};
const defaults: Preferences = { compact: false, region: true, updated: true, detailsByTable: {} };

export default function DailyReviewPrototype() {
	const t                                   = useTranslations( "prototypes.dailyReview" );
	const format                              = useFormatter();
	const [ records, setRecords ]             = useState<DatasetRecord[]>( [] );
	const [ loading, setLoading ]             = useState( true );
	const [ reloadPreview, setReloadPreview ] = useState( false );
	const [ loadFailed, setLoadFailed ]       = useState( false );
	const [ activeView, setActiveView ]       = useState( "all-field-notes" );
	const [ status, setStatus ]               = useState( "" );
	const [ region, setRegion ]               = useState( "" );
	const [ expanded, setExpanded ]           = useState<string | null>( null );
	const [ detailOpener, setDetailOpener ]   = useState<HTMLButtonElement | null>( null );
	const [ preferences, setPreferences ]     = useState( defaults );
	const [ saved, setSaved ]                 = useState( defaults );
	const [ notice, setNotice ]               = useState<"restoreFailed" | "saved" | "saveFailed" | "discarded" | "">( "" );
	const [ ready, setReady ]                 = useState( false );
	const [ refreshKey, setRefreshKey ]       = useState( 0 );
	const [ readTime, setReadTime ]           = useState<number | null>( null );
	const dirty                               = JSON.stringify( preferences ) !== JSON.stringify( saved );

	// Restore browser-only preferences after hydration; the server has no localStorage.
	/* eslint-disable react-hooks/set-state-in-effect */
	useEffect( () => {
		try {
			const raw = localStorage.getItem( storageKey );
			if ( raw ) {
				const value          = JSON.parse( raw );
				if (
					typeof value.compact !== "boolean" ||
					typeof value.region !== "boolean" ||
					typeof value.updated !== "boolean"
				) {
					throw new Error( "Invalid settings" );
				}
				const detailsByTable = value.detailsByTable ?? {};
				if (
					typeof detailsByTable !== "object" ||
					Array.isArray( detailsByTable ) ||
					Object.values( detailsByTable ).some( ( mode ) => mode !== "inline" && mode !== "popout" )
				) {
					throw new Error( "Invalid details display settings" );
				}
				const restored       = {
					compact: value.compact,
					region: value.region,
					updated: value.updated,
					detailsByTable,
				};
				setPreferences( restored );
				setSaved( restored );
			}
		} catch {
			setNotice( "restoreFailed" );
		}
		setReady( true );
	}, [] );
	/* eslint-enable react-hooks/set-state-in-effect */

	useEffect( () => {
		const controller = new AbortController();
		const session    = createDemoSession();
		const load       = () =>
			session
				.read( { limit: 25, cursor: null, filters: [] }, controller.signal )
				.then( ( page ) => {
					if ( controller.signal.aborted ) {
						return;
					}
					setRecords( page.records );
					setLoading( false );
					setReloadPreview( false );
					setReadTime( Date.now() );
				} )
				.catch( () => {
					if ( controller.signal.aborted ) {
						return;
					}
					setLoadFailed( true );
					setLoading( false );
					setReloadPreview( false );
				} );
		// Prototype-only latency makes the reload feedback easy to inspect.
		const timer      = refreshKey > 0 ? window.setTimeout( load, 2000 ) : undefined;
		if ( refreshKey === 0 ) {
			load();
		}
		return () => {
			window.clearTimeout( timer );
			controller.abort();
			session.close?.();
		};
	}, [ refreshKey ] );

	const activeFixture  = viewFixtures.find( ( view ) => view.id === activeView ) ?? viewFixtures[ 0 ];
	const tableKey       = `${ activeFixture.id }:field-notes`;
	const detailsDisplay = preferences.detailsByTable[ tableKey ] ?? "inline";
	const visible        = recordsForView( records, activeFixture ).filter(
		( record ) => ( !status || record.status === status ) && ( !region || record.region === region )
	);
	const columnCount    = 3 + Number( preferences.region ) + Number( preferences.updated );
	const expandedRecord = visible.find( ( row ) => String( row.id ) === expanded );
	const clearFilters   = () => {
		setStatus( "" );
		setRegion( "" );
		setExpanded( null );
	};
	const save           = () => {
		try {
			localStorage.setItem( storageKey, JSON.stringify( preferences ) );
			setSaved( { ...preferences } );
			setNotice( "saved" );
		} catch {
			setNotice( "saveFailed" );
		}
	};

	return (
		<main className={ styles.workspace }>
			<div className={ styles.prototypeBar }>
				<span>{ t( "banner" ) }</span>
				<span>
					<Link href="/prototypes/transaction-review">{ t( "tryTransactions" ) }</Link>
					{ " · " }
					<Link href="/">{ t( "openDashboard" ) }</Link>
				</span>
			</div>
			<header className={ styles.header }>
				<div>
					<h1>{ t( "workspace" ) }</h1>
					<p>{ t( "description" ) }</p>
				</div>
				<span className={ styles.local }>{ t( "local" ) }</span>
			</header>
			<ViewTabs
				records     ={ records }
				activeView  ={ activeView }
				onSelectView={ ( id ) => {
					setActiveView( id );
					clearFilters();
				} }
			/>
			<section className={ styles.tableSection } aria-labelledby="field-notes-title">
				<div className={ styles.tableHeading }>
					<div className={ styles.titleLine }>
						<h3 id="field-notes-title">{ t( "fieldNotes" ) }</h3>
						<span className={ styles.demo }>{ t( "demo" ) }</span>
					</div>
					<ExpandingButton
						label         ={ t( loading && refreshKey > 0 ? "reloading" : "reload" ) }
						aria-label    ={ t( loading ? "reloadingLabel" : "reload" ) }
						aria-busy     ={ loading }
						expanded      ={ reloadPreview || ( loading && refreshKey > 0 ) }
						data-loading  ={ loading && refreshKey > 0 }
						onPointerEnter={ ( event ) => {
							if ( event.pointerType !== "touch" ) {
								setReloadPreview( true );
							}
						} }
						onPointerLeave={ () => setReloadPreview( false ) }
						onFocus       ={ ( event ) => {
							if ( event.currentTarget.matches( ":focus-visible" ) ) {
								setReloadPreview( true );
							}
						} }
						onBlur        ={ () => setReloadPreview( false ) }
						onClick       ={ () => {
							setReloadPreview( true );
							setLoading( true );
							setLoadFailed( false );
							setExpanded( null );
							setRefreshKey( ( value ) => value + 1 );
						} }
						disabled      ={ loading }
						icon          ={
							<svg aria-hidden="true" viewBox="0 0 24 24">
								<path d="M20 7v5h-5M20 12a8 8 0 1 0-2.34 5.66" />
							</svg>
						}
					/>
				</div>
				<div className={ styles.toolbar }>
					<div className={ styles.filters }>
						<FilterDropdown
							label   ={ t( "status" ) }
							value   ={ status }
							options ={ [
								{ value: "", label: t( "allStatuses" ) },
								...statuses.map( ( value ) => ( { value, label: value } ) ),
							] }
							onChange={ ( value ) => {
								setStatus( value );
								setExpanded( null );
							} }
						/>
						<FilterDropdown
							label   ={ t( "region" ) }
							value   ={ region }
							options ={ [
								{ value: "", label: t( "allRegions" ) },
								...regions.map( ( value ) => ( { value, label: value } ) ),
							] }
							onChange={ ( value ) => {
								setRegion( value );
								setExpanded( null );
							} }
						/>
						{ ( status || region ) && (
							<Button variant="quiet" onClick={ clearFilters }>
								{ t( "clear" ) }
							</Button>
						) }
					</div>
					<span className={ styles.recordCount } aria-live="polite">
						{ loading ? t( "loading" ) : t( "count", { count: visible.length } ) }
					</span>
				</div>
				{ loadFailed && (
					<p role="alert" className={ styles.error }>
						{ t( "loadFailed" ) }
					</p>
				) }
				<div className={ styles.scroll } tabIndex={ 0 } role="region" aria-label={ t( "scrollRegion" ) }>
					<table role="table" className={ preferences.compact ? styles.compact : undefined }>
						<thead role="rowgroup">
							<tr role="row">
								<th scope="col">{ t( "name" ) }</th>
								{ preferences.region && <th scope="col">{ t( "region" ) }</th> }
								<th scope="col">{ t( "status" ) }</th>
								{ preferences.updated && <th scope="col">{ t( "updated" ) }</th> }
								<th scope="col">
									<span className={ styles.srOnly }>{ t( "details" ) }</span>
								</th>
							</tr>
						</thead>
						<tbody role="rowgroup">
							{ visible.map( ( row ) => {
								const id         = String( row.id );
								const open       = expanded === id;
								const inlineOpen = open && detailsDisplay === "inline";
								return (
									<Fragment key={ id }>
										<tr role="row" className={ styles.recordRow } data-open={ open }>
											<th role="rowheader" scope="row" className={ styles.recordName }>
												{ String( row.name ) }
											</th>
											{ preferences.region && (
												<td role="cell" data-label={ t( "region" ) }>
													{ String( row.region ) }
												</td>
											) }
											<td role="cell" data-label={ t( "status" ) }>
												<span className={ styles.status } data-status={ row.status }>
													{ String( row.status ) }
												</span>
											</td>
											{ preferences.updated && (
												<td
													role      ="cell"
													data-label={ t( "updated" ) }
													className ={ styles.date }
												>
													{ formatUtcDay( String( row.updatedAt ) ) }
												</td>
											) }
											<td role="cell" className={ styles.recordAction }>
												<ExpandingButton
													className    ={ styles.detailsButton }
													label        ={ t( "details" ) }
													expanded     ={ open }
													aria-expanded={
														detailsDisplay === "inline" ? open : undefined
													}
													aria-haspopup={
														detailsDisplay === "popout" ? "dialog" : undefined
													}
													aria-controls={
														detailsDisplay === "inline"
															? `details-${ id }`
															: open
																? "record-details-dialog"
																: undefined
													}
													aria-label   ={ t(
														detailsDisplay === "popout"
															? "openDetails"
															: open
																? "hideDetails"
																: "showDetails",
														{ record: String( row.name ) }
													) }
													onClick      ={ ( event ) => {
														setDetailOpener( event.currentTarget );
														setExpanded( open ? null : id );
													} }
													icon         ={
														<svg viewBox="0 0 16 16" aria-hidden="true">
															<path
																d={
																	detailsDisplay === "inline"
																		? "M4 6l4 4 4-4"
																		: "M4 12 12 4M4 4h8v8"
																}
															/>
														</svg>
													}
												/>
											</td>
										</tr>
										<tr
											role       ="row"
											className  ={ styles.detailRow }
											id         ={ `details-${ id }` }
											aria-hidden={ !inlineOpen }
										>
											<td role="cell" colSpan={ columnCount } className={ styles.expanded }>
												<DisclosurePanel
													className={ styles.detailPanel }
													open     ={ inlineOpen }
												>
													<RecordDetails record={ row } />
												</DisclosurePanel>
											</td>
										</tr>
									</Fragment>
								);
							} ) }
							{ !loading && visible.length === 0 && (
								<tr>
									<td colSpan={ columnCount } className={ styles.empty }>
										<strong>{ t( "empty" ) }</strong>
										<p>{ t( "emptyHint" ) }</p>
										<Button variant="quiet" onClick={ clearFilters }>
											{ t( "clear" ) }
										</Button>
									</td>
								</tr>
							) }
						</tbody>
					</table>
				</div>
				<footer className={ styles.tableFooter }>
					<span>{ t( "showing", { visible: visible.length, total: records.length } ) }</span>
					<span>
						{ readTime === null
							? t( "waiting" )
							: t( "readTime", {
									time: format.dateTime( new Date( readTime ), {
										hour: "2-digit",
										minute: "2-digit",
									} ),
								} ) }
					</span>
				</footer>
			</section>
			<SettingsDisclosure
				id   ="display-settings"
				title={ t( "display" ) }
				hint ={ t( dirty ? "unsaved" : "displayHint" ) }
			>
				<div className={ styles.settingsBody }>
					<div>
						<h3>{ t( "settingsTitle" ) }</h3>
						<p>{ t( "settingsHint" ) }</p>
					</div>
					<div className={ styles.options }>
						{ (
							[
								[ "compact", "compact" ],
								[ "region", "showRegion" ],
								[ "updated", "showUpdated" ],
							] as const
						).map( ( [ key, label ] ) => (
							<label key={ key }>
								<input
									type    ="checkbox"
									checked ={ preferences[ key ] }
									onChange={ ( event ) => {
										setPreferences( { ...preferences, [ key ]: event.target.checked } );
										setNotice( "" );
									} }
								/>
								{ t( label ) }
							</label>
						) ) }
					</div>
					<fieldset className={ styles.detailsSettings }>
						<legend>{ t( "detailsDisplay" ) }</legend>
						<p>{ t( "detailsScope", { view: t( `views.${ activeFixture.id }.name` ) } ) }</p>
						<div className={ styles.options }>
							{ ( [ "inline", "popout" ] as const ).map( ( mode ) => (
								<label key={ mode }>
									<input
										type    ="radio"
										name    ="details-display"
										value   ={ mode }
										checked ={ detailsDisplay === mode }
										onChange={ () => {
											setPreferences( {
												...preferences,
												detailsByTable: {
													...preferences.detailsByTable,
													[ tableKey ]: mode,
												},
											} );
											setExpanded( null );
											setNotice( "" );
										} }
									/>
									{ t( mode ) }
								</label>
							) ) }
						</div>
					</fieldset>
					<div className={ styles.saveActions }>
						<Button variant="primary" disabled={ !ready || !dirty } onClick={ save }>
							{ t( "save" ) }
						</Button>
						<Button
							variant ="destructive"
							disabled={ !dirty }
							onClick ={ () => {
								setPreferences( { ...saved } );
								setExpanded( null );
								setNotice( "discarded" );
							} }
						>
							{ t( "discard" ) }
						</Button>
					</div>
				</div>
			</SettingsDisclosure>
			<p className={ styles.notice } role="status">
				{ notice && t( notice ) }
			</p>
			<footer className={ styles.pageFooter }>
				<span>{ t( "scope" ) }</span>
				<span>{ t( "synthetic" ) }</span>
			</footer>
			{ detailsDisplay === "popout" && expandedRecord && (
				<RecordDetailsDialog
					record ={ expandedRecord }
					opener ={ detailOpener }
					onClose={ () => setExpanded( null ) }
				/>
			) }
		</main>
	);
}
