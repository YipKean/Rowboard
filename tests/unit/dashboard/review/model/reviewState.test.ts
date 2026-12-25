import assert from "node:assert/strict";
import { test } from "node:test";
import {
	emptyState,
	lookupOptions,
	recordIdsWithReviewData,
	restoreState,
	parsedNumbersFor,
	serializeState,
	sourceValue,
	tupleKey,
	validateField,
	type ReviewState,
} from "@/features/dashboard/review/model/reviewState";
import { deleteReviewField, prepareReviewField } from "@/features/dashboard/review/model/reviewMutations";
import type { DatasetDefinition } from "@/lib/datasets/contracts";

const dataset: DatasetDefinition = {
	id: "demo-field-notes",
	label: "Field notes",
	recordId: "id",
	fields: [ { id: "id", label: "ID", type: "text" } ],
	capabilities: { filters: {}, sorting: [], details: false, pagination: false, refresh: false },
};

test( "version-one review data restores lookup option IDs and record annotations", () => {
	const lookup             = { id: "lookup-projects", name: "Projects", values: [ "Roads" ] };
	const [ option ]         = lookupOptions( lookup );
	const field              = {
		id: "review-project",
		datasetId: dataset.id,
		type: "lookup" as const,
		label: "Project",
		lookupId: lookup.id,
	};
	const key                = tupleKey( dataset.id, "field-note-001", field.id );
	const state: ReviewState = {
		...emptyState(),
		revision: 4,
		lookups: [ lookup ],
		fields: [ field ],
		annotations: { [ key ]: { status: "confirmed", value: option.id } },
	};
	const raw                = serializeState( state );
	assert.equal( serializeState( restoreState( raw, [ dataset ] ) ), raw );
	assert.throws( () => restoreState( raw.replace( `"label":"Project"`, `"label":""` ), [ dataset ] ) );
} );

test( "review data for a dataset this device lacks is hidden and written back untouched", () => {
	const lookup             = { id: "lookup-projects", name: "Projects", values: [ "Roads" ] };
	const field              = {
		id: "review-project",
		datasetId: "upload",
		type: "lookup" as const,
		label: "Project",
		lookupId: lookup.id,
	};
	const status             = tupleKey( "upload", "r1", "review-status" );
	const state: ReviewState = {
		...emptyState(),
		lookups: [ lookup ],
		fields: [ field ],
		annotations: {
			[ tupleKey( "upload", "r1", field.id ) ]: { status: "manual", value: lookupOptions( lookup )[ 0 ].id },
		},
		dismissals: { [ tupleKey( "upload", "r2", field.id ) ]: "match-0123456789abcdef" },
		recordStatuses: { [ status ]: "reviewed" },
	};
	const raw                = serializeState( state );
	const restored           = restoreState( raw, [ dataset ] );
	assert.deepEqual( [ restored.fields, restored.annotations, restored.recordStatuses ], [ [], {}, {} ] );
	assert.deepEqual( restored.lookups, [ lookup ] );

	const note   = { id: "review-note", datasetId: dataset.id, type: "text" as const, label: "Note" };
	const edited = JSON.parse( serializeState( { ...restored, fields: [ note ] } ) );
	assert.deepEqual( edited.fields, [ note, field ] );
	assert.deepEqual( edited.recordStatuses, { [ status ]: "reviewed" } );
	assert.equal( serializeState( restoreState( raw, [ dataset, { ...dataset, id: "upload" } ] ) ), raw );
} );

