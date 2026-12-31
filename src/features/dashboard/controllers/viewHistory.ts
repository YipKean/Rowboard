// What each view's layout and filters were before each batch of the user's edits, so one batch can be taken
// back. In memory only. No React: `useViewHistory` shows it the drafts after each change.
import type { DashboardViewConfig, DashboardViewItem } from "@/lib/dashboard/contracts";
import { sameView } from "../model/viewStructure";

const BATCHES = 20;
// Edits closer together than this are one batch.
const IDLE_MS = 1500;

// The items with their names blanked out: a rename is not a change of layout.
function _layout( items: DashboardViewItem[] ): DashboardViewConfig {
	return {
		id: "layout",
		name: "-",
		items: items.map( ( item ) => {
			if ( item.kind === "cards" ) {
				return { ...item, title: "-", cards: item.cards.map( ( card ) => ( { ...card, name: "-" } ) ) };
			}
			if ( item.kind === "chart" ) {
				return { ...item, title: "-" };
			}
			return { ...item, title: "-", fields: item.fields.map( ( field ) => ( { ...field, label: "-" } ) ) };
		} ),
	};
}

// The items as they were, under the names tables and columns have now.
function _withNames( items: DashboardViewItem[], now: DashboardViewItem[] ): DashboardViewItem[] {
	return items.map( ( item ) => {
		const current = now.find( ( other ) => other.id === item.id );
		if ( !current ) {
			return item;
		}
		if ( item.kind === "cards" && current.kind === "cards" ) {
			const names = new Map( current.cards.map( ( card ) => [ card.id, card.name ] ) );
			return {
				...item,
				title: current.title,
				cards: item.cards.map( ( card ) => ( { ...card, name: names.get( card.id ) ?? card.name } ) ),
			};
		}
		if ( item.kind !== "table" || current.kind !== "table" ) {
			return { ...item, title: current.title };
		}
		const labels  = new Map( current.fields.map( ( field ) => [ field.fieldId, field.label ] ) );
		return {
			...item,
			title: current.title,
			fields: item.fields.map( ( field ) => ( {
				...field,
				label: labels.get( field.fieldId ) ?? field.label,
			} ) ),
		};
	} );
}

export class ViewHistory {
	private readonly steps               = new Map<string, DashboardViewItem[][]>();
	private readonly seen                = new Map<string, DashboardViewConfig>();
	private readonly times               = new Map<string, number>();
	private readonly marked              = new Set<string>();
	private readonly listeners           = new Set<() => void>();
	private current: ReadonlySet<string> = new Set();

	/** The views with something to take back. */
	undoable = () => this.current;

	subscribe = ( listener: () => void ) => {
		this.listeners.add( listener );
		return () => {
			this.listeners.delete( listener );
		};
	};

	/** The user changed this view, so what `observe` next finds different in it is theirs. */
	edited = ( id: string ) => {
		this.marked.add( id );
	};

	observe( drafts: Readonly<Record<string, DashboardViewConfig>>, now: number ) {
		// A deleted view takes its history with it, so nothing can bring it back.
		for ( const id of [ ...this.seen.keys() ] ) {
			if ( !drafts[ id ] ) {
				this.seen.delete( id );
				this.forget( id );
			}
		}
		for ( const [ id, view ] of Object.entries( drafts ) ) {
			const before = this.seen.get( id );
			// The mark waits for the change it announced.
			if ( before === view ) {
				continue;
			}
			const mine   = this.marked.delete( id );
			this.seen.set( id, view );
			if (
				!before ||
				before.items === view.items ||
				sameView( _layout( before.items ), _layout( view.items ) )
			) {
				continue;
			}
			// Another device's version replaced it: the steps lead somewhere else now.
			if ( !mine ) {
				this.forget( id );
				continue;
			}
			const last   = this.times.get( id );
			if ( last === undefined || now - last >= IDLE_MS ) {
				this.steps.set( id, [ ...( this.steps.get( id ) ?? [] ), before.items ].slice( -BATCHES ) );
			}
			this.times.set( id, now );
		}
		this.report();
	}

	/** Takes the newest batch off `view`: the items to give it, or null with nothing to take back. */
	undo( view: DashboardViewConfig ) {
		const before = this.steps.get( view.id )?.pop();
		if ( !before ) {
			return null;
		}
		const items  = _withNames( before, view.items );
		// Seen already, so applying it is not recorded as another step.
		this.seen.set( view.id, { ...view, items } );
		this.times.delete( view.id );
		this.report();
		return items;
	}

	private forget( id: string ) {
		this.steps.delete( id );
		this.times.delete( id );
	}

	private report() {
		const next   = [ ...this.steps ].flatMap( ( [ id, steps ] ) => ( steps.length ? [ id ] : [] ) );
		if ( next.length === this.current.size && next.every( ( id ) => this.current.has( id ) ) ) {
			return;
		}
		this.current = new Set( next );
		this.listeners.forEach( ( listener ) => listener() );
	}
}
