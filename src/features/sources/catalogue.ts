import {
	isDatasetDefinition,
	type DatasetAdapter,
	type SourceConnection,
	type SourceCredential,
	type SourceProvider,
} from "@/lib/datasets/contracts";

export function createSourceCatalogue(
	providers: Readonly<Record<string, SourceProvider>>,
	connections: readonly SourceConnection[]
): DatasetAdapter[] {
	const sourceIds  = new Set<string>();
	const datasetIds = new Set<string>();

	return connections.flatMap( ( { id: sourceId, label, providerId, datasets } ) => {
		if ( !sourceId.trim() || sourceIds.has( sourceId ) ) {
			throw new Error( `Invalid or duplicate source ID: ${ sourceId }` );
		}
		sourceIds.add( sourceId );
		if ( !Object.hasOwn( providers, providerId ) ) {
			throw new Error( `Unknown provider: ${ providerId }` );
		}
		const { authentication, datasets: implementations } = providers[ providerId ];

		return datasets.map( ( { key, datasetId, label: datasetLabel } ) => {
			if ( datasetIds.has( datasetId ) ) {
				throw new Error( `Duplicate dataset ID: ${ datasetId }` );
			}
			if ( !Object.hasOwn( implementations, key ) ) {
				throw new Error( `Unknown dataset key ${ key } for provider ${ providerId }` );
			}
			const { definition, createSession, discoversFields } = implementations[ key ];
			const dataset                                        = { ...definition, id: datasetId, label: datasetLabel ?? definition.label };
			if ( !isDatasetDefinition( dataset ) ) {
				throw new Error( `Invalid dataset definition: ${ datasetId }` );
			}
			datasetIds.add( datasetId );
			return {
				sourceId,
				sourceLabel: label,
				dataset,
				authentication,
				...( discoversFields ? { discoversFields } : {} ),
				createSession: ( credential: SourceCredential ) =>
					createSession( {
						sourceId,
						credential: authentication === "read-token" ? credential : "",
					} ),
			};
		} );
	} );
}
