import { candidateFromRows, compileImportSnapshot } from "../../src/features/imports/model";

/** A two-record imported snapshot; `stock` changes the first record so replacements differ. */
export function stockSnapshot( id = "import-1", stock = 3 ) {
	const candidate = candidateFromRows( "json", "Stock", [
		{ code: "001", item: "Batteries", stock },
		{ code: "002", item: "Tape", stock: 7 },
	] );
	return compileImportSnapshot( candidate, {
		id,
		label: "Stock",
		types: {},
		visibleFieldIds: candidate.fields.map( ( field ) => field.id ),
	} );
}
