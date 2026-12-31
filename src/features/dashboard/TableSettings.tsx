"use client";
import { Button } from "@/components/ui/button/Button";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { useUnsavedEditor } from "@/components/ui/unsaved/unsavedEditors";
import type { DatasetDefinition, FilterOptions } from "@/lib/datasets/contracts";
import {
	defaultTableField,
	defaultTableForDataset,
	MAX_PAGE_SIZE,
	MAX_REFRESH_SECONDS,
	MAX_VISIBLE_ROWS,
	MIN_PAGE_SIZE,
	MIN_REFRESH_SECONDS,
	MIN_VISIBLE_ROWS,
	pageSizeFor,
	type DashboardTableConfig,
} from "@/lib/dashboard/contracts";
import SettingsDisclosure from "@/components/ui/disclosure/SettingsDisclosure";
import SingleChoiceDropdown, { type SingleChoiceOption } from "@/components/dropdown/SingleChoiceDropdown";
import editorStyles from "@/components/review/reviewEditor.module.css";
import NumberSetting from "./NumberSetting";
import type { ReviewTableSettings } from "./ReviewFields";
import SourceFilterEditor from "./SourceFilterEditor";
import styles from "./dashboard.module.css";

export default function TableSettings( {
	table,
	index,
	filterOptions,
	reviewSettings,
	definitions,
	datasetOptions,
	tableCount,
	canDuplicate,
	updateTable,
	moveTable,
	duplicateTable,
	removeTable,
}: {
	table: DashboardTableConfig;
	index: number;
	filterOptions: FilterOptions;
	reviewSettings: ReviewTableSettings | null;
	definitions: ReadonlyMap<string, DatasetDefinition>;
	datasetOptions: SingleChoiceOption[];
	tableCount: number;
	// False once the view holds the most items it can.
	canDuplicate: boolean;
	updateTable: ( id: string, update: ( table: DashboardTableConfig ) => DashboardTableConfig ) => void;
	moveTable: ( id: string, direction: -1 | 1 ) => void;
	duplicateTable: ( table: DashboardTableConfig ) => void;
	removeTable: ( id: string ) => void;
} ) {
	const t                   = useTranslations( "dashboard.settings" );
	const pageSizeHintId      = useId();
	// What the title box holds until it is left, which saves it.
	const [ typed, setTyped ] = useState<string | null>( null );
	useUnsavedEditor( !!typed?.trim() && typed.trim() !== table.title );
	const dataset             = definitions.get( table.datasetId );
	if ( !dataset ) {
		return null;
	}
	const sourceFields        = dataset.fields.filter( ( field ) => !field.detailOnly && field.available !== false );
	const sortableFields      = sourceFields.filter( ( field ) => dataset.capabilities.sorting.includes( field.id ) );
	const sourceFieldOptions  = ( currentId: string ) => [
		...sourceFields.map( ( field ) => ( {
			value: field.id,
			label: field.label,
			disabled: field.id !== currentId && table.fields.some( ( column ) => column.fieldId === field.id ),
		} ) ),
		...( dataset.fields.some( ( field ) => field.id === currentId && field.available === false )
			? [
					{
						value: currentId,
						label: t( "unavailableField", {
							field: dataset.fields.find( ( field ) => field.id === currentId )?.label ?? currentId,
						} ),
						disabled: true,
					},
				]
			: [] ),
	];
	return (
		<div>
			<p className={ editorStyles.modalIntro }>{ t( "intro", { title: table.title } ) }</p>
			<div className={ editorStyles.tableLayoutSettings }>
				<label>
					{ t( "title" ) }
					<input
						key         ={ table.title }
						defaultValue={ table.title }
						maxLength   ={ 80 }
						onChange    ={ ( event ) => setTyped( event.target.value ) }
						onBlur      ={ ( event ) => {
							setTyped( null );
							const title = event.currentTarget.value.trim();
							if ( !title ) {
								event.currentTarget.value = table.title;
							} else if ( title !== table.title ) {
								updateTable( table.id, ( current ) => ( { ...current, title } ) );
							}
						} }
					/>
				</label>
				<SingleChoiceDropdown
					label   ={ t( "width" ) }
					value   ={ table.span }
					options ={ [
						{ value: "half", label: t( "half" ) },
						{ value: "full", label: t( "full" ) },
					] }
					onChange={ ( value ) =>
						updateTable( table.id, ( current ) => ( {
							...current,
							span: value === "full" ? "full" : "half",
						} ) )
					}
				/>
				<label>
					{ t( "pageSize" ) }
					<NumberSetting
						min        ={ MIN_PAGE_SIZE }
						max        ={ MAX_PAGE_SIZE }
						value      ={ pageSizeFor( table ) }
						describedBy={ pageSizeHintId }
						onCommit   ={ ( next ) => {
							if ( next !== pageSizeFor( table ) ) {
								updateTable( table.id, ( current ) => ( { ...current, pageSize: next } ) );
							}
						} }
					/>
				</label>
				{ tableCount > 1 && (
					<Button variant="destructive" type="button" onClick={ () => removeTable( table.id ) }>
						{ t( "removeTable" ) }
					</Button>
				) }
				<small>{ t( "layoutHint" ) }</small>
				<small id={ pageSizeHintId }>{ t( "pageSizeHint", { max: MAX_PAGE_SIZE } ) }</small>
			</div>
			{ reviewSettings?.mobile }
			{ reviewSettings?.fieldsAndFilters }
			<SettingsDisclosure
				title={ t( "tableSettings" ) }
				hint ={ t( sortableFields.length ? "sortableTableSettingsHint" : "tableSettingsHint" ) }
			>
				<div className={ styles.settingsGrid }>
					<SingleChoiceDropdown
						label   ={ t( "dataset" ) }
						value   ={ table.datasetId }
						options ={ datasetOptions }
						onChange={ ( datasetId ) => {
							const nextDataset = definitions.get( datasetId );
							if ( !nextDataset ) {
								return;
							}
							updateTable( table.id, ( current ) => ( {
								...defaultTableForDataset( nextDataset, current.id, current.span ),
								title: nextDataset.label,
							} ) );
						} }
					/>
					<label>
						{ t( "rows" ) }
						<NumberSetting
							min     ={ MIN_VISIBLE_ROWS }
							max     ={ MAX_VISIBLE_ROWS }
							value   ={ table.visibleRows }
							onCommit={ ( next ) =>
								updateTable( table.id, ( current ) => ( { ...current, visibleRows: next } ) )
							}
						/>
					</label>
					<label>
						{ t( "seconds" ) }
						<NumberSetting
							min     ={ MIN_REFRESH_SECONDS }
							max     ={ MAX_REFRESH_SECONDS }
							value   ={ table.refreshSeconds }
							onCommit={ ( next ) =>
								updateTable( table.id, ( current ) => ( { ...current, refreshSeconds: next } ) )
							}
						/>
					</label>
					{ dataset.capabilities.details && (
						<SingleChoiceDropdown
							label   ={ t( "details" ) }
							value   ={ table.detailsMode ?? "inline" }
							options ={ [
								{ value: "inline", label: t( "inline" ) },
								{ value: "popout", label: t( "popout" ) },
							] }
							onChange={ ( value ) =>
								updateTable( table.id, ( current ) => ( {
									...current,
									detailsMode: value === "popout" ? "popout" : "inline",
								} ) )
							}
						/>
					) }
					{ sortableFields.length > 0 && (
						<SingleChoiceDropdown
							label   ={ t( "sortField" ) }
							value   ={ table.sort?.fieldId ?? "" }
							options ={ [
								{ value: "", label: t( "sourceOrder" ) },
								...sortableFields.map( ( field ) => ( {
									value: field.id,
									label:
										table.fields.find( ( item ) => item.fieldId === field.id )?.label ||
										field.label,
								} ) ),
							] }
							onChange={ ( fieldId ) =>
								updateTable( table.id, ( current ) => ( {
									...current,
									sort: fieldId
										? { fieldId, direction: current.sort?.direction ?? "ascending" }
										: undefined,
								} ) )
							}
						/>
					) }
					{ sortableFields.length > 0 && table.sort && (
						<SingleChoiceDropdown
							label   ={ t( "sortDirection" ) }
							value   ={ table.sort.direction }
							options ={ [
								{ value: "ascending", label: t( "ascending" ) },
								{ value: "descending", label: t( "descending" ) },
							] }
							onChange={ ( value ) => {
								const direction = value === "descending" ? "descending" : "ascending";
								updateTable( table.id, ( current ) =>
									current.sort
										? { ...current, sort: { ...current.sort, direction } }
										: current
								);
							} }
						/>
					) }
				</div>
			</SettingsDisclosure>

			<SettingsDisclosure title={ t( "sourceFields" ) } hint={ t( "sourceFieldsHint" ) }>
				<div className={ styles.fieldList }>
					{ table.fields.map( ( setting, fieldIndex ) => {
						const field = dataset.fields.find( ( item ) => item.id === setting.fieldId );
						return (
							<div
								className={ styles.fieldRow }
								id       ={ `source-field-${ table.id }-${ setting.fieldId }` }
								key      ={ `${ table.id }-${ setting.fieldId }` }
							>
								<SingleChoiceDropdown
									label   ={ t( "field" ) }
									value   ={ setting.fieldId }
									options ={ sourceFieldOptions( setting.fieldId ) }
									onChange={ ( fieldId ) => {
										const nextField = sourceFields.find( ( item ) => item.id === fieldId );
										if ( !nextField ) {
											return;
										}
										updateTable( table.id, ( current ) => ( {
											...current,
											fields: current.fields.map( ( item, itemIndex ) =>
												itemIndex === fieldIndex
													? {
															...item,
															fieldId: nextField.id,
															label: nextField.label,
															width: nextField.type === "json" ? 240 : 180,
															numberPrefix: undefined,
														}
													: item
											),
										} ) );
										window.requestAnimationFrame( () => {
											document
												.getElementById( `source-field-${ table.id }-${ nextField.id }` )
												?.querySelector( "button" )
												?.focus( { preventScroll: true } );
										} );
									} }
								/>
								<div>
									<label>
										{ t( "label" ) }
										<input
											value   ={ setting.label }
											onChange={ ( event ) =>
												updateTable( table.id, ( current ) => ( {
													...current,
													fields: current.fields.map( ( item, itemIndex ) =>
														itemIndex === fieldIndex
															? { ...item, label: event.target.value }
															: item
													),
												} ) )
											}
										/>
									</label>
									{ field?.type === "number" && (
										<label>
											{ t( "numberPrefix" ) }
											<input
												value    ={ setting.numberPrefix ?? "" }
												maxLength={ 20 }
												onChange ={ ( event ) =>
													updateTable( table.id, ( current ) => ( {
														...current,
														fields: current.fields.map( ( item ) =>
															item.fieldId === setting.fieldId
																? {
																		...item,
																		numberPrefix:
																			event.target.value || undefined,
																	}
																: item
														),
													} ) )
												}
											/>
										</label>
									) }
								</div>
								<label>
									{ t( "columnWidth" ) }
									<NumberSetting
										min     ={ 80 }
										max     ={ 640 }
										value   ={ setting.width }
										onCommit={ ( next ) =>
											updateTable( table.id, ( current ) => ( {
												...current,
												fields: current.fields.map( ( item, itemIndex ) =>
													itemIndex === fieldIndex ? { ...item, width: next } : item
												),
											} ) )
										}
									/>
								</label>
								<div className={ styles.reorderButtons }>
									<Button
										iconOnly
										type      ="button"
										disabled  ={ fieldIndex === 0 }
										aria-label={ t( "fieldUp", { field: field?.label || setting.label } ) }
										onClick   ={ () =>
											updateTable( table.id, ( current ) => {
												const fields                                       = [ ...current.fields ];
												[ fields[ fieldIndex - 1 ], fields[ fieldIndex ] ] = [
													fields[ fieldIndex ],
													fields[ fieldIndex - 1 ],
												];
												return { ...current, fields };
											} )
										}
									>
										↑
									</Button>
									<Button
										iconOnly
										type      ="button"
										disabled  ={ fieldIndex === table.fields.length - 1 }
										aria-label={ t( "fieldDown", { field: field?.label || setting.label } ) }
										onClick   ={ () =>
											updateTable( table.id, ( current ) => {
												const fields                                       = [ ...current.fields ];
												[ fields[ fieldIndex ], fields[ fieldIndex + 1 ] ] = [
													fields[ fieldIndex + 1 ],
													fields[ fieldIndex ],
												];
												return { ...current, fields };
											} )
										}
									>
										↓
									</Button>
									<Button
										variant   ="destructive"
										type      ="button"
										disabled  ={ table.fields.length <= 1 }
										aria-label={ t( "removeField", {
											field: field?.label || setting.label,
										} ) }
										onClick   ={ () =>
											updateTable( table.id, ( current ) => ( {
												...current,
												fields: current.fields.filter(
													( _, itemIndex ) => itemIndex !== fieldIndex
												),
											} ) )
										}
									>
										{ t( "remove" ) }
									</Button>
								</div>
							</div>
						);
					} ) }
				</div>
				<Button
					type    ="button"
					disabled={
						!sourceFields.some( ( field ) => !table.fields.some( ( item ) => item.fieldId === field.id ) )
					}
					onClick ={ () => {
						const nextField = sourceFields.find(
							( field ) => !table.fields.some( ( item ) => item.fieldId === field.id )
						);
						if ( !nextField ) {
							return;
						}
						updateTable( table.id, ( current ) => ( {
							...current,
							fields: [ ...current.fields, defaultTableField( nextField ) ],
						} ) );
					} }
				>
					{ t( "addField" ) }
				</Button>
			</SettingsDisclosure>

			<SourceFilterEditor
				table        ={ table }
				dataset      ={ dataset }
				filterOptions={ filterOptions }
				updateTable  ={ updateTable }
			/>

			<div className={ styles.settingsFooter }>
				<div className={ styles.settingsButtons }>
					<div className={ styles.moveButtons }>
						<Button type="button" disabled={ index === 0 } onClick={ () => moveTable( table.id, -1 ) }>
							{ t( "up" ) }
						</Button>
						<Button
							type    ="button"
							disabled={ index === tableCount - 1 }
							onClick ={ () => moveTable( table.id, 1 ) }
						>
							{ t( "down" ) }
						</Button>
					</div>
					<Button type="button" disabled={ !canDuplicate } onClick={ () => duplicateTable( table ) }>
						{ t( "duplicate" ) }
					</Button>
				</div>
			</div>
		</div>
	);
}
