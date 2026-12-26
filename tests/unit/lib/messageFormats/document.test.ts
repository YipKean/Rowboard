import assert from "node:assert/strict";
import { test } from "node:test";
import { activateFormats, applyFormats, NO_FORMATS } from "@/lib/messageFormats/apply";
import {
	addField,
	addGroup,
	removeField,
	removeFormat,
	removeGroup,
	renameGroup,
	saveFormat,
	switchSet,
	type Change,
} from "@/lib/messageFormats/changes";
import {
	allFormats,
	EMPTY_FORMATS,
	MAX_FORMAT_FIELDS,
	MAX_FORMATS,
	MAX_GROUPS,
	parseFormatDocument,
	type FormatDocument,
	type MessageFormat,
} from "@/lib/messageFormats/document";

function format( id: string, wording: string, changes: Partial<MessageFormat> = {} ): MessageFormat {
	return {
		id,
		wording,
		from: { sourceId: null, packageName: null },
		direction: null,
		currency: null,
		merchant: null,
		...changes,
	};
}

const group = { id: "g1", name: "Loyalty points" };

function make( current: FormatDocument, change: Change ) {
	const next = change( current );
	assert.ok( typeof next === "object", String( next ) );
	assert.deepEqual( parseFormatDocument( JSON.parse( JSON.stringify( next ) ) ), next );
	return next;
}

const points = saveFormat( {
	format: format( "f1", "You earned {points} points at {merchant}" ),
	group,
	types: { points: "number" },
	isNew: true,
} );
const paid   = saveFormat( {
	format: format( "f2", "You have paid RM{amount} to {merchant}", { direction: "credit" } ),
	group,
	types: {},
	isNew: true,
} );
const saved  = make( make( EMPTY_FORMATS, points ), paid );

const item = ( text: string, extra: Record<string, unknown> = {} ) => ( {
	receiptId: "r1",
	packageName: "com.test.bank",
	title: "",
	text,
	...extra,
} );

const paidByRule = {
	processed: {
		state: "completed",
		kind: "transaction",
		amount: "5.00",
		currency: "MYR",
		direction: "debit",
		merchant: "Shop",
	},
	_rowboard: { rule: "tng.paid" },
};

test( "saving adds the group, the format and its new fields, newest first", () => {
	assert.deepEqual( saved.fields, { points: { type: "number" } } );
	assert.deepEqual(
		saved.groups.map( ( { name, formats } ) => [ name, formats.map( ( { id } ) => id ) ] ),
		[ [ "Loyalty points", [ "f2", "f1" ] ] ]
	);
	const edited = make(
		saved,
		saveFormat( { format: format( "f1", "Earned {points} at {branch}" ), group, types: {}, isNew: false } )
	);
	assert.deepEqual(
		edited.groups[ 0 ].formats.map( ( { id } ) => id ),
		[ "f2", "f1" ]
	);
	assert.deepEqual( edited.fields, { points: { type: "number" }, branch: { type: "text" } } );
	const moved  = make(
		edited,
		saveFormat( {
			format: edited.groups[ 0 ].formats[ 1 ],
			group: { id: "g2", name: "Shops" },
			types: {},
			isNew: false,
		} )
	);
	assert.deepEqual(
		moved.groups.map( ( { formats } ) => formats.map( ( { id } ) => id ) ),
		[ [ "f2" ], [ "f1" ] ]
	);
} );

test( "changes refuse what the stored copy no longer allows", () => {
	const gone = make( saved, removeFormat( "f1" ) );
	assert.equal(
		saveFormat( { format: format( "f1", "x {points}" ), group, types: {}, isNew: false } )( gone ),
		"formatGone"
	);
	assert.equal( removeField( "points" )( saved ), "fieldInUse" );
	assert.deepEqual( make( gone, removeField( "points" ) ).fields, {} );
	assert.equal( addField( "points", "text" )( saved ), "fieldExists" );
	assert.equal( renameGroup( "nope", "x" )( saved ), "groupGone" );
	assert.equal( make( saved, renameGroup( "g1", " Cafés " ) ).groups[ 0 ].name, "Cafés" );
	assert.deepEqual( make( saved, removeGroup( "g1" ) ).groups, [] );
	assert.deepEqual( make( make( saved, switchSet( "ryt", false ) ), switchSet( "ryt", false ) ).builtInOff, [ "ryt" ] );
	assert.deepEqual( make( make( saved, switchSet( "ryt", false ) ), switchSet( "ryt", true ) ).builtInOff, [] );
} );

test( "the limits hold for groups, formats and fields", () => {
	let groups    = EMPTY_FORMATS;
	for ( let index = 0; index < MAX_GROUPS; index++ ) {
		groups = make( groups, addGroup( `g${ index }`, "Group" ) );
	}
	assert.equal( addGroup( "more", "Group" )( groups ), "groupLimit" );
	assert.equal(
		points( { ...groups, groups: groups.groups.map( ( item ) => ( { ...item, id: `x${ item.id }` } ) ) } ),
		"groupLimit"
	);
	const formats = Array.from( { length: MAX_FORMATS }, ( _, index ) => format( `m${ index }`, "Hello {text}" ) );
	assert.equal( points( { ...EMPTY_FORMATS, groups: [ { ...group, formats } ] } ), "formatLimit" );
	const fields  = Object.fromEntries(
		Array.from( { length: MAX_FORMAT_FIELDS }, ( _, index ) => [ `f${ index }`, { type: "text" as const } ] )
	);
	assert.equal( points( { ...EMPTY_FORMATS, fields } ), "fieldLimit" );
	assert.equal( addField( "more", "text" )( { ...EMPTY_FORMATS, fields } ), "fieldLimit" );
} );

