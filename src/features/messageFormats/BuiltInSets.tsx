import { useTranslations } from "next-intl";
import SettingsDisclosure from "@/components/ui/disclosure/SettingsDisclosure";
import type { BuiltInSet } from "@/lib/messageFormats/builtInSets";
import styles from "./messageFormats.module.css";
import WordingText from "./WordingText";

export default function BuiltInSets( {
	sets,
	setsOff,
	canEdit,
	onSwitch,
}: {
	sets: readonly BuiltInSet[];
	setsOff: readonly string[];
	canEdit: boolean;
	onSwitch: ( id: string, on: boolean ) => void;
} ) {
	const t = useTranslations( "messageFormats" );
	return (
		<section aria-labelledby="built-in-formats">
			<header className={ styles.sectionHeader }>
				<div>
					<h3 id="built-in-formats">{ t( "builtIn.title" ) }</h3>
					<p>{ sets.length ? t( "builtIn.intro" ) : t( "builtIn.none" ) }</p>
				</div>
			</header>
			{ sets.length > 0 && (
				<ul className={ styles.sets }>
					{ sets.map( ( set ) => (
						<li key={ set.id }>
							<label className={ styles.setSwitch }>
								<input
									type      ="checkbox"
									aria-label={ t( "builtIn.use", { set: set.name } ) }
									checked   ={ !setsOff.includes( set.id ) }
									disabled  ={ !canEdit }
									onChange  ={ ( event ) => onSwitch( set.id, event.target.checked ) }
								/>
							</label>
							<SettingsDisclosure
								className={ styles.set }
								title    ={ set.name }
								hint     ={ t( "builtIn.count", { count: set.formats.length } ) }
							>
								<ul className={ styles.setFormats }>
									{ set.formats.map( ( format ) => (
										<li key={ format.id }>
											<WordingText wording={ format.wording } />
											<small>{ t( `direction.${ format.direction }` ) }</small>
										</li>
									) ) }
								</ul>
							</SettingsDisclosure>
						</li>
					) ) }
				</ul>
			) }
		</section>
	);
}
