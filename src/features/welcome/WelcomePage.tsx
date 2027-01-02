import { useTranslations } from "next-intl";
import { ChartProvider } from "./chartState";
import CopyCode from "./CopyCode";
import { instrumentSans } from "./font/font";
import FormatTool from "./FormatTool";
import HeroPicture from "./HeroPicture";
import { BrowserPicture, ComputerPicture, VercelPicture } from "./HomePictures";
import { RevealBlock, RevealItem } from "./Reveal";
import { LOOKUPS } from "./samples";
import SpendChart from "./SpendChart";
import styles from "./welcome.module.css";

const GITHUB    = "https://github.com/YipKean/Rowboard";
const FEATURES  = [ "file", "notes", "saves", "offline", "phone", "people" ] as const;
const QUESTIONS = [ "bank", "codes", "spending", "cost" ] as const;
const HOMES     = [
	{ id: "browser", Picture: BrowserPicture },
	{ id: "computer", Picture: ComputerPicture },
	{ id: "vercel", Picture: VercelPicture },
] as const;
const CLONE     = `git clone ${ GITHUB }.git
cd Rowboard
npm ci`;

function _code( chunks: React.ReactNode ) {
	return <code>{ chunks }</code>;
}

/** Opens the dashboard with a full page load: its content policy, which SQLite import needs, belongs to the
 * page that was loaded and would not change with a client-side link. */
function DemoLink( { className, children }: { className: string; children: React.ReactNode } ) {
	return (
		// eslint-disable-next-line @next/next/no-html-link-for-pages -- a full load is needed, see above
		<a className={ `${ styles.action } ${ className }` } href="/">
			{ children }
		</a>
	);
}

function Hero() {
	const t   = useTranslations( "welcome.hero" );
	const nav = useTranslations( "welcome.nav" );
	return (
		<header className={ `${ styles.band } ${ styles.hero }` }>
			<div className={ styles.inner }>
				<nav aria-label={ nav( "label" ) }>
					<a className={ styles.logo } href="#top" id="top">
						<svg viewBox="0 0 26 26" aria-hidden="true">
							<g fill="none" stroke="#fff" strokeWidth="2.6">
								<rect x="2" y="4" width="11" height="9" rx="1" />
								<rect x="13" y="4" width="11" height="9" rx="1" />
								<rect x="2" y="13" width="11" height="9" rx="1" />
								<rect x="13" y="13" width="11" height="9" rx="1" />
							</g>
						</svg>
						{ nav( "home" ) }
					</a>
					<a className={ styles.wideOnly } href="#formats">
						{ nav( "how" ) }
					</a>
					<a className={ styles.wideOnly } href="#data">
						{ nav( "data" ) }
					</a>
					<a className={ styles.wideOnly } href="#setup">
						{ nav( "setup" ) }
					</a>
					<a href={ GITHUB }>{ nav( "github" ) }</a>
				</nav>
				<div className={ styles.pair }>
					<div className={ styles.opening }>
						<h1>{ t( "title" ) }</h1>
						<p>{ t( "lead" ) }</p>
						<div className={ styles.actions }>
							<DemoLink className={ styles.bright }>{ t( "demo" ) }</DemoLink>
							<a className={ `${ styles.action } ${ styles.outline }` } href="#setup">
								{ t( "setup" ) }
							</a>
						</div>
						<small>{ t( "note" ) }</small>
					</div>
					<HeroPicture />
				</div>
			</div>
		</header>
	);
}

function Formats() {
	const t = useTranslations( "welcome.formats" );
	return (
		<section className={ styles.band } id="formats">
			<div className={ `${ styles.inner } ${ styles.pair }` }>
				<div>
					<h2>{ t( "title" ) }</h2>
					<p className={ styles.lead }>{ t( "lead" ) }</p>
					<p className={ styles.lead }>{ t.rich( "own", { code: _code } ) }</p>
					<p className={ styles.lead }>{ t( "phone" ) }</p>
				</div>
				<FormatTool />
			</div>
		</section>
	);
}

function Charts() {
	const t = useTranslations( "welcome.chart" );
	return (
		<section className={ `${ styles.band } ${ styles.soft }` }>
			<div className={ `${ styles.inner } ${ styles.pair } ${ styles.fromTop }` }>
				<div>
					<h2>{ t( "title" ) }</h2>
					<p className={ styles.lead }>{ t( "lead" ) }</p>
					<p className={ styles.lead }>{ t( "money" ) }</p>
				</div>
				<SpendChart />
			</div>
		</section>
	);
}

