package com.ourhome.household;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.net.URI;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CancellationException;

import static org.junit.Assert.*;

public class AndroidUpdatePolicyTest {
    private static final String SIGNER = repeat('a', 64);

    @Rule public TemporaryFolder temp = new TemporaryFolder();

    @Test public void stableSemVerAndVersionCodeMustMatchTheReleaseFormula() {
        assertEquals(1001L, AndroidUpdatePolicy.versionCodeFor("0.1.0"));
        assertEquals(1002L, AndroidUpdatePolicy.versionCodeFor("0.1.1"));
        assertTrue(AndroidUpdatePolicy.isStableTag("v1.2.3"));
        assertFalse(AndroidUpdatePolicy.isStableTag("v1.2.3-rc.1"));
        assertFalse(AndroidUpdatePolicy.isStableVersion("01.2.3"));
    }

    @Test public void releaseRequiresExactRepoAssetsStableTagDeviceAndInstalledSigner() {
        AndroidUpdatePolicy.Manifest manifest = manifest("0.1.1", 1002L, set("arm64-v8a"), set(SIGNER));
        AndroidUpdatePolicy.Release release = release("v0.1.1", false, false);
        AndroidUpdatePolicy.InstalledApp installed = installed("0.1.0", 1001L, set(SIGNER));
        assertEquals(AndroidUpdatePolicy.Decision.AVAILABLE,
                AndroidUpdatePolicy.validateRelease(release, manifest, installed, 35, set("arm64-v8a", "armeabi-v7a")));
        assertEquals(AndroidUpdatePolicy.Decision.SIGNER_MISMATCH,
                AndroidUpdatePolicy.validateRelease(release, manifest, installed("0.1.0", 1001L, set(repeat('b', 64))), 35, set("arm64-v8a")));
        assertThrows(IllegalArgumentException.class, () -> AndroidUpdatePolicy.validateRelease(
                release("v0.1.1-rc.1", false, true), manifest, installed, 35, set("arm64-v8a")));
        assertThrows(IllegalArgumentException.class, () -> AndroidUpdatePolicy.validateRelease(
                release, manifest, installed, 23, set("arm64-v8a")));
        assertThrows(IllegalArgumentException.class, () -> AndroidUpdatePolicy.validateRelease(
                release, manifest, installed, 35, set("x86")));
        AndroidUpdatePolicy.Manifest cappedSdk = new AndroidUpdatePolicy.Manifest(1, manifest.packageName,
                manifest.versionName, manifest.versionCode, manifest.minSdk, manifest.targetSdk, 40,
                manifest.abis, manifest.signerSha256, manifest.assetName, manifest.assetSize, manifest.assetSha256);
        assertThrows(IllegalArgumentException.class, () -> AndroidUpdatePolicy.validateRelease(
                release, cappedSdk, installed, 35, set("arm64-v8a")));
        AndroidUpdatePolicy.Release wrongUrl = new AndroidUpdatePolicy.Release("v0.1.1", false, false,
                release.manifestAsset, new AndroidUpdatePolicy.Asset(AndroidUpdatePolicy.APK_NAME,
                "https://github.com/attacker/OurHome/releases/download/v0.1.1/homie-universal.apk", manifest.assetSize));
        assertThrows(IllegalArgumentException.class, () -> AndroidUpdatePolicy.validateRelease(
                wrongUrl, manifest, installed, 35, set("arm64-v8a")));
    }

    @Test public void onlyHttpsRedirectsToExactGitHubOrReleaseAssetHostsAreAccepted() throws Exception {
        URI release = URI.create(AndroidUpdatePolicy.canonicalAssetUrl("v0.1.1", AndroidUpdatePolicy.APK_NAME));
        assertEquals("release-assets.githubusercontent.com", AndroidUpdatePolicy.validateRedirect(
                release, "https://release-assets.githubusercontent.com/download/asset?sig=secret").getHost());
        assertThrows(IllegalArgumentException.class, () -> AndroidUpdatePolicy.validateRedirect(
                release, "http://release-assets.githubusercontent.com/file"));
        assertThrows(IllegalArgumentException.class, () -> AndroidUpdatePolicy.validateRedirect(
                release, "https://evil.example/file"));
        assertThrows(IllegalArgumentException.class, () -> AndroidUpdatePolicy.validateRedirect(
                release, "https://github.com/other/repo/releases/download/v0.1.1/homie-universal.apk"));
    }

