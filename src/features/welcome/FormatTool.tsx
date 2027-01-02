"use client";
import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { MAX_FIELDS, MAX_WORDING } from "@/lib/messageFormats/wording";
import { useChart } from "./chartState";
import { readMessage, type Problem, type Reading } from "./readMessage";
import { EXAMPLES, formatAmount } from "./samples";
import styles from "./welcome.module.css";

function useProblemText() {
	const t = useTranslations( "messageFormats.wording" );
	return ( problem: Problem ) => {
		if ( problem === "tooLong" ) {
			return t( "tooLong", { max: MAX_WORDING } );
		}
		return problem === "tooManyFields" ? t( "tooManyFields", { max: MAX_FIELDS } ) : t( problem );
	};
}

/** What the format found in the message, or why it found nothing. A new example's fields drop into place. */
function ReadingResult( { reading, example }: { reading: Reading; example: number } ) {
	const t           = useTranslations( "welcome.formats" );
	const problemText = useProblemText();
	if ( reading.result !== "read" ) {
		return (
			<p className={ styles.problem }>
				{ reading.result === "noFit" ? t( "noFit" ) : problemText( reading.problem ) }
			</p>
		);
	}
	return (
		<>
			<p className={ styles.message }>
				{ reading.pieces.map( ( piece, index ) =>
					piece.field ? (
						<mark key={ index }>{ piece.text }</mark>
					) : (
						<span key={ index }>{ piece.text }</span>
					)
				) }
			</p>
			<dl key={ example } className={ `${ styles.found }${ example ? ` ${ styles.arriving }` : "" }` }>
				{ reading.fields.map( ( field ) => (
					<div key={ field.name }>
						<dt>{ field.name }</dt>
						<dd>{ field.value }</dd>
					</div>
				) ) }
			</dl>
		</>
	);
}

/** Try a message format on a made-up message, with the rules the dashboard uses. */
export default function FormatTool() {
	const t                         = useTranslations( "welcome.formats" );
	const noCategory                = useTranslations( "welcome.chart" )( "noCategory" );
	const { add }                   = useChart();
	const id                        = useId();
	const [ picked, setPicked ]     = useState<string | null>( EXAMPLES[ 0 ].id );
	const [ picks, setPicks ]       = useState( 0 );
	const [ format, setFormat ]     = useState<string>( EXAMPLES[ 0 ].format );
	const [ message, setMessage ]   = useState<string>( EXAMPLES[ 0 ].message );
	const [ addedNow, setAddedNow ] = useState<{ merchant: string; amount: number } | null>( null );
	const reading                   = readMessage( format, message );
	const payment                   = reading.result === "read" ? reading.payment : null;

	function pick( example: ( typeof EXAMPLES )[number] ) {
		setPicked( example.id );
		setPicks( picks + 1 );
		setFormat( example.format );
		setMessage( example.message );
		setAddedNow( null );
	}
	function note() {
		if ( addedNow ) {
			return t.rich( "added", {
				amount: formatAmount( addedNow.amount ),
				merchant: addedNow.merchant,
				link: ( chunks ) => <a href="#chart">{ chunks }</a>,
			} );
		}
		return reading.result === "read" && !payment ? t( "notForChart" ) : t( "hint" );
	}

	return (
		<div className={ styles.panel }>
			<div className={ styles.picks } role="group" aria-label={ t( "examples" ) }>
				{ EXAMPLES.map( ( example ) => (
					<button
						key         ={ example.id }
						type        ="button"
						aria-pressed={ picked === example.id }
						onClick     ={ () => pick( example ) }
					>
						{ t( example.id ) }
					</button>
				) ) }
			</div>
			<label htmlFor={ `${ id }-format` }>{ t( "format" ) }</label>
			<textarea
				id        ={ `${ id }-format` }
				rows      ={ 2 }
				spellCheck={ false }
				value     ={ format }
				onChange  ={ ( event ) => {
					setFormat( event.target.value );
					setPicked( null );
					setAddedNow( null );
				} }
			/>
			<label htmlFor={ `${ id }-message` }>{ t( "message" ) }</label>
			<textarea
				id        ={ `${ id }-message` }
				rows      ={ 2 }
				spellCheck={ false }
				value     ={ message }
				onChange  ={ ( event ) => {
					setMessage( event.target.value );
					setPicked( null );
					setAddedNow( null );
				} }
			/>
			<div className={ styles.reading }>
				<div className={ styles.result } aria-live="polite">
					<ReadingResult reading={ reading } example={ picks } />
				</div>
				<button
					type     ="button"
					className={ `${ styles.action } ${ styles.brand }` }
					disabled ={ !payment }
					onClick  ={ () => {
						if ( payment ) {
							add( payment, noCategory );
							setAddedNow( payment );
						}
					} }
				>
					{ t( "add" ) }
				</button>
				<p className={ styles.hint } role="status">
					{ note() }
				</p>
			</div>
		</div>
	);
}
