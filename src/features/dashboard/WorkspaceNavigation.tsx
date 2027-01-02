"use client";

import { lockPageScroll } from "@/components/ui/dialog/scrollLock";
import { useTranslations } from "next-intl";
import {
	useEffect,
	useId,
	useRef,
	useState,
	type Dispatch,
	type ReactNode,
	type SetStateAction,
} from "react";
import ViewPicker from "@/components/view-picker/ViewPicker";
import { groupViews, type ViewPickerItem } from "@/components/view-picker/viewSelection";
import UpdateToast from "./UpdateToast";
import styles from "./workspaceNavigation.module.css";

/** What fills the page beside the sidebar: the open view, or one of the workspace's own screens. */
export type WorkspaceScreen = "view" | "lookups" | "formats";

type WorkspaceNavigationProps = {
	views: readonly ViewPickerItem[];
	activeViewId: string;
	recentIds: readonly string[];
	pinnedIds: readonly string[];
	onPinnedIdsChange: Dispatch<SetStateAction<string[]>>;
	screen: WorkspaceScreen;
	showAccounts: boolean;
	onSelectView: ( id: string ) => void;
	onShowLookups: () => void;
	/** Without this, the sidebar has no Message formats. */
	onShowFormats?: () => void;
	/** Only on a demo. */
	onTakeTour?: () => void;
	onShowSettings: ( opener: HTMLButtonElement ) => void;
	heading?: ReactNode;
	utilityActions: ReactNode;
	viewAction?: ReactNode;
	children: ReactNode;
	lookups: ReactNode;
	/** Stays on the page while another screen shows, so a format being written is not lost. */
	formats?: ReactNode;
};

type WorkspaceNavigationListProps = {
	activeViewId: string;
	screen: WorkspaceScreen;
	showAccounts: boolean;
	pinnedViews: readonly ViewPickerItem[];
	recentViews: readonly ViewPickerItem[];
	firstItemFocus?: boolean;
	onSelectView: ( id: string ) => void;
	onShowLookups: () => void;
	onShowFormats?: () => void;
	/** Only on a demo. */
	onTakeTour?: () => void;
	onShowSettings: ( opener: HTMLButtonElement ) => void;
};

type IconName =
	"view" | "lookups" | "formats" | "tour" | "settings" | "accounts" | "collapse" | "menu" | "workspace";

const iconPaths: Record<IconName, string[]> = {
	view: [ "M6.25 3.75h7.5l4 4v12.5H6.25z", "M13.75 3.75v4h4M9 12h6M9 15.5h6" ],
	lookups: [ "M8 5.5h11M8 12h11M8 18.5h11", "M4.5 5.5h.01M4.5 12h.01M4.5 18.5h.01" ],
	formats: [ "M4 5h16v11.5h-9L6.5 20v-3.5H4z", "m9.5 8.5-2 2.25 2 2.25M14.5 8.5l2 2.25-2 2.25" ],
	tour: [ "M8 5.5v13l10.5-6.5z" ],
	settings: [
		"M4 7h8M16 7h4M4 17h4M12 17h8",
		"M12 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0M8 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
	],
	accounts: [ "M12 11.5a3.5 3.5 0 1 0 0-7a3.5 3.5 0 1 0 0 7", "M5 19.5c1.2-3.1 3.8-4.8 7-4.8s5.8 1.7 7 4.8" ],
	collapse: [ "m14 5-7 7 7 7" ],
	menu: [ "M4 6.5h16M4 12h16M4 17.5h16" ],
	workspace: [ "M4 5.5h7v6H4zM13 5.5h7v6h-7zM4 13.5h7v5H4zM13 13.5h7v5h-7z" ],
};

function WorkspaceIcon( { name }: { name: IconName } ) {
	return (
		<svg viewBox="0 0 24 24" aria-hidden="true">
			{ iconPaths[ name ].map( ( path ) => (
				<path key={ path } d={ path } />
			) ) }
		</svg>
	);
}

