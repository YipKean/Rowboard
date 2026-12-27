import assert from "node:assert/strict";
import { test } from "node:test";
import {
	draftFormat,
	draftTypeConflicts,
	draftOf,
	draftTypes,
	newDraft,
	startingLine,
	suggestions,
	tryDraft,
} from "@/features/messageFormats/formatDraft";
import { activateFormats, applyFormats } from "@/lib/messageFormats/apply";
import type { RecentMessage } from "@/lib/messageFormats/recentMessages";

const points = newDraft( "f1", "g1", {
	wording: "You earned {points} points at {shop}",
	test: "You earned 19 points at Kopi Corner",
} );

test( "the test message suggests the kind of a new field, and a choice or an old column wins", () => {
	assert.deepEqual( draftTypes( points, {}, {} ), { points: "number", shop: "text" } );
	assert.deepEqual( draftTypes( { ...points, types: { points: "text" } }, {}, {} ).points, "text" );
	assert.deepEqual(
		draftTypes( { ...points, types: { points: "number" } }, {}, { points: "text" } ).points,
		"text"
	);
	assert.deepEqual( draftTypes( points, { points: { type: "number" }, shop: { type: "text" } }, {} ), {} );
} );

test( "trying a draft gives what the table would get, or where the two part", () => {
	const fields = { points: { type: "number" }, shop: { type: "text" } } as const;
	const fits   = tryDraft( points, fields );
	assert.ok( fits?.fits );
	assert.deepEqual( { ...fits.result.values }, { points: 19, shop: "Kopi Corner" } );
	const misfit = tryDraft( { ...points, test: "You spent 19 points" }, fields );
	assert.ok( misfit && !misfit.fits );
	assert.equal( misfit.mismatch?.reason, "words" );
	assert.equal( tryDraft( { ...points, test: " " }, fields ), null );
	assert.equal( tryDraft( { ...points, wording: "{points}" }, fields ), null );
} );

test( "saving keeps only what the wording can use, and editing starts from the same values", () => {
	const paid = draftFormat(
		newDraft( "f1", "g1", {
			wording: " Paid RM{amount} to {merchant} ",
			currency: "USD",
			merchant: "Ignored",
			direction: "credit",
			packageName: "com.demo.pay",
		} )
	);
	assert.deepEqual( paid, {
		id: "f1",
		wording: "Paid RM{amount} to {merchant}",
		from: { sourceId: null, packageName: "com.demo.pay" },
		direction: "credit",
		currency: null,
		merchant: null,
	} );
	assert.deepEqual( draftFormat( draftOf( paid, "g1", "" ) ), paid );
	assert.equal( draftFormat( points ).direction, null );
	assert.equal( draftFormat( { ...points, merchant: " Kopi Corner " } ).merchant, "Kopi Corner" );
} );

test( "a format can start from the newest different messages that nothing reads", () => {
	const message = ( id: string, text: string, bigText: string | null = null ): RecentMessage => ( {
		id,
		sourceId: "first",
		packageName: "com.demo.pay",
		appName: "Demo Pay",
		receivedAt: "2026-12-01T00:00:00.000Z",
		rule: null,
		title: "Title",
		text,
		bigText,
	} );
	const found   = suggestions(
		[
			message( "1", "Read" ),
			message( "2", "Same" ),
			message( "3", "Same" ),
			message( "4", "Cut…", "Whole {text}\nMore" ),
		],
		( { id } ) => id === "1"
	);
	assert.deepEqual(
		found.map( ( { line } ) => line ),
		[ "Same", "Whole text" ]
	);
	assert.equal( startingLine( message( "5", "" ) ), "Title" );
} );

test( "a custom constructor field gets an own valid type and can be round tripped", () => {
	const draft = newDraft( "f1", "g1", { wording: "Order {constructor}", test: "Order blue" } );
	assert.deepEqual( draftTypes( draft, {}, {} ), { constructor: "text" } );
} );

test( "preview enforces the chosen currency for bare digits", () => {
	const draft    = newDraft( "f1", "g1", {
		wording: "Paid {amount} at {merchant}",
		currency: "MYR",
		test: "Paid USD12.00 at Shop",
	} );
	assert.equal( tryDraft( draft, {} )?.fits, false );
	const explicit = tryDraft( { ...draft, wording: "Paid USD{amount} at {merchant}" }, {} );
	assert.ok( explicit?.fits );
	assert.equal( explicit.result.currency, "USD" );
	const bare     = tryDraft( { ...draft, test: "Paid 12.00 at Shop" }, {} );
	assert.ok( bare?.fits );
	assert.equal( bare.result.currency, "MYR" );
} );

test( "explicit field selection is preserved as a conflict after the document refreshes", () => {
	const draft = newDraft( "f1", "g1", { wording: "Earned {points}", types: { points: "number" } } );
	assert.deepEqual( draftTypeConflicts( draft, { points: { type: "text" } }, {} ), [
		{ key: "points", chosen: "number", stored: "text" },
	] );
	assert.deepEqual(
		draftTypeConflicts( { ...draft, types: { points: "text" } }, { points: { type: "text" } }, {} ),
		[]
	);
	assert.deepEqual( draftTypeConflicts( { ...draft, types: {} }, { points: { type: "text" } }, {} ), [] );
} );

test( "malformed spaced currency cannot produce a smaller default-currency preview", () => {
	const draft = newDraft( "f1", "g1", {
		wording: "Paid {merchant} USD{amount}",
		test: "Paid Shop USD 1 234.56",
		currency: "MYR",
	} );
	assert.equal( tryDraft( draft, {} )?.fits, false );
} );

test( "live rows and the preview refuse the same unclear numbers", () => {
	for ( const [ wording, test ] of [
		[ "Paid {text} {merchant} USD{amount}", "Paid via Shop USD 1 234.56" ],
		[ "Paid {merchant} USD{amount}", "Paid Shop USD -1 234.56" ],
		[ "Paid {merchant} USD{amount}", "Paid Shop USD + 12.50" ],
		[ "Earned {merchant},{points}", "Earned Shop,1,23.00" ],
		[ "Earned {merchant} {points}", "Earned Shop 1 234.56" ],
	] ) {
		const fields = { points: { type: "number" as const } };
		const draft  = newDraft( "f1", "g1", { wording, test } );
		const active = activateFormats( {
			version: 1,
			fields,
			builtInOff: [],
			groups: [ { id: "g1", name: "A", formats: [ draftFormat( draft ) ] } ],
		} );
		assert.equal( tryDraft( draft, fields )?.fits, false, test );
		assert.deepEqual( applyFormats( { text: test }, active ), { text: test } );
	}
} );