    @Test public void releaseAssetMetadataSupportsLegacy015AndCanonicalHomieWithStrictRejection() {
        assertEquals("https://github.com/leobrqz/Homie/releases/download/v0.1.15/homie-universal.apk",
                AndroidUpdatePolicy.canonicalAssetUrl("v0.1.15", AndroidUpdatePolicy.APK_NAME));
        assertEquals("https://github.com/leobrqz/Homie/releases/download/v0.1.16/homie-universal.apk",
                AndroidUpdatePolicy.canonicalAssetUrl("v0.1.16", AndroidUpdatePolicy.APK_NAME));
        assertEquals("leobrqz/OurHome", AndroidUpdatePolicy.validateInitialAssetUrl(
                "https://github.com/leobrqz/OurHome/releases/download/v0.1.15/android-update.json",
                "v0.1.15", AndroidUpdatePolicy.MANIFEST_NAME).getPath().substring(1, 16));
        assertEquals("https://github.com/leobrqz/OurHome/releases/download/v0.1.16/homie-universal.apk",
                AndroidUpdatePolicy.validateInitialAssetUrl(
                        "https://github.com/leobrqz/OurHome/releases/download/v0.1.16/homie-universal.apk",
                        "v0.1.16", AndroidUpdatePolicy.APK_NAME).toString());
        assertEquals("https://github.com/leobrqz/Homie/releases/download/v0.1.15/homie-universal.apk",
                AndroidUpdatePolicy.validateInitialAssetUrl(
                        "https://github.com/leobrqz/Homie/releases/download/v0.1.15/homie-universal.apk",
                        "v0.1.15", AndroidUpdatePolicy.APK_NAME).toString());
        assertThrows(IllegalArgumentException.class, () -> AndroidUpdatePolicy.validateInitialAssetUrl(
                "https://github.com/leobrqz/OurHome/releases/download/v0.1.15/other.apk",
                "v0.1.15", AndroidUpdatePolicy.APK_NAME));
        assertThrows(IllegalArgumentException.class, () -> AndroidUpdatePolicy.validateInitialAssetUrl(
                "https://github.com/leobrqz/OurHome/releases/download/v0.1.16/homie-universal.apk?download=1",
                "v0.1.16", AndroidUpdatePolicy.APK_NAME));
    }

    @Test public void previousApkFilenameIsRejectedForTheNewReleaseContract() {
        assertThrows(IllegalArgumentException.class, () -> AndroidUpdatePolicy.validateInitialAssetUrl(
                "https://github.com/leobrqz/OurHome/releases/download/v0.1.15/ourhome-universal.apk",
                "v0.1.15", AndroidUpdatePolicy.APK_NAME));
    }
    @Test public void githubRedirectMustStayOnSameReleaseAndOneOfTheTwoProjectRepos() throws Exception {
        URI legacy = URI.create("https://github.com/leobrqz/OurHome/releases/download/v0.1.15/homie-universal.apk");
        assertEquals("/leobrqz/Homie/releases/download/v0.1.15/homie-universal.apk",
                AndroidUpdatePolicy.validateRedirect(legacy,
                        "https://github.com/leobrqz/Homie/releases/download/v0.1.15/homie-universal.apk").getPath());
        assertThrows(IllegalArgumentException.class, () -> AndroidUpdatePolicy.validateRedirect(legacy,
                "https://github.com/leobrqz/Homie/releases/download/v0.1.16/homie-universal.apk"));
        assertThrows(IllegalArgumentException.class, () -> AndroidUpdatePolicy.validateRedirect(legacy,
                "https://github.com/leobrqz/Homie/releases/download/v0.1.15/extra/homie-universal.apk"));
    }