function WorkspaceIdentity() {
	const t = useTranslations( "dashboard.workspace" );
	return (
		<div className={ styles.workspaceIdentity }>
			<span className={ styles.workspaceMark }>
				<WorkspaceIcon name="workspace" />
			</span>
			<strong>{ t( "identity" ) }</strong>
		</div>
	);
}

function WorkspaceNavigationList( {
	activeViewId,
	screen,
	showAccounts,
	pinnedViews,
	recentViews,
	firstItemFocus = false,
	onSelectView,
	onShowLookups,
	onShowFormats,
	onTakeTour,
	onShowSettings,
}: WorkspaceNavigationListProps ) {
	const t          = useTranslations( "dashboard.navigation" );
	const tourT      = useTranslations( "tour" );
	const id         = useId();
	const viewGroups = [
		{ key: "pinned", views: pinnedViews, hint: "pinnedHint" },
		{ key: "recent", views: recentViews, hint: "recentHint" },
	] as const;

	return (
		<nav className={ styles.workspaceNavigation } aria-label={ t( "workspace" ) }>
			<div className={ styles.navGroup } role="group" aria-labelledby={ `${ id }-workspace` }>
				<p id={ `${ id }-workspace` }>{ t( "workspace" ) }</p>
				<button
					autoFocus   ={ firstItemFocus }
					type        ="button"
					aria-current={ screen === "lookups" ? "page" : undefined }
					onClick     ={ onShowLookups }
				>
					<WorkspaceIcon name="lookups" />
					<span>{ t( "lookups" ) }</span>
				</button>
				{ onShowFormats && (
					<button
						type        ="button"
						aria-current={ screen === "formats" ? "page" : undefined }
						onClick     ={ onShowFormats }
					>
						<WorkspaceIcon name="formats" />
						<span>{ t( "formats" ) }</span>
					</button>
				) }
				{ onTakeTour && (
					<button type="button" onClick={ onTakeTour }>
						<WorkspaceIcon name="tour" />
						<span>{ tourT( "start" ) }</span>
					</button>
				) }
				<button
					type         ="button"
					aria-haspopup="dialog"
					aria-label   ={ t( "settingsName" ) }
					onClick      ={ ( event ) => onShowSettings( event.currentTarget ) }
				>
					<WorkspaceIcon name="settings" />
					<span>{ t( "settings" ) }</span>
				</button>
			</div>
			{ viewGroups.map( ( { key, views, hint } ) => (
				<div key={ key } className={ styles.navGroup } role="group" aria-labelledby={ `${ id }-${ key }` }>
					<p id={ `${ id }-${ key }` }>{ t( key ) }</p>
					{ views.length > 0 ? (
						views.map( ( view ) => (
							<button
								key         ={ view.id }
								type        ="button"
								aria-current={
									screen === "view" && activeViewId === view.id ? "page" : undefined
								}
								onClick     ={ () => onSelectView( view.id ) }
							>
								<WorkspaceIcon name="view" />
								<span>{ view.name }</span>
							</button>
						) )
					) : (
						<span className={ styles.emptyHint }>{ t( hint ) }</span>
					) }
				</div>
			) ) }
			{ showAccounts && (
				<div
					className ={ `${ styles.navGroup } ${ styles.accountsGroup }` }
					role      ="group"
					aria-label={ t( "accounts" ) }
				>
					{ /* A document link: leaving the dashboard then gets the unsaved-changes warning. */ }
					<a href="/accounts">
						<WorkspaceIcon name="accounts" />
						<span>{ t( "accounts" ) }</span>
					</a>
				</div>
			) }
		</nav>
	);
}

