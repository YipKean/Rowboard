import assert from "node:assert/strict";
import { test } from "node:test";
import { compileWording, matchLine } from "@/lib/messageFormats/match";
import { activateFormats } from "@/lib/messageFormats/apply";
import { compareRecentFormats } from "@/lib/messageFormats/comparison";
import type { FormatDocument, MessageFormat } from "@/lib/messageFormats/document";
import type { RecentMessage } from "@/lib/messageFormats/recentMessages";

const format   = ( wording: string, currency: string | null = null, id = "first" ): MessageFormat => ( {
	id,
	wording,
	currency,
	merchant: null,
	direction: "debit",
	from: { packageName: null, sourceId: null },
} );
const document = ( ...formats: MessageFormat[] ): FormatDocument => ( {
	version: 1,
	builtInOff: [],
	fields: {},
	groups: [ { id: "g", name: "Test", formats } ],
} );
const message  = ( text: string, rule: string | null = null ): RecentMessage => ( {
	id: "test",
	sourceId: "source",
	appName: "Test app",
	packageName: "test.app",
	receivedAt: "",
	title: "",
	text,
	bigText: null,
	rule,
} );
const read     = ( wording: string, text: string, currency: string | null = null ) =>
	matchLine( compileWording( wording, {}, currency ), text );

test( "Longer glued currencies are invalid, not fallback USD", () => {
	for ( const [ symbol, code ] of [
		[ "S$", "SGD" ],
		[ "HK$", "HKD" ],
		[ "NT$", "TWD" ],
		[ "A$", "AUD" ],
		[ "US$", "USD" ],
	] ) {
		for ( const spelling of [ symbol, symbol.toLowerCase() ] ) {
			const glued = "Paid" + spelling + "{amount}";
			assert.ok( compileWording( glued, {} ).problem );
			assert.equal( activateFormats( document( format( glued ) ) ).formats.length, 0 );
			assert.equal( read( glued, "Paid" + spelling + "5" ), null );
			assert.equal( read( "Paid " + spelling + "{amount}", "Paid " + spelling + "5" )?.currency, code );
		}
	}
	assert.equal( read( "Paid " + "$" + "{amount}", "Paid $5" )?.currency, "USD" );
} );

test( "Fixed numeric suffixes cannot split grouped amounts; complete cashback remains", () => {
	assert.ok( compileWording( "Paid RM{amount} 234.56 at Shop", {} ).problem );
	assert.equal( read( "Paid RM{amount} 234.56 at Shop", "Paid RM1 234.56 at Shop" ), null );
	assert.equal( read( "Paid RM{amount} 100% cashback", "Paid RM5 100% cashback" )?.amount, "5.00" );
	assert.equal( read( "Paid {merchant} RM{amount}", "Paid . RM2" ), null );
	assert.equal( read( "Paid {text} RM{amount}", "Paid . RM2" )?.amount, "2.00" );
} );

test( "Comparison uses release baseline, not intermediate matcher", () => {
	const d            = document( format( "Paid {merchant} RM{amount}" ) );
	const [ lost ]     = compareRecentFormats( d, [ message( "Paid Shop RM1.005 balance RM900" ) ] ).rows;
	assert.equal( lost.before?.kind === "format" && lost.before.result.amount, "900.00" );
	assert.equal( lost.after, null );
	assert.equal( lost.changed, true );
	const [ fallback ] = compareRecentFormats( d, [
		message( "Paid Shop RM1.005 balance RM900", "mae.payment" ),
	] ).rows;
	assert.deepEqual( fallback.after, { kind: "built-in", id: "mae.payment" } );
	assert.equal( fallback.changed, true );
	const [ gained ]   = compareRecentFormats( document( format( "Paid {merchant},{amount}", "MYR" ) ), [
		message( "Paid Shop 7,12.50" ),
	] ).rows;
	assert.equal( gained.before?.kind === "format" && gained.before.result.amount, "12.50" );
	assert.equal( gained.after?.kind === "format" && gained.after.result.amount, "12.50" );
	assert.equal( gained.changed, false );
	const [ picker ]   = compareRecentFormats( document( format( "Paid {amount}", "MYR" ) ), [
		message( "Paid USD5" ),
	] ).rows;
	assert.equal( picker.before?.kind === "format" && picker.before.result.currency, "MYR" );
	assert.equal( picker.after, null );
	assert.equal( picker.changed, true );
	assert.equal( compareRecentFormats( document( format( "PaidS" + "$" + "{amount}" ) ), [] ).skipped.length, 1 );
} );

test( "Comparison ignores custom field insertion order", () => {
	const d       = document( format( "Paid RM{amount} at {shop} code {code}" ) );
	const [ row ] = compareRecentFormats( d, [ message( "Paid RM5 at Cafe code ABC" ) ] ).rows;
	assert.equal( row.before?.kind, "format" );
	assert.equal( row.after?.kind, "format" );
	assert.equal( row.changed, false );
} );
