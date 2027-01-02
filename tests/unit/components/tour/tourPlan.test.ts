import assert from "node:assert/strict";
import { test } from "node:test";
import { tourSteps, tourStop, type TourPage } from "@/components/tour/tourPlan";

const formats: TourPage = {
	screen: "formats",
	dialog: null,
	wording: null,
	saved: false,
	alreadyRead: false,
	payment: null,
	bars: [],
	bar: null,
};
const payment           = { category: "Food", chosen: false, reachable: true };
const view: TourPage    = { ...formats, screen: "view", payment };
const middle            = { last: false, seen: false };
const end               = { last: true, seen: false };

test( "the tour offers only the steps that the page can show", () => {
	assert.deepEqual( tourSteps( false, true ), [ "format" ] );
	assert.deepEqual( tourSteps( true, false ), [ "format", "lookup" ] );
	assert.deepEqual( tourSteps( true, true ), [ "format", "lookup", "chart" ] );
} );

test( "the format step asks for each part of the message, then the save, then the view", () => {
	const stop = ( page: Partial<TourPage> ) => tourStop( "format", { ...formats, ...page }, middle )?.id;
	assert.equal( stop( {} ), undefined );
	assert.equal( stop( { wording: "You paid RM14.90 at Kopi Corner." } ), "amount" );
	assert.equal( stop( { wording: "You paid RM{amount} at Kopi Corner." } ), "merchant" );
	assert.equal( stop( { wording: "You paid RM{amount} at {merchant}." } ), "fits" );
	assert.equal( stop( { saved: true } ), "saved" );
	assert.equal( stop( { wording: "Something else" } ), undefined );
} );

test( "a format that already reads the message is not asked for again", () => {
	const page = { ...formats, alreadyRead: true };
	assert.equal( tourStop( "format", page, middle )?.go, "next" );
	assert.equal( tourStop( "format", page, end )?.go, "done" );
} );

test( "the lookup step follows the payment, and a closed dialog leads back to it", () => {
	const stop = ( page: Partial<TourPage> ) => tourStop( "lookup", { ...view, ...page }, middle );
	assert.equal( stop( { payment: { ...payment, reachable: false } } )?.id, "fields" );
	assert.equal( stop( {} )?.id, "category" );
	assert.equal( stop( { dialog: "category" } )?.id, "create" );
	assert.equal( stop( { dialog: "rule" } )?.id, "rule" );
	assert.equal( stop( { payment: { ...payment, category: "Tea", chosen: true } } )?.values?.category, "Tea" );
	assert.equal( stop( { payment: null } ), null );
} );

test( "the chart step points at the visitor's own bar, and at any bar when it has none", () => {
	const chart = { ...view, dialog: "chart" as const };
	assert.equal( tourStop( "chart", view, end )?.id, "expand" );
	assert.equal( tourStop( "chart", { ...chart, bars: [ "Food" ] }, end )?.id, "bar" );
	assert.equal( tourStop( "chart", { ...chart, bars: [ "Other" ] }, end )?.id, "anyBar" );
	assert.equal( tourStop( "chart", { ...chart, bars: [ "Food" ], bar: "Food" }, end )?.go, "done" );
	assert.equal( tourStop( "chart", view, { last: true, seen: true } )?.id, "end" );
} );
