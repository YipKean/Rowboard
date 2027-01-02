// The specs written around the Save view button run with autosave switched off, as a browser whose user
// chose so. view-autosave.spec.ts clears this and runs with the default, which is on.
export const manualSaveState = {
	cookies: [],
	origins: [ 3101, 3102, 3104, 3105, 3106 ].map( ( port ) => ( {
		origin: `http://127.0.0.1:${ port }`,
		localStorage: [ { name: "general-data-dashboard.view-autosave.v1", value: "off" } ],
	} ) ),
};