export default function WorkspaceNavigation( {
	views,
	activeViewId,
	recentIds,
	pinnedIds,
	onPinnedIdsChange,
	screen,
	showAccounts,
	onSelectView,
	onShowLookups,
	onShowFormats,
	onTakeTour,
	onShowSettings,
	heading,
	utilityActions,
	viewAction,
	children,
	lookups,
	formats,
}: WorkspaceNavigationProps ) {
	const t                                           = useTranslations( "dashboard.navigation" );
	const sidebarId                                   = useId();
	const drawerId                                    = useId();
	const drawerTitleId                               = useId();
	const [ sidebarOpen, setSidebarOpen ]             = useState( true );
	const [ mobile, setMobile ]                       = useState( false );
	const [ mobileMenuOpen, setMobileMenuOpen ]       = useState( false );
	const [ mobileMenuClosing, setMobileMenuClosing ] = useState( false );
	const mainContentRef                              = useRef<HTMLDivElement>( null );
	const menuButtonRef                               = useRef<HTMLButtonElement | null>( null );
	const drawerRef                                   = useRef<HTMLDialogElement | null>( null );

	useEffect( () => {
		const media  = window.matchMedia( "(max-width: 700px)" );
		const update = () => {
			setMobile( media.matches );
			if ( !media.matches ) {
				setMobileMenuOpen( false );
				setMobileMenuClosing( false );
			}
		};
		update();
		media.addEventListener( "change", update );
		return () => media.removeEventListener( "change", update );
	}, [] );

	useEffect( () => {
		const dialog = drawerRef.current;
		if ( !dialog ) {
			return;
		}

		if ( mobileMenuOpen && !dialog.open ) {
			dialog.showModal();
			return;
		}

		if ( !mobileMenuOpen && dialog.open ) {
			dialog.close();
			if ( mobile ) {
				window.requestAnimationFrame( () => menuButtonRef.current?.focus() );
			}
		}
	}, [ mobile, mobileMenuOpen ] );

	useEffect( () => {
		if ( !mobileMenuOpen ) {
			return;
		}
		return lockPageScroll();
	}, [ mobileMenuOpen ] );

	useEffect( () => {
		if ( !mobileMenuClosing ) {
			return;
		}
		const animations = drawerRef.current?.getAnimations() ?? [];
		let active       = true;
		void Promise.allSettled( animations.map( ( animation ) => animation.finished ) ).then( () => {
			if ( !active ) {
				return;
			}
			setMobileMenuOpen( false );
			setMobileMenuClosing( false );
		} );
		return () => {
			active = false;
		};
	}, [ mobileMenuClosing ] );

	const closeMobileMenu              = () => {
		if ( !mobileMenuOpen || mobileMenuClosing ) {
			return;
		}
		if ( window.matchMedia( "(prefers-reduced-motion: reduce)" ).matches ) {
			setMobileMenuOpen( false );
			return;
		}
		setMobileMenuClosing( true );
	};
	const navigateToView               = ( id: string ) => {
		onSelectView( id );
		closeMobileMenu();
	};
	const navigateToLookups            = () => {
		onShowLookups();
		closeMobileMenu();
	};
	const navigateToFormats            =
		onShowFormats &&
		( () => {
			onShowFormats();
			closeMobileMenu();
		} );
	const takeTour                     =
		onTakeTour &&
		( () => {
			closeMobileMenu();
			onTakeTour();
		} );
	// The drawer closes at once, so its scroll lock is released before the settings dialog takes its own,
	// and focus returns to the menu button because the drawer's button is gone.
	const openSettings                 = ( opener: HTMLButtonElement ) => {
		if ( !mobileMenuOpen ) {
			onShowSettings( opener );
			return;
		}
		setMobileMenuOpen( false );
		setMobileMenuClosing( false );
		onShowSettings( menuButtonRef.current ?? opener );
	};
	const { pinnedViews, recentViews } = groupViews( views, "", pinnedIds, recentIds );
	const sidebarLabel                 = t( sidebarOpen ? "collapse" : "expand" );

	return (
		<div className={ styles.shell }>
			<button
				ref          ={ menuButtonRef }
				className    ={ styles.mobileMenuButton }
				type         ="button"
				aria-label   ={ t( "menu" ) }
				aria-haspopup="dialog"
				aria-controls={ drawerId }
				aria-expanded={ mobileMenuOpen }
				onClick      ={ () => {
					setMobileMenuClosing( false );
					setMobileMenuOpen( true );
				} }
			>
				<WorkspaceIcon name="menu" />
			</button>
			<div className={ styles.appLayout } data-sidebar-open={ sidebarOpen }>
				<div className={ styles.utilityBar }>{ utilityActions }</div>
				<button
					className    ={ styles.sidebarToggle }
					type         ="button"
					aria-label   ={ sidebarLabel }
					aria-controls={ sidebarId }
					aria-expanded={ sidebarOpen }
					title        ={ sidebarLabel }
					onClick      ={ () => setSidebarOpen( ( open ) => !open ) }
				>
					<WorkspaceIcon name="collapse" />
					<WorkspaceIcon name="menu" />
				</button>
				<aside
					className  ={ styles.sidebar }
					id         ={ sidebarId }
					aria-label ={ t( "sidebar" ) }
					aria-hidden={ !sidebarOpen }
					inert      ={ !sidebarOpen }
				>
					<WorkspaceIdentity />
					<WorkspaceNavigationList
						activeViewId  ={ activeViewId }
						screen        ={ screen }
						showAccounts  ={ showAccounts }
						pinnedViews   ={ pinnedViews }
						recentViews   ={ recentViews }
						onSelectView  ={ navigateToView }
						onShowLookups ={ navigateToLookups }
						onShowFormats ={ navigateToFormats }
						onTakeTour    ={ takeTour }
						onShowSettings={ openSettings }
					/>
				</aside>
				<div className={ styles.mainContent } ref={ mainContentRef } tabIndex={ -1 }>
					<UpdateToast contentInset={ styles.contentInset } fallbackFocus={ mainContentRef } />
					{ screen === "view" && heading && (
						<div className={ `${ styles.contentInset } ${ styles.headingInset }` }>{ heading }</div>
					) }
					<div className={ styles.viewNavigation } hidden={ screen !== "view" }>
						{ views.length > 0 && (
							<ViewPicker
								views            ={ views }
								activeView       ={ activeViewId }
								pinnedIds        ={ pinnedIds }
								onPinnedIdsChange={ onPinnedIdsChange }
								recentIds        ={ recentIds }
								onSelectView     ={ navigateToView }
								action           ={ viewAction }
								inlineMore
							/>
						) }
					</div>
					<div className={ styles.contentInset } hidden={ screen !== "view" }>
						{ children }
					</div>
					{ screen === "lookups" && <div className={ styles.lookupsContent }>{ lookups }</div> }
					{ formats && (
						<div className={ styles.lookupsContent } hidden={ screen !== "formats" }>
							{ formats }
						</div>
					) }
				</div>
			</div>
			<dialog
				ref            ={ drawerRef }
				className      ={ styles.mobileDrawer }
				id             ={ drawerId }
				aria-labelledby={ drawerTitleId }
				data-closing   ={ mobileMenuClosing ? "" : undefined }
				onCancel       ={ ( event ) => {
					event.preventDefault();
					closeMobileMenu();
				} }
				onClick        ={ ( event ) => {
					if ( event.target === event.currentTarget ) {
						closeMobileMenu();
					}
				} }
			>
				<header className={ styles.drawerHeader }>
					<h2 id={ drawerTitleId } className={ styles.drawerTitle }>
						{ t( "workspaceMenu" ) }
					</h2>
					<WorkspaceIdentity />
					<button
						className ={ styles.drawerClose }
						type      ="button"
						aria-label={ t( "closeMenu" ) }
						onClick   ={ closeMobileMenu }
					>
						<WorkspaceIcon name="collapse" />
					</button>
				</header>
				<div className={ styles.drawerBody }>
					<WorkspaceNavigationList
						activeViewId  ={ activeViewId }
						screen        ={ screen }
						showAccounts  ={ showAccounts }
						pinnedViews   ={ pinnedViews }
						recentViews   ={ recentViews }
						firstItemFocus
						onSelectView  ={ navigateToView }
						onShowLookups ={ navigateToLookups }
						onShowFormats ={ navigateToFormats }
						onTakeTour    ={ takeTour }
						onShowSettings={ openSettings }
					/>
				</div>
			</dialog>
		</div>
	);
}
