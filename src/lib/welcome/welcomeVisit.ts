// Which requests see the welcome page instead of the dashboard. Nothing here reads a setting or a clock, so
// the proxy decides when it applies.

export const WELCOME_PATH   = "/welcome";
/** Remembers that this browser was shown the welcome page. It says nothing else about the visitor. */
export const WELCOME_COOKIE = "dashboard_welcome";

const WELCOME_SHOWN = "shown";
const YEAR_SECONDS  = 365 * 24 * 60 * 60;

/** A person opening a page. Reads by the service worker, link previews and scripts are not, and neither is a
 * browser too old to say. */
function _opensPage( headers: Headers ) {
	return headers.get( "sec-fetch-mode" ) === "navigate" && headers.get( "sec-fetch-dest" ) === "document";
}

export type WelcomeVisit = {
	headers: Headers;
	/** Whether the browser holds a session cookie. It may have ended: the dashboard deals with that. */
	signedIn: boolean;
	/** The value of the welcome cookie, if the browser sent one. */
	shown: string | undefined;
};

/** Whether someone who asked for the dashboard goes to the welcome page first. */
export function goesToWelcome( { headers, signedIn, shown }: WelcomeVisit ) {
	// A link inside Rowboard always reaches the dashboard, also in a browser that keeps no cookies.
	const fromRowboard = headers.get( "sec-fetch-site" ) === "same-origin";
	return _opensPage( headers ) && !signedIn && !shown && !fromRowboard;
}

/** Whether this request shows the welcome page to someone. A page fetched ahead of time may never be seen. */
export function showsWelcome( headers: Headers ) {
	return _opensPage( headers ) && !headers.get( "sec-purpose" )?.includes( "prefetch" );
}

/** The Set-Cookie value that remembers the welcome page was shown, for another year. */
export function welcomeCookie( secure: boolean ) {
	return `${ WELCOME_COOKIE }=${ WELCOME_SHOWN }; Path=/; Max-Age=${ YEAR_SECONDS }; HttpOnly; SameSite=Lax${ secure ? "; Secure" : "" }`;
}
