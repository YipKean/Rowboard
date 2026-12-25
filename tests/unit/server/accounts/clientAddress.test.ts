import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { addressKey, clientAddress, DIRECT_ADDRESS } from "@/server/accounts/clientAddress";

function withHeaderSetting( context: TestContext, value: string | undefined ) {
	const original = process.env.CLIENT_IP_HEADER;
	if ( value === undefined ) {
		delete process.env.CLIENT_IP_HEADER;
	} else {
		process.env.CLIENT_IP_HEADER = value;
	}
	context.after( () => {
		if ( original === undefined ) {
			delete process.env.CLIENT_IP_HEADER;
		} else {
			process.env.CLIENT_IP_HEADER = original;
		}
	} );
}

function requestFrom( headers: Record<string, string> ) {
	return new Request( "http://localhost/api/session", { method: "POST", headers } );
}

test( "without CLIENT_IP_HEADER every request is direct, whatever it sends", ( context ) => {
	withHeaderSetting( context, undefined );
	assert.equal( clientAddress( requestFrom( { "cf-connecting-ip": "203.0.113.5" } ) ), DIRECT_ADDRESS );
	withHeaderSetting( context, "  " );
	assert.equal( clientAddress( requestFrom( { "cf-connecting-ip": "203.0.113.5" } ) ), DIRECT_ADDRESS );
} );

test( "with CLIENT_IP_HEADER the named header is the address, and a request without it is direct", ( context ) => {
	withHeaderSetting( context, "CF-Connecting-IP" );
	assert.equal( clientAddress( requestFrom( { "cf-connecting-ip": " 203.0.113.5 " } ) ), "203.0.113.5" );
	assert.equal( clientAddress( requestFrom( { "x-forwarded-for": "203.0.113.5" } ) ), DIRECT_ADDRESS );
	assert.equal( clientAddress( requestFrom( { "cf-connecting-ip": "not-an-address" } ) ), DIRECT_ADDRESS );
} );

test( "IPv6 addresses are keyed by their /64, and mapped IPv4 by the IPv4 address", () => {
	assert.equal( addressKey( "2001:db8:1:2:3:4:5:6" ), "2001:db8:1:2::/64" );
	assert.equal( addressKey( "2001:DB8:1:2::9" ), "2001:db8:1:2::/64" );
	assert.equal( addressKey( "2001:0db8:0001:0002:ffff::1" ), "2001:db8:1:2::/64" );
	assert.notEqual( addressKey( "2001:db8:1:3::1" ), addressKey( "2001:db8:1:2::1" ) );
	assert.equal( addressKey( "2001:db8::1" ), "2001:db8:0:0::/64" );
	assert.equal( addressKey( "::1" ), "0:0:0:0::/64" );
	assert.equal( addressKey( "fe80::1%eth0" ), "fe80:0:0:0::/64" );
	assert.equal( addressKey( "64:ff9b:1:2::192.0.2.1" ), "64:ff9b:1:2::/64" );
	assert.equal( addressKey( "::ffff:203.0.113.5" ), "203.0.113.5" );
	assert.equal( addressKey( "" ), DIRECT_ADDRESS );
} );

test( "mapped IPv6 spellings stay distinct for different IPv4 clients", ( context ) => {
	withHeaderSetting( context, "CF-Connecting-IP" );
	const key = ( value: string ) => clientAddress( requestFrom( { "cf-connecting-ip": value } ) );
	for ( const spelling of [
		"::FFFF:CB00:7105",
		"0:0:0:0:0:ffff:203.0.113.5",
		"0000:0000:0000:0000:0000:ffff:cb00:7105",
	] ) {
		assert.equal( key( spelling ), key( "203.0.113.5" ) );
	}
	assert.equal( key( "::ffff:cb00:7106" ), "203.0.113.6" );
} );