test( "a document of another shape is refused whole; a wording is not judged", () => {
	const broken = { ...saved, groups: [ { ...group, formats: [ format( "f1", "{{" ) ] } ] };
	assert.deepEqual( parseFormatDocument( broken ), broken );
	for ( const raw of [
		null,
		[],
		{ ...saved, version: 2 },
		{ ...saved, extra: 1 },
		{ ...saved, builtInOff: [ "NOT a set" ] },
		{ ...saved, fields: { amount: { type: "number" } } },
		{ ...saved, fields: { points: { type: "date" } } },
		{ ...saved, fields: { "Not a key": { type: "text" } } },
		{ ...saved, groups: [ { ...group, formats: [ format( "f1", "" ) ] } ] },
		{ ...saved, groups: [ { ...group, formats: [ format( "f1", "a {b}" ), format( "f1", "a {c}" ) ] } ] },
		{ ...saved, groups: [ { ...group, formats: [ { ...format( "f1", "a {b}" ), direction: "none" } ] } ] },
		{ ...saved, groups: [ { ...group, formats: [ { ...format( "f1", "a {b}" ), currency: "XXX" } ] } ] },
		{ ...saved, groups: [ { ...group, name: " ", formats: [] } ] },
	] ) {
		assert.equal( parseFormatDocument( raw ), null, JSON.stringify( raw )?.slice( 0, 200 ) );
	}
} );

test( "a typed format wins over a built-in rule and fills the same fields", () => {
	const result = applyFormats( item( "You have paid RM5.00 to Shop", paidByRule ), activateFormats( saved ) );
	assert.deepEqual( result.processed, { ...paidByRule.processed, direction: "credit" } );
	assert.ok( !( "_rowboard" in result ) );
} );

test( "custom values are kept apart, as numbers where the field is one", () => {
	const result = applyFormats( item( "You earned 19 points at Kopi Corner" ), activateFormats( saved ) );
	assert.deepEqual( result.messageFields, { points: 19 } );
	assert.deepEqual( result.processed, {
		state: "completed",
		kind: "non_transaction",
		amount: null,
		currency: null,
		direction: null,
		merchant: "Kopi Corner",
	} );
} );

test( "a set that is off counts as not having read the message", () => {
	const off    = activateFormats( { ...EMPTY_FORMATS, builtInOff: [ "tng" ] } );
	const result = applyFormats( item( "You have paid RM5.00 to Shop", paidByRule ), off );
	assert.deepEqual( result.processed, {
		state: "completed",
		kind: "needs_review",
		amount: null,
		currency: null,
		direction: null,
		merchant: null,
	} );
	const other  = activateFormats( { ...EMPTY_FORMATS, builtInOff: [ "mae" ] } );
	assert.deepEqual( applyFormats( item( "x", paidByRule ), other ).processed, paidByRule.processed );
} );

test( "one bad format is skipped and the ones beside it still work", () => {
	const mixed = {
		...saved,
		groups: [ { ...group, formats: [ format( "bad", "{amount}{merchant}" ), ...allFormats( saved ) ] } ],
	};
	const read  = applyFormats( item( "You earned 19 points at Kopi Corner" ), activateFormats( mixed ) );
	assert.deepEqual( read.messageFields, { points: 19 } );
} );

test( "an app pick keeps a format to that app's messages", () => {
	const only = activateFormats( {
		...EMPTY_FORMATS,
		groups: [
			{
				...group,
				formats: [
					format( "f1", "Parcel {no} left", {
						from: { sourceId: null, packageName: "com.test.post" },
					} ),
				],
			},
		],
	} );
	assert.equal( applyFormats( item( "Parcel 12 left" ), only ).messageFields, undefined );
	assert.deepEqual(
		applyFormats( { ...item( "Parcel 12 left" ), packageName: "com.test.post" }, only ).messageFields,
		{ no: "12" }
	);
} );

test( "the text the list cut off is read, expanded text first, and never shown as a field", () => {
	const long   = `You earned 7 points at ${ "Kopi ".repeat( 60 ) }Corner`;
	const raw    = item( long.slice( 0, 240 ), {
		_rowboard: { text: long, bigText: "Hello\nYou earned 8 points at Big Kopi" },
	} );
	const result = applyFormats( raw, activateFormats( saved ) );
	assert.deepEqual( result.messageFields, { points: 8 } );
	assert.equal( result.text, long.slice( 0, 240 ) );
	assert.ok( !( "_rowboard" in applyFormats( raw, NO_FORMATS ) ) );
	const noBig  = applyFormats( { ...raw, _rowboard: { text: long } }, activateFormats( saved ) );
	assert.deepEqual( noBig.messageFields, { points: 7 } );
} );

test( "another receiver's own values stay when no format fits, and custom fields from code are passed on", () => {
	const processed = { state: "completed", kind: "transaction", amount: "1.00", balanceAfter: 5 };
	assert.deepEqual( applyFormats( item( "Hello", { processed } ), activateFormats( saved ) ).processed, processed );
	const coded     = item( "x", { _rowboard: { rule: "shop.points", fields: { points: 3 } } } );
	assert.deepEqual( applyFormats( coded, NO_FORMATS ).messageFields, { points: 3 } );
} );
