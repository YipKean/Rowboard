import { useTranslations } from "next-intl";
import SingleChoiceDropdown from "@/components/dropdown/SingleChoiceDropdown";
import type { PreparedReplacement } from "./replacement";
import styles from "./imports.module.css";

type Props = {
	preparedReplacement: PreparedReplacement | null;
	replacementItems: readonly string[];
	replacementReferences: Record<string, string[]>;
	saving: boolean;
	onMapField: ( id: string, value: string ) => void;
};
export default function ReplacementImpactSummary( {
	preparedReplacement,
	replacementItems,
	replacementReferences,
	saving,
	onMapField,
}: Props ) {
	const t            = useTranslations( "dashboard.imports" );
	const fieldChanges =
		preparedReplacement?.fieldChanges.filter(
			( change ) =>
				change.oldField.available !== false || !!replacementReferences[ change.oldField.id ]?.length
		) ?? [];
	return (
		<>
			<h4>{ t( "replacementImpact" ) }</h4>
			<p>{ t( "impactItems" ) }</p>
			<ul>
				{ replacementItems.map( ( item, index ) => (
					<li key={ index }>{ item }</li>
				) ) }
			</ul>
			{ fieldChanges.length > 0 && (
				<div className={ styles.fieldList }>
					<h4>{ t( "fieldChanges" ) }</h4>
					{ fieldChanges.map( ( change ) => (
						<div className={ styles.impactField } key={ change.oldField.id }>
							<SingleChoiceDropdown
								label   ={ t( "mapField", { field: change.oldField.label } ) }
								value   ={ change.mappedCandidateId ?? "" }
								options ={ [
									{ value: "", label: t( "keepUnavailable" ) },
									...change.candidates.map( ( field ) => ( {
										value: field.id,
										label:
											field.sourceKey === field.label
												? field.label
												: `${ field.label } (${ field.sourceKey })`,
									} ) ),
								] }
								disabled={ saving }
								onChange={ ( value ) => onMapField( change.oldField.id, value ) }
							/>
							{ replacementReferences[ change.oldField.id ]?.length ? (
								<ul className={ styles.impactReferences }>
									{ replacementReferences[ change.oldField.id ].map( ( reference ) => (
										<li key={ reference }>{ reference }</li>
									) ) }
								</ul>
							) : (
								<p>{ t( "unreferencedField" ) }</p>
							) }
						</div>
					) ) }
				</div>
			) }
			{ preparedReplacement?.retiredFields.length ? (
				<div>
					<p>{ t( "retiredFields" ) }</p>
					<ul>
						{ preparedReplacement.retiredFields.map( ( field ) => (
							<li key={ field.id }>{ field.label }</li>
						) ) }
					</ul>
				</div>
			) : (
				<p>{ t( "noFieldChanges" ) }</p>
			) }
		</>
	);
}
