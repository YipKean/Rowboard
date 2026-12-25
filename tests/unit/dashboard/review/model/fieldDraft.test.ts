import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReviewField } from "@/features/dashboard/review/model/reviewState";
import {
	emptyFieldDraft,
	fieldDraftFrom,
	fieldFromDraft,
	optionsFromDraft,
} from "@/features/dashboard/review/model/fieldDraft";

test( "field drafts convert saved choices and parsed numbers back without losing their settings", () => {
	const field: ReviewField = {
		id: "field-number",
		datasetId: "notes",
		label: "Amount",
		type: "number",
		numberPrefix: "$",
		parseFrom: "description",
		negativeWhen: [ { fieldId: "kind", operator: "=", value: 10 } ],
	};
	const draft              = fieldDraftFrom( field );

	assert.equal( draft.parseNumber, true );
	assert.equal( draft.negativeRule, true );
	assert.deepEqual( fieldFromDraft( draft, field.datasetId, [], field.negativeWhen ), field );
} );

test( "choice drafts parse options and retain lookup selection", () => {
	const savedOptions: ReviewField = {
		id: "field-options",
		datasetId: "notes",
		label: "Kinds",
		type: "multiple",
		options: [ "Food", "Fuel" ],
	};
	const savedDraft                = fieldDraftFrom( savedOptions );
	assert.deepEqual( optionsFromDraft( savedDraft ), savedOptions.options );
	assert.deepEqual(
		fieldFromDraft( savedDraft, savedOptions.datasetId, optionsFromDraft( savedDraft ), null ),
		savedOptions
	);

	const draft = {
		...emptyFieldDraft( "field-choice", "list-1" ),
		label: "Category",
		type: "lookup" as const,
		choiceSource: "lookup" as const,
		optionsText: "Food\nFuel",
	};

	assert.deepEqual( optionsFromDraft( draft ), [ "Food", "Fuel" ] );
	assert.deepEqual( fieldFromDraft( draft, "notes", optionsFromDraft( draft ), null ), {
		id: "field-choice",
		datasetId: "notes",
		label: "Category",
		type: "lookup",
		lookupId: "list-1",
		settings: { lookupId: "list-1", enabled: false, sourceFieldIds: [], rules: [] },
	} );
} );
