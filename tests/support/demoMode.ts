type Cleanup = { after( fn: () => void ): void };

/** Runs a test with the DEMO setting as given, and puts the old one back. */
export function withDemo( context: Cleanup, value: string | undefined ) {
	const original = process.env.DEMO;
	_set( value );
	context.after( () => _set( original ) );
}

function _set( value: string | undefined ) {
	if ( value === undefined ) {
		delete process.env.DEMO;
	} else {
		process.env.DEMO = value;
	}
}
