import { useId, type ReactNode, type Ref } from "react";
import styles from "./dashboard.module.css";

/** One titled group of Workspace settings: the title and its notes beside the controls. */
export default function SettingsSection( {
	title,
	description,
	descriptionId,
	status,
	headingRef,
	children,
}: {
	title: string;
	description?: string;
	descriptionId?: string;
	status?: ReactNode;
	// Given when focus has to be able to land on the title.
	headingRef?: Ref<HTMLHeadingElement>;
	children: ReactNode;
} ) {
	const headingId = useId();
	return (
		<section className={ styles.workspaceSection } aria-labelledby={ headingId }>
			<div className={ styles.workspaceSectionIntro }>
				<h3 id={ headingId } ref={ headingRef } tabIndex={ headingRef ? -1 : undefined }>
					{ title }
				</h3>
				{ description && (
					<p id={ descriptionId } className={ styles.saveState }>
						{ description }
					</p>
				) }
				{ status }
			</div>
			<div className={ styles.workspaceSectionControls }>{ children }</div>
		</section>
	);
}
