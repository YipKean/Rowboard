import localFont from "next/font/local";

// Kept in the repository, so the page asks no other server for it. Latin letters only: anything else uses
// the next font. Its licence is beside it in OFL.txt.
export const instrumentSans = localFont( {
	src: "./InstrumentSans-latin.woff2",
	weight: "400 700",
	display: "swap",
	fallback: [ "Arial", "Helvetica", "sans-serif" ],
} );
