"use client";

import { Button } from "@/components/ui/button/Button";
import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";
import { Modal } from "@/components/ui/dialog/Modal";
import SingleChoiceDropdown from "@/components/dropdown/SingleChoiceDropdown";
import type { DatasetField, SourceConnections } from "@/lib/datasets/contracts";
import { discoveredPath, MAX_DISCOVERED_FIELDS } from "@/lib/datasets/fieldDiscovery";
import styles from "./dashboard.module.css";

export type SourceFieldList = { sourceId: string; fields: DatasetField[]; limitReached: boolean };

const typeKeys = {
	text: "typeText",
	number: "typeNumber",
	boolean: "typeBoolean",
	date: "typeDate",
	json: "typeJson",
} as const;

function SourceFields( { list }: { list: SourceFieldList } ) {
	const t = useTranslations( "sources.connection" );
	return (
		<details className={ styles.sourceFields }>
			<summary>{ t( "fieldsSummary", { count: list.fields.length } ) }</summary>
			<div className={ styles.sourceFieldsBody }>
				{ list.fields.length === 0 ? (
					<p>{ t( "fieldsEmpty" ) }</p>
				) : (
					<ul className={ styles.sourceFieldList }>
						{ list.fields.map( ( field ) => (
							<li key={ field.id }>
								<span>{ field.label }</span>
								<span>{ t( typeKeys[ field.type ] ) }</span>
								<span className={ styles.sourceFieldPath }>
									{ ( discoveredPath( field.id ) ?? [ field.id ] ).join( " › " ) }
								</span>
							</li>
						) ) }
					</ul>
				) }
				{ list.limitReached && <p>{ t( "fieldsLimit", { max: MAX_DISCOVERED_FIELDS } ) }</p> }
				<p>{ t( "fieldsAutomatic" ) }</p>
			</div>
		</details>
	);
}

type Problem = "rememberFailed" | "rememberSignedOut" | "forgetFailed";

export default function ConnectionDialog( {
	connections,
	sourceFields = [],
	sourceId,
	opener,
	onClose,
}: {
	connections: SourceConnections;
	sourceFields?: SourceFieldList[];
	sourceId?: string;
	opener: HTMLElement;
	onClose: () => void;
} ) {
	const t                             = useTranslations( "sources.connection" );
	const sources                       = connections.sources.filter( ( source ) => source.status !== "not-required" );
	const [ selectedId, setSelectedId ] = useState( sourceId ?? sources[ 0 ]?.id );
	const [ token, setToken ]           = useState( "" );
	const source                        = sources.find( ( item ) => item.id === selectedId );
	const fieldList                     = sourceFields.find( ( item ) => item.sourceId === selectedId );
	// Null until the user changes the toggle for this source.
	const [ choice, setChoice ]         = useState<boolean | null>( null );
	const [ working, setWorking ]       = useState( false );
	const [ problem, setProblem ]       = useState<Problem | null>( null );
	const hintId                        = useId();
	const remembered                    = connections.remembered;
	const hasRemembered                 = !!source && !!remembered?.sourceIds.has( source.id );
	const staysConnected                = !!remembered?.available && ( choice ?? hasRemembered );

	function selectSource( id: string ) {
		setSelectedId( id );
		setToken( "" );
		setChoice( null );
		setProblem( null );
	}

	function close() {
		if ( !working ) {
			onClose();
		}
	}

	// Closes once `work` has nothing to report. Closing before that would hide a failure.
	async function _finish( work: Promise<Problem | null> ) {
		setWorking( true );
		setProblem( null );
		const found = await work;
		setWorking( false );
		setProblem( found );
		if ( !found ) {
			onClose();
		}
	}

	async function _connect( id: string ): Promise<Problem | null> {
		if ( staysConnected && remembered ) {
			const result = await remembered.remember( id, token );
			if ( result === "saved" ) {
				return null;
			}
			return result === "signedOut" ? "rememberSignedOut" : "rememberFailed";
		}
		// Turned off, so an earlier remembered token must not reconnect this source later.
		if ( hasRemembered && !( await remembered?.forget( id ) ) ) {
			return "forgetFailed";
		}
		connections.connect( id, token );
		return null;
	}

	async function _clear( id: string ): Promise<Problem | null> {
		if ( hasRemembered && !( await remembered?.forget( id ) ) ) {
			return "forgetFailed";
		}
		connections.disconnect( id );
		return null;
	}

	function submit( event: FormEvent<HTMLFormElement> ) {
		event.preventDefault();
		if ( source && token.trim() && !working ) {
			void _finish( _connect( source.id ) );
		}
	}

	function clearToken() {
		if ( source ) {
			void _finish( _clear( source.id ) );
		}
	}

	return (
		<Modal
			title  ={ t( "title" ) }
			opener ={ opener }
			onClose={ close }
			footer ={
				<>
					<Button type="button" disabled={ working } onClick={ close }>
						{ t( "cancel" ) }
					</Button>
					<Button
						variant ="primary"
						type    ="submit"
						form    ="live-connection-form"
						disabled={ !source || !token.trim() || working }
					>
						{ sources.length === 1 ? t( "connectTables" ) : t( "connectSource" ) }
					</Button>
				</>
			}
		>
			<form id="live-connection-form" className={ styles.connectionBar } onSubmit={ submit }>
				<div>
					{ sources.length > 1 && (
						<SingleChoiceDropdown
							label   ={ t( "source" ) }
							value   ={ selectedId ?? "" }
							options ={ sources.map( ( item ) => ( { value: item.id, label: item.label } ) ) }
							onChange={ selectSource }
							disabled={ working }
						/>
					) }
					{ source ? (
						<>
							<label className={ styles.connectionLabel } htmlFor="source-credential">
								{ t( "token" ) }
							</label>
							<input
								id          ="source-credential"
								type        ="password"
								autoComplete="off"
								value       ={ token }
								onChange    ={ ( event ) => setToken( event.target.value ) }
								placeholder ={ t( "placeholder" ) }
								maxLength   ={ 4096 }
							/>
							{ remembered?.available && (
								<label className={ styles.rememberToggle }>
									<input
										type            ="checkbox"
										checked         ={ staysConnected }
										disabled        ={ working }
										aria-describedby={ hintId }
										onChange        ={ ( event ) => setChoice( event.target.checked ) }
									/>
									<span>{ t( "remember" ) }</span>
								</label>
							) }
							<p id={ hintId }>{ t( staysConnected ? "rememberHint" : "memoryOnly" ) }</p>
							{ problem && (
								<p className={ styles.tableError } role="alert">
									{ t( problem ) }
								</p>
							) }
							{ fieldList && <SourceFields list={ fieldList } /> }
							{ ( source.status === "connecting" ||
								source.status === "ready" ||
								source.status === "error" ) && (
								<Button
									variant ="destructive"
									type    ="button"
									disabled={ working }
									onClick ={ clearToken }
								>
									{ t( "clear" ) }
								</Button>
							) }
						</>
					) : (
						<p>{ t( "empty" ) }</p>
					) }
				</div>
			</form>
		</Modal>
	);
}
