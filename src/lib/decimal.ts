export type Decimal     = { int: bigint; scale: number };
export type DecimalText = `${ number }`;

/** Converts the shortest decimal representation of a finite number to exact digits and a scale. */
export function decimalOf( value: number ): Decimal {
	const [ mantissa, exponent ]   = value.toExponential().split( "e" );
	const [ whole, fraction = "" ] = mantissa.split( "." );
	const shift                    = Number( exponent ) - fraction.length;
	const int                      = BigInt( whole + fraction );
	return shift >= 0 ? { int: int * 10n ** BigInt( shift ), scale: 0 } : { int, scale: -shift };
}

/** Writes a signed integer and its decimal scale as text, without converting through Number. */
export function formatDecimal( int: bigint, scale: number ): DecimalText {
	const digits   = ( int < 0n ? -int : int ).toString().padStart( scale + 1, "0" );
	const whole    = digits.slice( 0, digits.length - scale );
	const fraction = scale > 0 ? `.${ digits.slice( digits.length - scale ) }` : "";
	return `${ int < 0n ? "-" : "" }${ whole }${ fraction }` as DecimalText;
}
