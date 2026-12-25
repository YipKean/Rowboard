// A stand-in for the phone: sends made-up notifications to a Rowboard webhook the way the
// NotificationForwarder app does, so no real phone is needed (README, Try it without a phone).
//   node scripts/testPhone.mjs                          sends the samples
//   node scripts/testPhone.mjs "any text" ["app name"]  sends one message
// WEBHOOK_URL and WEBHOOK_BEARER_TOKEN say where to send, and as which phone.
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

/** One of each case the receiver tells apart. It must refuse the last one. */
export const SAMPLES = [
	{ appName: "Test Wallet", text: "You have paid RM12.50 to Test Petrol" },
	{ appName: "Test Bank", text: "RM20.50 paid at Test Burger using your Main Account." },
	{
		appName: "Test Wallet",
		text: "Tan Test has transferred RM100.00 to you. Tap here to check the details.",
	},
	{ appName: "Test Wallet", text: "Get RM5 cashback this weekend!" },
	{ appName: "Test Chat", text: "Dinner at 7?" },
	{ appName: "Test Bank", text: "Your OTP is 123456" },
];

/** The fields the app sends (its WebhookClient.kt). Compare them when the app changes. */
export function phoneUpload( { appName, text } ) {
	return {
		schemaVersion: 2,
		eventId: randomUUID(),
		deviceId: "test-phone",
		packageName: `com.test.${ appName.toLowerCase().replace( /[^a-z0-9]+/g, "" ) || "app" }`,
		appName,
		title: "Notification",
		text,
		bigText: null,
		postedAt: Date.now(),
		notificationKey: "test",
	};
}

/** What the app makes of an answer. It gives up after a redirect or a 4xx, except 429. */
export function outcome( status, code ) {
	if ( status >= 200 && status < 300 ) {
		return "stored";
	}
	const givesUp = status >= 300 && status < 500 && status !== 429;
	return `${ code ?? "no reason given" }: the app would ${ givesUp ? "drop it" : "try again later" }`;
}

async function _send( url, token, message ) {
	try {
		const response = await fetch( url, {
			method: "POST",
			headers: { Authorization: `Bearer ${ token }`, "Content-Type": "application/json; charset=utf-8" },
			body: JSON.stringify( phoneUpload( message ) ),
			redirect: "manual",
			signal: AbortSignal.timeout( 20_000 ),
		} );
		const reply    = await response.json().catch( () => null );
		console.log( `${ response.status }  ${ message.text }\n     ${ outcome( response.status, reply?.code ) }` );
		return response.ok;
	} catch ( error ) {
		console.log( `---  ${ message.text }\n     ${ outcome( 0, error.cause?.code ?? error.name ) }` );
		return false;
	}
}

async function _main( [ text, appName = "Test Bank" ] ) {
	const url        = process.env.WEBHOOK_URL?.trim();
	const token      = process.env.WEBHOOK_BEARER_TOKEN?.trim();
	if ( !url || !token ) {
		console.error( "Set WEBHOOK_URL and WEBHOOK_BEARER_TOKEN first (README, Try it without a phone)." );
		process.exitCode = 1;
		return;
	}
	let stored       = 0;
	for ( const message of text ? [ { appName, text } ] : SAMPLES ) {
		stored += Number( await _send( url, token, message ) );
	}
	process.exitCode = stored ? 0 : 1;
}

if ( process.argv[ 1 ] && import.meta.url === pathToFileURL( process.argv[ 1 ] ).href ) {
	await _main( process.argv.slice( 2 ) );
}