    @Test public void fakeHttpFollowsBoundedGitHubRedirectWithoutNetwork() throws Exception {
        URI first = URI.create(AndroidUpdatePolicy.canonicalAssetUrl("v0.1.1", AndroidUpdatePolicy.MANIFEST_NAME));
        URI second = URI.create("https://release-assets.githubusercontent.com/manifest?sig=fake");
        Map<URI, AndroidUpdateHttp.Response> responses = new HashMap<>();
        responses.put(first, new AndroidUpdateHttp.Response(302, first, second.toString(), 0, null, null));
        responses.put(second, response(200, second, "manifest".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        AndroidUpdateHttp.Response finalResponse = AndroidUpdateHttp.open(first, (uri, cancel) -> responses.get(uri), () -> false);
        assertArrayEquals("manifest".getBytes(java.nio.charset.StandardCharsets.UTF_8),
                AndroidUpdateHttp.readLimited(finalResponse, 100, () -> false));

        AndroidUpdateHttp.Response hostile = new AndroidUpdateHttp.Response(302, first,
                "https://attacker.example/collect", 0, null, null);
        assertThrows(IOException.class, () -> AndroidUpdateHttp.open(first, (uri, cancel) -> hostile, () -> false));
    }

    @Test public void downloadVerifiesSizeChecksumReportsProgressAndAtomicallyFinishes() throws Exception {
        byte[] bytes = "fake signed apk bytes".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        String sha = sha256(bytes);
        long[] lastProgress = {0};
        File dir = temp.newFolder("private-updates");
        File apk = AndroidUpdatePolicy.download(new ByteArrayInputStream(bytes), dir, "ourhome-update-1002.apk",
                bytes.length, sha, () -> false, (received, total) -> lastProgress[0] = received);
        assertEquals(bytes.length, apk.length());
        assertEquals(bytes.length, lastProgress[0]);
        assertTrue(apk.isFile());
        assertFalse(new File(dir, "ourhome-update-1002.apk.part").exists());
    }

    @Test public void invalidOrCancelledDownloadsLeaveNoPartialFile() throws Exception {
        byte[] bytes = "apk".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        File dir = temp.newFolder("private-updates");
        assertThrows(IOException.class, () -> AndroidUpdatePolicy.download(new ByteArrayInputStream(bytes), dir,
                "ourhome-update-1002.apk", bytes.length, repeat('0', 64), () -> false, null));
        assertFalse(new File(dir, "ourhome-update-1002.apk.part").exists());
        assertThrows(CancellationException.class, () -> AndroidUpdatePolicy.download(new ByteArrayInputStream(bytes), dir,
                "ourhome-update-1002.apk", bytes.length, sha256(bytes), () -> true, null));
        assertFalse(new File(dir, "ourhome-update-1002.apk.part").exists());
        java.io.InputStream abortedByHttpCancellation = new java.io.InputStream() {
            @Override public int read() throws IOException { throw new IOException("stream closed by HTTP cancel"); }
        };
        assertThrows(CancellationException.class, () -> AndroidUpdatePolicy.download(abortedByHttpCancellation, dir,
                "ourhome-update-1002.apk", bytes.length, sha256(bytes), () -> true, null));
        assertFalse(new File(dir, "ourhome-update-1002.apk.part").exists());
        assertThrows(IOException.class, () -> AndroidUpdatePolicy.download(new ByteArrayInputStream(bytes), dir,
                "ourhome-update-1002.apk", bytes.length + 1, sha256(bytes), () -> false, null));
    }

    @Test public void installerWaitsForAndroidUnknownSourcePermissionAndValidatedFile() throws Exception {
        File file = temp.newFile("ourhome-update-1002.apk");
        try (java.io.FileOutputStream output = new java.io.FileOutputStream(file)) { output.write(1); }
        boolean[] permissionRequested = {false};
        boolean[] installerOpened = {false};
        AndroidUpdatePolicy.InstallGate gate = new AndroidUpdatePolicy.InstallGate() {
            @Override public boolean canInstall() { return permissionRequested[0]; }
            @Override public void requestPermission() { permissionRequested[0] = true; }
        };
        AndroidUpdatePolicy.Installer installer = apk -> installerOpened[0] = true;
        assertEquals(AndroidUpdatePolicy.InstallResult.PERMISSION_REQUIRED,
                AndroidUpdatePolicy.requestInstaller(file, true, gate, installer));
        assertFalse(installerOpened[0]);
        assertEquals(AndroidUpdatePolicy.InstallResult.OPENED,
                AndroidUpdatePolicy.requestInstaller(file, true, gate, installer));
        assertTrue(installerOpened[0]);
        assertThrows(IllegalStateException.class,
                () -> AndroidUpdatePolicy.requestInstaller(file, false, gate, installer));
    }

    private static AndroidUpdateHttp.Response response(int status, URI uri, byte[] bytes) {
        return new AndroidUpdateHttp.Response(status, uri, null, bytes.length, new ByteArrayInputStream(bytes), null);
    }

    private static AndroidUpdatePolicy.Manifest manifest(String version, long code, Set<String> abis, Set<String> signers) {
        return new AndroidUpdatePolicy.Manifest(1, AndroidUpdatePolicy.PACKAGE_NAME, version, code,
                24, 36, null, abis, signers, AndroidUpdatePolicy.APK_NAME, 1024, repeat('c', 64));
    }

    private static AndroidUpdatePolicy.Release release(String tag, boolean draft, boolean prerelease) {
        long size = 1024;
        return new AndroidUpdatePolicy.Release(tag, draft, prerelease,
                new AndroidUpdatePolicy.Asset(AndroidUpdatePolicy.MANIFEST_NAME,
                        AndroidUpdatePolicy.canonicalAssetUrl(tag, AndroidUpdatePolicy.MANIFEST_NAME), 128),
                new AndroidUpdatePolicy.Asset(AndroidUpdatePolicy.APK_NAME,
                        AndroidUpdatePolicy.canonicalAssetUrl(tag, AndroidUpdatePolicy.APK_NAME), size));
    }

    private static AndroidUpdatePolicy.InstalledApp installed(String version, long code, Set<String> signers) {
        return new AndroidUpdatePolicy.InstalledApp(AndroidUpdatePolicy.PACKAGE_NAME, version, code, signers);
    }

    private static Set<String> set(String... values) { return new HashSet<>(Arrays.asList(values)); }
    private static String repeat(char value, int count) {
        char[] chars = new char[count]; Arrays.fill(chars, value); return new String(chars);
    }
    private static String sha256(byte[] bytes) throws Exception {
        return AndroidUpdatePolicy.toHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }
}