test( "replacement impact counts review keys safely across annotations, dismissals, and statuses", () => {
	const state: ReviewState = {
		...emptyState(),
		annotations: {
			[ tupleKey( dataset.id, "record-001", "review-note" ) ]: { status: "confirmed", value: "Kept" },
			invalid: { status: "manual", value: "ignored" },
			[ JSON.stringify( [ dataset.id, 7, "review-note" ] ) ]: { status: "manual", value: "ignored" },
		},
		dismissals: {
			[ tupleKey( dataset.id, "record-002", "review-category" ) ]: "match-old",
			[ tupleKey( "other-dataset", "record-003", "review-note" ) ]: "match-other",
		},
		recordStatuses: { [ tupleKey( dataset.id, "record-003", "review-status" ) ]: "needs-review" },
	};
	assert.deepEqual( [ ...recordIdsWithReviewData( state, dataset.id ) ].sort(), [
		"record-001",
		"record-002",
		"record-003",
	] );
} );

test( "a number field may parse a text field, and deleting that source turns the parser off", () => {
	const withText           = {
		...dataset,
		fields: [ ...dataset.fields, { id: "amount", label: "Amount", type: "text" as const } ],
	};
	const note               = { id: "review-note", datasetId: dataset.id, type: "text" as const, label: "Note" };
	const parsed             = {
		id: "review-amount",
		datasetId: dataset.id,
		type: "number" as const,
		label: "Amount value",
		parseFrom: "amount",
	};
	assert.equal( validateField( parsed, [ withText ], [], [ parsed ] ), true );
	assert.equal( validateField( { ...parsed, parseFrom: "review-note" }, [ withText ], [], [ note ] ), true );
	assert.equal( validateField( { ...parsed, parseFrom: "missing" }, [ withText ], [], [] ), false );
	assert.equal( validateField( { ...parsed, type: "text" as const }, [ withText ], [], [] ), false );
	const fromNote           = { ...parsed, parseFrom: note.id };
	const state: ReviewState = { ...emptyState(), fields: [ note, fromNote ] };
	const raw                = serializeState( state );
	assert.equal( serializeState( restoreState( raw, [ withText ] ) ), raw );
	const [ remaining ]      = deleteReviewField( state, note ).fields;
	assert.deepEqual( remaining, {
		id: "review-amount",
		datasetId: dataset.id,
		type: "number",
		label: "Amount value",
	} );
} );

test( "a parser reads the saved review text before the record value", () => {
	const state: ReviewState = {
		...emptyState(),
		annotations: { [ tupleKey( dataset.id, "r1", "review-note" ) ]: { status: "manual", value: "RM 7" } },
	};
	assert.equal( sourceValue( state, dataset.id, "r1", { "review-note": "RM 3" }, "review-note" ), "RM 7" );
	assert.equal( sourceValue( state, dataset.id, "r2", { "review-note": "RM 3" }, "review-note" ), "RM 3" );
	assert.equal( sourceValue( state, dataset.id, "r2", { payload: { total: 4 } }, "payload" ), '{"total":4}' );
	assert.equal( sourceValue( state, dataset.id, "r2", {}, "missing" ), "" );
	const field              = {
		id: "review-amount",
		datasetId: dataset.id,
		type: "number" as const,
		label: "Amount value",
	};
	assert.equal( parsedNumbersFor( state, field, "r1", {} ), undefined );
	assert.deepEqual(
		parsedNumbersFor( state, { ...field, parseFrom: "review-note" }, "r1", {} )?.map( ( item ) => item.value ),
		[ 7 ]
	);
} );

