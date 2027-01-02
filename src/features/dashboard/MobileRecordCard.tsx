"use client";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { DatasetField } from "@/lib/datasets/contracts";
import type { DashboardTableConfig } from "@/lib/dashboard/contracts";
import type { ReviewField } from "./review/model/reviewState";
import ExpandingButton from "@/components/ui/expanding-button/ExpandingButton";
import DisclosurePanel from "@/components/ui/disclosure/DisclosurePanel";
import RetainedPanel from "@/components/ui/disclosure/RetainedPanel";
import styles from "./dashboard.module.css";

export type MobileRecordField =
	| { kind: "source"; setting: DashboardTableConfig["fields"][number]; field: DatasetField }
	| { kind: "review"; field: ReviewField };

export default function MobileRecordCard( {
	id,
	recordLabel,
	reviewPanelId,
	date,
	sourceDetailsOpen,
	sourceDetailsLoading,
	reviewFieldsOpen,
	detailStrip,
	pinnedMobileFields,
	visibleReviewFields,
	renderMobileField,
	renderReviewValue,
	sourceDetailsButton,
	sourceDetails,
	detailPanelId,
	onToggleFields,
}: {
	id: string;
	recordLabel: string;
	reviewPanelId: string;
	date: ReactNode;
	sourceDetailsOpen: boolean;
	sourceDetailsLoading: boolean;
	reviewFieldsOpen: boolean;
	detailStrip: MobileRecordField[];
	pinnedMobileFields: { id: string; label: string; value: ReactNode }[];
	visibleReviewFields: ReviewField[];
	renderMobileField: ( item: MobileRecordField ) => ReactNode;
	renderReviewValue: ( field: ReviewField ) => ReactNode;
	sourceDetailsButton: ReactNode;
	sourceDetails: () => ReactNode;
	detailPanelId: string;
	onToggleFields: () => void;
} ) {
	const t           = useTranslations( "dashboard.table" );
	const fieldsLabel = t( reviewFieldsOpen ? "hideEditableFields" : "showEditableFields", {
		record: recordLabel,
	} );
	const details     = sourceDetailsOpen ? sourceDetails() : null;
	const stripFields = reviewFieldsOpen ? detailStrip.filter( ( item ) => item.kind === "source" ) : detailStrip;
	return (
		<li key={ id } className={ styles.recordCard }>
			<div className={ styles.recordHeading }>
				<div>
					<strong>{ recordLabel }</strong>
					{ date !== undefined && <p>{ date }</p> }
				</div>
				<div className={ styles.recordHeaderActions }>
					{ visibleReviewFields.length > 0 && (
						<ExpandingButton
							label           ={ t( "fields" ) }
							title           ={ fieldsLabel }
							className       ={ styles.reviewDetailsButton }
							data-tour       ="fields"
							data-tour-record={ id }
							expanded        ={ reviewFieldsOpen }
							aria-label      ={ fieldsLabel }
							aria-expanded   ={ reviewFieldsOpen }
							aria-controls   ={ reviewPanelId }
							icon            ={
								<svg viewBox="0 0 24 24" aria-hidden="true">
									<path d="m6 9 6 6 6-6" />
								</svg>
							}
							onClick         ={ onToggleFields }
						/>
					) }
					{ sourceDetailsButton }
				</div>
			</div>
			{ pinnedMobileFields.length > 0 && (
				<dl className={ styles.recordPins } aria-label={ t( "pinnedFields" ) }>
					{ pinnedMobileFields.map( ( item ) => (
						<div key={ item.id }>
							<dt>{ item.label }</dt>
							<dd>{ item.value }</dd>
						</div>
					) ) }
				</dl>
			) }
			<RetainedPanel open={ stripFields.length > 0 }>
				<dl className={ styles.recordFields }>{ stripFields.map( ( item ) => renderMobileField( item ) ) }</dl>
			</RetainedPanel>
			{ visibleReviewFields.length > 0 && (
				<DisclosurePanel
					id        ={ reviewPanelId }
					className ={ styles.mobileReviewPanel }
					role      ="region"
					aria-label={ t( "editableFields", { record: recordLabel } ) }
					open      ={ reviewFieldsOpen }
				>
					<dl className={ styles.reviewFieldStack }>
						{ visibleReviewFields.map( ( field ) => (
							<div key={ field.id }>
								<dt>{ field.label }</dt>
								<dd>{ renderReviewValue( field ) }</dd>
							</div>
						) ) }
					</dl>
				</DisclosurePanel>
			) }
			<RetainedPanel id={ detailPanelId } open={ sourceDetailsOpen }>
				<div className={ styles.cardDetails }>
					{ /* The details arrive after the section opens, so each part opens and closes on its own. */ }
					<RetainedPanel open={ sourceDetailsLoading }>{ details }</RetainedPanel>
					<RetainedPanel open={ !sourceDetailsLoading }>{ details }</RetainedPanel>
				</div>
			</RetainedPanel>
		</li>
	);
}
