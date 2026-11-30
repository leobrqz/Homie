package com.ourhome.household;

import org.json.JSONObject;
import org.junit.Test;

import java.nio.charset.StandardCharsets;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

public class MobileDiscoveryClientTest {
    private static final String NONCE = "AQEBAQEBAQEBAQEBAQEBAQ";

    @Test
    public void buildsVersionedNonceQuery() throws Exception {
        String nonce = MobileDiscoveryClient.newNonce();
        assertEquals(22, nonce.length());
        JSONObject query = new JSONObject(new String(MobileDiscoveryClient.queryBytes(nonce), StandardCharsets.UTF_8));
        assertEquals("ourhome-mobile-discover", query.getString("type"));
        assertEquals(1, query.getInt("version"));
        assertEquals(nonce, query.getString("nonce"));
        assertEquals(3, query.length());
    }

    @Test
    public void acceptsOnlyMatchingStrictPrivateLanResponse() throws Exception {
        MobileDiscoveryClient.Host host = MobileDiscoveryClient.parseResponse(response("192.168.1.23", "Casa"), NONCE, "192.168.1.23", 3033);
        assertNotNull(host);
        assertEquals("192.168.1.23", host.address);
        assertEquals(3032, host.port);
        assertEquals("Casa", host.name);

        assertNull(MobileDiscoveryClient.parseResponse(response("192.168.1.24", "Casa"), NONCE, "192.168.1.23", 3033));
        assertNull(MobileDiscoveryClient.parseResponse(response("192.168.1.23", "Casa"), "AgICAgICAgICAgICAgICAg", "192.168.1.23", 3033));
        assertNull(MobileDiscoveryClient.parseResponse(response("100.64.1.2", "Casa"), NONCE, "100.64.1.2", 3033));
        assertNull(MobileDiscoveryClient.parseResponse(response("192.168.1.23", "Casa"), NONCE, "192.168.1.23", 3032));
    }

    @Test
    public void rejectsMalformedFieldsOversizedNamesAndPackets() throws Exception {
        assertNull(MobileDiscoveryClient.parseResponse(response("192.168.1.23", "Casa") + "x", NONCE, "192.168.1.23", 3033));
        assertNull(MobileDiscoveryClient.parseResponse(response("192.168.1.23", repeat('N', 65)), NONCE, "192.168.1.23", 3033));
        JSONObject wrongPort = new JSONObject(response("192.168.1.23", "Casa")).put("port", 80);
        assertNull(MobileDiscoveryClient.parseResponse(wrongPort.toString(), NONCE, "192.168.1.23", 3033));
        JSONObject extraField = new JSONObject(response("192.168.1.23", "Casa")).put("token", "must not be accepted");
        assertNull(MobileDiscoveryClient.parseResponse(extraField.toString(), NONCE, "192.168.1.23", 3033));
        assertNull(MobileDiscoveryClient.parseResponse(repeat(' ', 257), NONCE, "192.168.1.23", 3033));
    }

    @Test
    public void restrictsAddressesToRfc1918Ipv4() {
        assertTrue(MobileDiscoveryClient.isPrivateIpv4("10.1.2.3"));
        assertTrue(MobileDiscoveryClient.isPrivateIpv4("172.31.0.4"));
        assertTrue(MobileDiscoveryClient.isPrivateIpv4("192.168.0.5"));
        assertFalse(MobileDiscoveryClient.isPrivateIpv4("100.64.0.1"));
        assertFalse(MobileDiscoveryClient.isPrivateIpv4("8.8.8.8"));
        assertFalse(MobileDiscoveryClient.isPrivateIpv4("192.168.001.2"));
        assertFalse(MobileDiscoveryClient.isPrivateIpv4("192.168.1.256"));
    }

    private static String response(String address, String name) throws Exception {
        return new JSONObject().put("type", "ourhome-mobile-host").put("version", 1)
                .put("nonce", NONCE).put("address", address).put("port", 3032).put("name", name).toString();
    }

    private static String repeat(char value, int count) {
        StringBuilder result = new StringBuilder(count);
        for (int index = 0; index < count; index++) result.append(value);
        return result.toString();
    }
}
