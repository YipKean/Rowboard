import { test, expect, type Locator, type Page } from "@playwright/test";
import { dialogsClosed } from "../support/dialogs";
import { addFromMenu } from "../support/addMenu";

const FIXTURE = "http://127.0.0.1:3100/__test/";

async function connectLive( page: Page ) {
	await page.getByRole( "button", { name: "Connect live source", exact: true } ).first().click();
	await page.getByLabel( "Live source token", { exact: true } ).fill( "browser-test" );
	await page.getByRole( "button", { name: "Connect live tables", exact: true } ).click();
}

async function choose( page: Page, dialog: Locator, label: string, option: string ) {
	await dialog.getByRole( "button", { name: new RegExp( `^${ label }:` ) } ).click();
	await page
		.getByRole( "menu", { name: label, exact: true } )
		.getByRole( "menuitemradio", { name: option, exact: true } )
		.click();
}

function processed( amount: string, direction: "debit" | "credit" ) {
	return {
		state: "completed",
		kind: "transaction",
		amount,
		currency: "MYR",
		direction,
		merchant: "Example shop",
	};
}

test( "Make negative when signs a number field by a source field and updates a chart already showing", async ( {
	page,
} ) => {
	test.setTimeout( 120_000 );
	await page.request.post( FIXTURE + "reset" );
	try {
		for ( const [ title, item ] of [
			[ "Paid shop", processed( "12.50", "debit" ) ],
			[ "Paid fuel", processed( "45.00", "debit" ) ],
			[ "Salary in", processed( "2000.00", "credit" ) ],
		] as const ) {
			const response = await page.request.post( FIXTURE + "add", {
				data: {
					title,
					text: "Synthetic",
					appName: "Sign bank",
					packageName: "com.test.sign",
					processed: item,
				},
			} );
			expect( response.ok() ).toBe( true );
		}
		await page.setViewportSize( { width: 1280, height: 900 } );
		await page.goto( "/" );
		await connectLive( page );
		const live = page.locator( '[data-dataset-id="notifications"]' );
		const row  = ( title: string ) => live.getByRole( "table" ).getByRole( "row" ).filter( { hasText: title } );
		const net  = ( title: string ) => row( title ).getByRole( "spinbutton", { name: /^Net for / } );
		await expect( row( "Paid shop" ) ).toBeVisible();

		// A Number field reads the source's numeric amount as it is.
		await live.getByRole( "button", { name: "Add field", exact: true } ).click();
		const addDialog = page.getByRole( "dialog", { name: "Add field", exact: true } );
		await addDialog.getByLabel( "Field name", { exact: true } ).fill( "Net" );
		await choose( page, addDialog, "Field type", "Number" );
		await addDialog.getByLabel( "Allow parser", { exact: true } ).check();
		await choose( page, addDialog, "Read number from", "Amount (number)" );
		await addDialog.getByRole( "button", { name: "Add field", exact: true } ).click();
		await expect( addDialog ).toHaveCount( 0 );
		await expect( net( "Paid shop" ) ).toHaveValue( "12.5" );

		await addFromMenu( page, "Chart" );
		const chartDialog = page.getByRole( "dialog", { name: "Add chart", exact: true } );
		await choose( page, chartDialog, "Dataset", "Notifications (live)" );
		await choose( page, chartDialog, "X axis", "App" );
		await choose( page, chartDialog, "Y axis", "Net" );
		await chartDialog.getByRole( "button", { name: "Add to view", exact: true } ).click();
		await expect( chartDialog ).toHaveCount( 0 );
		const bank        = page.locator( "[data-chart-id]" ).locator( '[data-chart-key="value:Sign bank"]' );
		await expect( bank ).toHaveAttribute( "data-chart-value", "2057.5" );

		// The rule is set up from the field editor while the chart is showing.
		await live.getByRole( "button", { name: "Edit table", exact: true } ).click();
		const tableSettings = page.getByRole( "dialog", { name: "Edit table", exact: true } );
		await tableSettings.getByRole( "button", { name: "Edit Net" } ).click();
		const editor        = page.getByRole( "dialog", { name: "Edit field", exact: true } );
		await editor.getByLabel( "Make negative when", { exact: true } ).check();
		await choose( page, editor, "Condition 1 field", "Direction" );
		// An incomplete condition is named and focused, not saved.
		await editor.getByRole( "button", { name: "Save field", exact: true } ).click();
		await expect( editor.getByRole( "alert" ) ).toHaveText(
			"Complete each condition, or turn off Make negative when."
		);
		await expect( editor.getByRole( "button", { name: /^Condition 1 field:/ } ) ).toBeFocused();
		await editor.getByLabel( "Condition 1 text", { exact: true } ).fill( "debit" );
		await editor.getByRole( "button", { name: "Save field", exact: true } ).click();
		await expect( editor ).toHaveCount( 0 );
		await tableSettings.getByRole( "button", { name: "Done", exact: true } ).click();

		await expect( bank ).toHaveAttribute( "data-chart-value", "1942.5" );
		await expect( net( "Paid shop" ) ).toHaveValue( "-12.5" );
		await expect( row( "Paid shop" ).getByText( "Parsed · negative", { exact: true } ) ).toBeVisible();
		await expect( net( "Salary in" ) ).toHaveValue( "2000" );
		await expect( row( "Salary in" ).getByText( "Parsed", { exact: true } ) ).toBeVisible();

		// A typed number is kept as typed.
		await dialogsClosed( page );
		await net( "Paid fuel" ).fill( "45" );
		await net( "Paid fuel" ).blur();
		await expect( row( "Paid fuel" ).getByText( "Manual", { exact: true } ) ).toBeVisible();
		await expect( net( "Paid fuel" ) ).toHaveValue( "45" );
		await expect( bank ).toHaveAttribute( "data-chart-value", "2032.5" );

		// The saved rule reopens as it was saved.
		await live.getByRole( "button", { name: "Edit table", exact: true } ).click();
		await tableSettings.getByRole( "button", { name: "Edit Net" } ).click();
		await expect( editor.getByLabel( "Make negative when", { exact: true } ) ).toBeChecked();
		await expect( editor.getByRole( "button", { name: "Condition 1 field: Direction" } ) ).toBeVisible();
		await expect( editor.getByLabel( "Condition 1 text", { exact: true } ) ).toHaveValue( "debit" );
	} finally {
		await page.request.post( FIXTURE + "reset" );
	}
} );
