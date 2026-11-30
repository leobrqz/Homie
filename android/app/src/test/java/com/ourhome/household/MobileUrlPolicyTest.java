package com.ourhome.household;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class MobileUrlPolicyTest {
    @Test
    public void acceptsPrivateAndTailscaleLiteralAddressesOnTheMobilePort() {
        assertTrue(OurHomeApiPlugin.isPrivateHttpsUrl("https://192.168.1.53:3032"));
        assertTrue(OurHomeApiPlugin.isPrivateHttpsUrl("https://100.64.0.1:3032"));
        assertTrue(OurHomeApiPlugin.isPrivateHttpsUrl("https://100.127.255.254:3032"));
    }

    @Test
    public void rejectsOutOfRangeAddressesAndNonLiteralHosts() {
        assertFalse(OurHomeApiPlugin.isPrivateHttpsUrl("https://100.63.255.255:3032"));
        assertFalse(OurHomeApiPlugin.isPrivateHttpsUrl("https://100.128.0.1:3032"));
        assertFalse(OurHomeApiPlugin.isPrivateHttpsUrl("https://203.0.113.10:3032"));
        assertFalse(OurHomeApiPlugin.isPrivateHttpsUrl("https://ourhome.local:3032"));
        assertFalse(OurHomeApiPlugin.isPrivateHttpsUrl("https://100.64.0.1:443"));
        assertFalse(OurHomeApiPlugin.isPrivateHttpsUrl("https://100.64.0.1:3032/path"));
        assertFalse(OurHomeApiPlugin.isPrivateHttpsUrl("https://100.64.0.1:3032?x=1"));
    }
}
