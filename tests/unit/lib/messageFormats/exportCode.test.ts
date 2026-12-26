import assert from "node:assert/strict";
import { test } from "node:test";
import ts from "typescript";
import { activateFormats, readMessage } from "@/lib/messageFormats/apply";
import { EMPTY_FORMATS, type FormatDocument, type MessageFormat } from "@/lib/messageFormats/document";
import { codePack, codeRule, codeText } from "@/lib/messageFormats/exportCode";
import { createReader } from "@/server/notifications/classify";
import type { Rule } from "@/server/notifications/rules/contract";

const fields: FormatDocument["fields"] = {
	points: { type: "number" },
	parcel_no: { type: "text" },
	"2nd": { type: "text" },
	订单: { type: "text" },
};

function format( wording: string, changes: Partial<MessageFormat> = {} ): MessageFormat {
	return {
		id: "f1",
		wording,
		from: { sourceId: null, packageName: null },
		direction: null,
		currency: null,
		merchant: null,
		...changes,
	};
}

// What a person pastes, read back as a value the way the compiler would.
async function pasted( text: string ): Promise<Rule> {
	const code   = ts.transpile( `export default ${ text.replace( /,$/, "" ) };`, { module: ts.ModuleKind.ESNext } );
	const loaded = await import( `data:text/javascript,${ encodeURIComponent( code ) }` );
	return loaded.default;
}

test( "an exported rule reads its example as the typed format does", async () => {
	for ( const item of [
		format( "You've received RM{amount} from zus", { direction: "credit", merchant: "ZUS Coffee" } ),
		format( "You’ve paid RM {amount} to {merchant}.", { direction: "debit" } ),
		format( "Paid {amount} at {merchant} (ref {text})", { direction: "debit", currency: "SGD" } ),
		format( "Paid US${amount} [{merchant}]", { direction: "debit" } ),
		format( "You earned {points} points at {merchant}" ),
		format( "Order {订单} and parcel {parcel no} left with {2nd}", { merchant: "Post" } ),
		format( "Cost `{points}` or ${text} \\ done?" ),
	] ) {
		const rule                                      = await pasted( codeText( codeRule( item, fields ) ) );
		assert.deepEqual( rule, codeRule( item, fields ), item.wording );
		const [ example ]                               = rule.examples;
		const message                                   = { title: "", text: example.message, bigText: null };
		const pack                                      = { name: "Mine", ...codePack( item ), rules: [ rule ] };
		const coded                                     = createReader( { mine: pack } )( message );
		assert.equal( coded.rule, `mine.${ rule.id }`, item.wording );
		const typed                                     = readMessage(
			activateFormats( { ...EMPTY_FORMATS, fields, groups: [ { id: "g", name: "G", formats: [ item ] } ] } ),
			message,
			null
		);
		assert.ok( typed, item.wording );
		const { values, ...money }                      = typed.result;
		assert.deepEqual( coded.fields, values, item.wording );
		const { amount, currency, direction, merchant } = coded.processed;
		assert.deepEqual( { amount, currency, direction, merchant }, money, item.wording );
		assert.deepEqual( example.fields ?? {}, values );
		assert.equal( example.amount ?? null, amount );
	}
} );

test( "the exported text is a rule to paste, with a made-up example", () => {
	const text = codeText(
		codeRule( format( "You've received RM{amount} from zus", { direction: "credit" } ), {} )
	);
	assert.equal(
		text,
		`{
	id: "you_ve_received_from",
	pattern: String.raw\`^You{'}ve received {amount} from zus\\.?$\`,
	direction: "credit",
	examples: [
		{
			message: "You've received RM1.00 from zus",
			amount: "1.00",
		},
	],
},`
	);
} );
