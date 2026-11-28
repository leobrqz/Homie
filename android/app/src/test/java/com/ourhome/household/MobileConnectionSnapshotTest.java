package com.ourhome.household;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class MobileConnectionSnapshotTest {
    @Test
    public void distinguishesAnUnpairedDevice() {
        MobileConnectionSnapshot state = MobileConnectionSnapshot.unpaired();

        assertFalse(state.paired);
        assertFalse(state.online);
        assertFalse(state.authorized);
    }

    @Test
    public void distinguishesAnOfflinePairedDevice() {
        MobileConnectionSnapshot state = MobileConnectionSnapshot.offline();

        assertTrue(state.paired);
        assertFalse(state.online);
        assertFalse(state.authorized);
    }

    @Test
    public void treatsTheRevokedDeviceResponseAsOnlineButUnauthorized() {
        MobileConnectionSnapshot state = MobileConnectionSnapshot.fromHttpStatus(401);

        assertTrue(state.paired);
        assertTrue(state.online);
        assertFalse(state.authorized);
    }

    @Test
    public void treatsOtherApiResponsesAsAReachableAuthorizedConnection() {
        MobileConnectionSnapshot state = MobileConnectionSnapshot.fromHttpStatus(200);

        assertTrue(state.paired);
        assertTrue(state.online);
        assertTrue(state.authorized);
    }
}