test( "a Negative when rule needs a parser and may only name fields it can test", () => {
	const source = {
		...dataset,
		fields: [
			...dataset.fields,
			{ id: "text", label: "Message", type: "text" as const },
			{ id: "total", label: "Total", type: "number" as const },
			{ id: "when", label: "When", type: "date" as const },
		],
	};
	const flow   = {
		id: "review-flow",
		datasetId: dataset.id,
		type: "lookup" as const,
		label: "Flow",
		options: [ "In", "Out" ],
	};
	const other  = { id: "review-other", datasetId: dataset.id, type: "number" as const, label: "Other" };
	const signed = {
		id: "review-signed",
		datasetId: dataset.id,
		type: "number" as const,
		label: "Signed",
		parseFrom: "total",
		negativeWhen: [ { fieldId: "review-flow", operator: "in" as const, values: [ "Out" ] } ],
	};
	const fields = [ flow, other, signed ];
	const valid  = ( field: object, datasets: DatasetDefinition[] | undefined = [ source ] ) =>
		validateField( field, datasets, [], fields );
	assert.equal( valid( signed ), true );
	assert.equal( valid( signed, undefined ), true );
	// A choice no longer offered keeps the data valid; the rule just stops matching.
	assert.equal(
		valid( { ...signed, negativeWhen: [ { fieldId: flow.id, operator: "in", values: [ "Gone" ] } ] } ),
		true
	);
	assert.equal( valid( { ...signed, parseFrom: "when" } ), false );
	assert.equal( valid( { ...signed, parseFrom: undefined } ), false );
	for ( const negativeWhen of [
		null,
		[],
		[ { fieldId: other.id, operator: ">", value: 0 } ],
		[ { fieldId: signed.id, operator: ">", value: 0 } ],
		[ { fieldId: "when", operator: "after", value: "2026-01-01" } ],
		[ { fieldId: "text", operator: ">", value: 1 } ],
		[ { fieldId: "missing", operator: "contains", value: "debit" } ],
		[ { fieldId: "text", operator: "contains", value: " debit " } ],
		[ { fieldId: "text", operator: "contains", value: "debit", extra: true } ],
	] ) {
		assert.equal( valid( { ...signed, negativeWhen } ), false, JSON.stringify( negativeWhen ) );
	}
	// Without the dataset (on the server) a rule still cannot name another number field.
	assert.equal(
		valid( { ...signed, negativeWhen: [ { fieldId: other.id, operator: ">", value: 0 } ] }, undefined ),
		false
	);

	const state: ReviewState            = { ...emptyState(), fields };
	const raw                           = serializeState( state );
	assert.equal( serializeState( restoreState( raw, [ source ] ) ), raw );
	// Losing a condition removes the whole rule, so no record turns negative unasked.
	const remaining                     = deleteReviewField( state, flow ).fields.find( ( field ) => field.id === signed.id );
	const { negativeWhen, ...unsigned } = signed;
	assert.ok( negativeWhen );
	assert.deepEqual( remaining, unsigned );
	// Losing the parser source removes the rule with it.
	const note                          = { id: "review-note", datasetId: dataset.id, type: "text" as const, label: "Note" };
	const fromNote                      = {
		...signed,
		parseFrom: note.id,
		negativeWhen: [ { fieldId: "text", operator: "contains" as const, value: "debit" } ],
	};
	const [ cleared ]                   = deleteReviewField( { ...emptyState(), fields: [ note, fromNote ] }, note ).fields;
	assert.deepEqual( cleared, { id: signed.id, datasetId: dataset.id, type: "number", label: "Signed" } );
} );

test( "field edits preserve saved values, reject duplicate labels, and avoid no-op writes", () => {
	const field              = { id: "review-note", datasetId: dataset.id, label: "Note", type: "text" as const };
	const key                = tupleKey( dataset.id, "first", field.id );
	const state: ReviewState = {
		...emptyState(),
		fields: [ field ],
		annotations: { [ key ]: { status: "confirmed", value: "hello" } },
	};
	assert.equal( prepareReviewField( state, { ...field, label: "  Note  " }, [ dataset ] ).fields, state.fields );
	assert.equal(
		prepareReviewField( state, { ...field, type: "boolean" }, [ dataset ] ).error,
		"fieldInvalidatesValues"
	);
	assert.equal(
		prepareReviewField( state, { ...field, id: "review-next", label: "note" }, [ dataset ] ).error,
		"fieldDuplicate"
	);
	assert.deepEqual( prepareReviewField( state, { ...field, label: " Renamed " }, [ dataset ] ).fields, [
		{ ...field, label: "Renamed" },
	] );
} );
