package com.ourhome.household;

/** Pure state mapping for the native LAN connectivity probe. */
public final class MobileConnectionSnapshot {
    public final boolean paired;
    public final boolean online;
    public final boolean authorized;

    private MobileConnectionSnapshot(boolean paired, boolean online, boolean authorized) {
        this.paired = paired;
        this.online = online;
        this.authorized = authorized;
    }

    public static MobileConnectionSnapshot unpaired() {
        return new MobileConnectionSnapshot(false, false, false);
    }

    public static MobileConnectionSnapshot offline() {
        return new MobileConnectionSnapshot(true, false, false);
    }

    public static MobileConnectionSnapshot fromHttpStatus(int statusCode) {
        return new MobileConnectionSnapshot(true, true, statusCode != 401);
    }
}
