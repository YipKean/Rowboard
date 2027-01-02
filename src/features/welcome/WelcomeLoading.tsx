import styles from "./welcome.module.css";

/** The first screen's colour for the moment before the page arrives, in place of "Loading dashboard…". */
export default function WelcomeLoading() {
	return <div className={ styles.loading } aria-busy="true" />;
}