function EveryDay() {
	const t    = useTranslations( "welcome.lookup" );
	const more = useTranslations( "welcome.more" );
	return (
		<section className={ styles.band }>
			<div className={ `${ styles.inner } ${ styles.pair }` }>
				<div>
					<h2>{ t( "title" ) }</h2>
					<p className={ styles.lead }>{ t( "lead" ) }</p>
					<p className={ styles.lead }>{ t( "plain" ) }</p>
				</div>
				<ul className={ styles.lookups }>
					{ LOOKUPS.map( ( { before, keyword, after, category } ) => (
						<RevealItem key={ keyword }>
							<div>
								{ before }
								<mark className={ styles.sweep }>{ keyword }</mark>
								{ after }
							</div>
							<span>{ category }</span>
						</RevealItem>
					) ) }
				</ul>
			</div>
			<div className={ styles.inner }>
				<h2>{ more( "title" ) }</h2>
				<dl className={ styles.features }>
					{ FEATURES.map( ( id ) => (
						<div key={ id }>
							<dt>{ more( id ) }</dt>
							<dd>{ more( `${ id }Text` ) }</dd>
						</div>
					) ) }
				</dl>
			</div>
		</section>
	);
}

function Homes() {
	const t = useTranslations( "welcome.data" );
	return (
		<section className={ `${ styles.band } ${ styles.where }` } id="data">
			<div className={ styles.inner }>
				<h2>{ t( "title" ) }</h2>
				<p className={ styles.lead }>{ t( "lead" ) }</p>
				<div className={ styles.homes }>
					{ HOMES.map( ( { id, Picture } ) => (
						<RevealBlock key={ id }>
							<Picture moving={ styles.moving } />
							<h3>{ t( `${ id }.title` ) }</h3>
							<dl>
								<dt>{ t( "keptIn" ) }</dt>
								<dd>{ t( `${ id }.keptIn` ) }</dd>
								<dt>{ t( "accounts" ) }</dt>
								<dd>{ t( `${ id }.accounts` ) }</dd>
								<dt>{ t( "goodFor" ) }</dt>
								<dd>{ t( `${ id }.goodFor` ) }</dd>
							</dl>
						</RevealBlock>
					) ) }
				</div>
			</div>
		</section>
	);
}

function Setup() {
	const t         = useTranslations( "welcome.setup" );
	const questions = useTranslations( "welcome.questions" );
	return (
		<section className={ styles.band } id="setup">
			<div className={ `${ styles.inner } ${ styles.pair } ${ styles.fromTop }` }>
				<div>
					<h2>{ t( "title" ) }</h2>
					<p className={ styles.lead }>{ t( "lead" ) }</p>
					<p className={ styles.lead }>
						{ t.rich( "guide", { link: ( chunks ) => <a href={ `${ GITHUB }#readme` }>{ chunks }</a> } ) }
					</p>
				</div>
				<ol className={ styles.steps }>
					<li>
						<p>{ t( "get" ) }</p>
						<CopyCode code={ CLONE } />
					</li>
					<li>
						<p>{ t.rich( "file", { code: _code } ) }</p>
						<CopyCode code="DATA_DIR=off" />
					</li>
					<li>
						<p>{ t.rich( "start", { code: _code } ) }</p>
						<CopyCode code="npm run dev" />
					</li>
				</ol>
			</div>
			<div className={ styles.inner }>
				<h2>{ questions( "title" ) }</h2>
				<div className={ styles.questions }>
					{ QUESTIONS.map( ( id, index ) => (
						<details key={ id } open={ index === 0 }>
							<summary>{ questions( id ) }</summary>
							<p>{ questions( `${ id }Text` ) }</p>
						</details>
					) ) }
				</div>
			</div>
		</section>
	);
}

function Ending() {
	const t = useTranslations( "welcome.end" );
	return (
		<>
			<section className={ `${ styles.band } ${ styles.ending }` }>
				<div className={ styles.inner }>
					<div>
						<h2>{ t( "title" ) }</h2>
						<p>{ t( "lead" ) }</p>
					</div>
					<div className={ styles.actions }>
						<DemoLink className={ styles.dark }>{ t( "demo" ) }</DemoLink>
						<a className={ `${ styles.action } ${ styles.outline }` } href={ GITHUB }>
							{ t( "github" ) }
						</a>
					</div>
				</div>
			</section>
			<footer>
				<div className={ styles.inner }>
					<p>{ t( "madeUp" ) }</p>
					<a href={ `${ GITHUB }/releases` }>{ t( "releases" ) }</a>
					<a href={ `${ GITHUB }/blob/main/LICENSE` }>{ t( "licence" ) }</a>
				</div>
			</footer>
		</>
	);
}

/** What a new visitor to the public demo sees first. */
export default function WelcomePage() {
	return (
		<div className={ `${ styles.page } ${ instrumentSans.className }` }>
			<Hero />
			<main>
				<ChartProvider>
					<Formats />
					<Charts />
				</ChartProvider>
				<EveryDay />
				<Homes />
				<Setup />
			</main>
			<Ending />
		</div>
	);
}
