package com.ourhome.household;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CancellationException;

/** Pure update policy and bounded file operations shared by the Android bridge and JVM tests. */
final class AndroidUpdatePolicy {
    static final String PACKAGE_NAME = "com.ourhome.household";
    static final String LEGACY_REPOSITORY = "leobrqz/OurHome";
    static final String REPOSITORY = "leobrqz/Homie";
    static final String MANIFEST_NAME = "android-update.json";
    static final String APK_NAME = "ourhome-universal.apk";
    static final long MAX_MANIFEST_BYTES = 64L * 1024L;
    static final long MAX_APK_BYTES = 150L * 1024L * 1024L;
    static final int MAX_REDIRECTS = 5;
    private static final Set<String> REDIRECT_HOSTS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"
    )));

    enum Decision { AVAILABLE, UP_TO_DATE, SIGNER_MISMATCH }
    enum InstallResult { OPENED, PERMISSION_REQUIRED }

    interface Cancellation { boolean isCancelled(); }
    interface Progress { void onProgress(long receivedBytes, long totalBytes); }
    interface AtomicCommit { void commit(File partialFile, File readyFile) throws IOException; }
    interface InstallGate { boolean canInstall(); void requestPermission(); }
    interface Installer { void openPackageInstaller(File apk) throws Exception; }

    static final class Asset {
        final String name;
        final String browserDownloadUrl;
        final long size;
        Asset(String name, String browserDownloadUrl, long size) {
            this.name = name; this.browserDownloadUrl = browserDownloadUrl; this.size = size;
        }
    }

    static final class Manifest {
        final int schemaVersion;
        final String packageName;
        final String versionName;
        final long versionCode;
        final int minSdk;
        final int targetSdk;
        final Integer maxSdk;
        final Set<String> abis;
        final Set<String> signerSha256;
        final String assetName;
        final long assetSize;
        final String assetSha256;

        Manifest(int schemaVersion, String packageName, String versionName, long versionCode,
                 int minSdk, int targetSdk, Integer maxSdk, Set<String> abis,
                 Set<String> signerSha256, String assetName, long assetSize, String assetSha256) {
            this.schemaVersion = schemaVersion; this.packageName = packageName; this.versionName = versionName;
            this.versionCode = versionCode; this.minSdk = minSdk; this.targetSdk = targetSdk; this.maxSdk = maxSdk;
            this.abis = abis; this.signerSha256 = signerSha256; this.assetName = assetName;
            this.assetSize = assetSize; this.assetSha256 = assetSha256;
        }
    }

    static final class Release {
        final String tagName;
        final boolean draft;
        final boolean prerelease;
        final Asset manifestAsset;
        final Asset apkAsset;
        Release(String tagName, boolean draft, boolean prerelease, Asset manifestAsset, Asset apkAsset) {
            this.tagName = tagName; this.draft = draft; this.prerelease = prerelease;
            this.manifestAsset = manifestAsset; this.apkAsset = apkAsset;
        }
    }

    static final class InstalledApp {
        final String packageName;
        final String versionName;
        final long versionCode;
        final Set<String> signerSha256;
        InstalledApp(String packageName, String versionName, long versionCode, Set<String> signerSha256) {
            this.packageName = packageName; this.versionName = versionName; this.versionCode = versionCode;
            this.signerSha256 = signerSha256;
        }
    }

    private AndroidUpdatePolicy() {}

    static String latestReleaseApiUrl() {
        return "https://api.github.com/repositories/1466732757/releases/latest";
    }

    static String canonicalAssetUrl(String tagName, String assetName) {
        if (!isStableTag(tagName) || !(MANIFEST_NAME.equals(assetName) || APK_NAME.equals(assetName)))
            throw new IllegalArgumentException("Invalid release asset.");
        return "https://github.com/" + REPOSITORY + "/releases/download/" + tagName + "/" + assetName;
    }

    static URI validateInitialAssetUrl(String value, String tagName, String assetName) {
        if (!isStableTag(tagName) || !(MANIFEST_NAME.equals(assetName) || APK_NAME.equals(assetName)))
            throw new IllegalArgumentException("Invalid release asset.");
        String path = "/releases/download/" + tagName + "/" + assetName;
        String legacy = "https://github.com/" + LEGACY_REPOSITORY + path;
        String canonical = "https://github.com/" + REPOSITORY + path;
        if (legacy.equals(value) || canonical.equals(value)) return URI.create(value);
        throw new IllegalArgumentException("Unexpected GitHub release asset URL.");
    }

    static URI validateRedirect(URI current, String location) {
        if (location == null || location.trim().isEmpty()) throw new IllegalArgumentException("Missing redirect target.");
        URI next = current.resolve(location).normalize();
        String host = next.getHost() == null ? "" : next.getHost().toLowerCase(Locale.ROOT);
        if (!"https".equalsIgnoreCase(next.getScheme()) || next.getUserInfo() != null || next.getFragment() != null
                || (next.getPort() != -1 && next.getPort() != 443) || !REDIRECT_HOSTS.contains(host))
            throw new IllegalArgumentException("Untrusted update redirect.");
        if ("github.com".equals(host) && !isAllowedReleaseRedirect(current.getPath(), next.getPath()))
            throw new IllegalArgumentException("Untrusted GitHub redirect path.");
        return next;
    }

    private static boolean isAllowedReleaseRedirect(String currentPath, String nextPath) {
        String legacyPrefix = "/" + LEGACY_REPOSITORY + "/releases/download/";
        String canonicalPrefix = "/" + REPOSITORY + "/releases/download/";
        String prefix = currentPath.startsWith(legacyPrefix) ? legacyPrefix
                : currentPath.startsWith(canonicalPrefix) ? canonicalPrefix : null;
        if (prefix == null) return false;
        String[] currentParts = currentPath.substring(prefix.length()).split("/", 2);
        if (currentParts.length != 2 || !isStableTag(currentParts[0])) return false;
        String tag = currentParts[0];
        String assetName = currentParts[1];
        if (!(MANIFEST_NAME.equals(assetName) || APK_NAME.equals(assetName))) return false;
        String suffix = "releases/download/" + tag + "/" + assetName;
        return ("/" + LEGACY_REPOSITORY + "/" + suffix).equals(nextPath)
                || ("/" + REPOSITORY + "/" + suffix).equals(nextPath);
    }

    static Decision validateRelease(Release release, Manifest manifest, InstalledApp installed,
                                   int sdk, Set<String> supportedAbis) {
        if (release == null || manifest == null || installed == null) throw new IllegalArgumentException("Missing update metadata.");
        if (release.draft || release.prerelease || !isStableTag(release.tagName))
            throw new IllegalArgumentException("Only stable releases can update this app.");
        if (manifest.schemaVersion != 1 || !PACKAGE_NAME.equals(manifest.packageName)
                || !release.tagName.equals("v" + manifest.versionName) || !isStableVersion(manifest.versionName)
                || manifest.versionCode != versionCodeFor(manifest.versionName))
            throw new IllegalArgumentException("Release metadata does not match this app.");
        if (release.manifestAsset == null || release.apkAsset == null
                || !MANIFEST_NAME.equals(release.manifestAsset.name) || !APK_NAME.equals(release.apkAsset.name))
            throw new IllegalArgumentException("Required release assets are missing.");
        if (release.manifestAsset.size <= 0 || release.manifestAsset.size > MAX_MANIFEST_BYTES)
            throw new IllegalArgumentException("Release manifest size is invalid.");
        validateInitialAssetUrl(release.manifestAsset.browserDownloadUrl, release.tagName, MANIFEST_NAME);
        validateInitialAssetUrl(release.apkAsset.browserDownloadUrl, release.tagName, APK_NAME);
        if (!APK_NAME.equals(manifest.assetName) || manifest.assetSize != release.apkAsset.size
                || manifest.assetSize <= 0 || manifest.assetSize > MAX_APK_BYTES || !isSha256(manifest.assetSha256)
                || !manifest.assetSha256.equals(manifest.assetSha256.toLowerCase(Locale.ROOT)))
            throw new IllegalArgumentException("APK size or checksum metadata is invalid.");
        if (manifest.minSdk < 1 || manifest.targetSdk < manifest.minSdk || manifest.maxSdk != null)
            throw new IllegalArgumentException("Android SDK metadata is invalid.");
        if (sdk < manifest.minSdk)
            throw new IllegalArgumentException("This update does not support this Android version.");
        if (manifest.abis == null || supportedAbis == null || (!manifest.abis.isEmpty() && Collections.disjoint(manifest.abis, supportedAbis)))
            throw new IllegalArgumentException("This update does not support this device architecture.");
        if (manifest.signerSha256 == null || manifest.signerSha256.isEmpty())
            throw new IllegalArgumentException("Release signing metadata is missing.");
        for (String signer : manifest.signerSha256)
            if (!isSha256(signer) || !signer.equals(signer.toLowerCase(Locale.ROOT)))
                throw new IllegalArgumentException("Release signing metadata is invalid.");
        if (!PACKAGE_NAME.equals(installed.packageName) || !isStableVersion(installed.versionName))
            throw new IllegalArgumentException("Installed app metadata is invalid.");
        if (installed.versionCode != versionCodeFor(installed.versionName))
            throw new IllegalArgumentException("Installed app version and version code do not agree.");
        if (installed.signerSha256 == null || !manifest.signerSha256.equals(installed.signerSha256)) return Decision.SIGNER_MISMATCH;
        int semanticOrder = compareSemVer(manifest.versionName, installed.versionName);
        if (manifest.versionCode < installed.versionCode || semanticOrder < 0)
            throw new IllegalArgumentException("The latest release is older than this installation.");
        if ((semanticOrder == 0) != (manifest.versionCode == installed.versionCode))
            throw new IllegalArgumentException("Release version and version code do not agree.");
        return semanticOrder == 0 ? Decision.UP_TO_DATE : Decision.AVAILABLE;
    }

    static File download(InputStream source, File privateDirectory, String fileName, long expectedSize,
                         String expectedSha256, Cancellation cancellation, Progress progress) throws IOException {
        return download(source, privateDirectory, fileName, expectedSize, expectedSha256, cancellation, progress,
                (partial, ready) -> {
                    if (ready.exists() && !ready.delete()) throw new IOException("Could not replace previous update file.");
                    if (!partial.renameTo(ready)) throw new IOException("Could not finalize update download.");
                });
    }

    static File download(InputStream source, File privateDirectory, String fileName, long expectedSize,
                         String expectedSha256, Cancellation cancellation, Progress progress,
                         AtomicCommit atomicCommit) throws IOException {
        if (source == null || privateDirectory == null || !fileName.matches("ourhome-update-[0-9]+\\.apk")
                || expectedSize <= 0 || expectedSize > MAX_APK_BYTES || !isSha256(expectedSha256) || atomicCommit == null)
            throw new IllegalArgumentException("Invalid update download parameters.");
        if (!privateDirectory.exists() && !privateDirectory.mkdirs()) throw new IOException("Could not create private update directory.");
        File partial = new File(privateDirectory, fileName + ".part");
        File ready = new File(privateDirectory, fileName);
        if (partial.exists() && !partial.delete()) throw new IOException("Could not clear partial update file.");
        MessageDigest digest;
        try { digest = MessageDigest.getInstance("SHA-256"); }
        catch (Exception error) { throw new IOException("SHA-256 is unavailable.", error); }
        long received = 0;
        try (InputStream input = source; FileOutputStream output = new FileOutputStream(partial)) {
            byte[] buffer = new byte[32 * 1024];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (cancellation != null && cancellation.isCancelled()) throw new java.util.concurrent.CancellationException("Update download cancelled.");
                received += count;
                if (received > expectedSize || received > MAX_APK_BYTES) throw new IOException("Update download exceeded its declared size.");
                digest.update(buffer, 0, count);
                output.write(buffer, 0, count);
                if (progress != null) progress.onProgress(received, expectedSize);
            }
            output.getFD().sync();
        } catch (IOException error) {
            partial.delete();
            if (cancellation != null && cancellation.isCancelled())
                throw new CancellationException("Update download cancelled.");
            throw error;
        } catch (RuntimeException error) {
            partial.delete();
            throw error;
        }
        try {
            if (cancellation != null && cancellation.isCancelled()) throw new CancellationException("Update download cancelled.");
            if (received != expectedSize) throw new IOException("Update download size does not match.");
            String actual = toHex(digest.digest());
            if (!actual.equals(expectedSha256.toLowerCase(Locale.ROOT))) throw new IOException("Update checksum does not match.");
            atomicCommit.commit(partial, ready);
            return ready;
        } catch (CancellationException cancelled) {
            partial.delete();
            throw cancelled;
        } catch (IOException error) {
            partial.delete();
            if (cancellation != null && cancellation.isCancelled())
                throw new CancellationException("Update download cancelled.");
            throw error;
        } catch (RuntimeException error) {
            partial.delete();
            throw error;
        }
    }

    static InstallResult requestInstaller(File apk, boolean validated, InstallGate gate, Installer installer) throws Exception {
        if (!validated || apk == null || !apk.isFile() || apk.length() == 0)
            throw new IllegalStateException("Only a fully validated update can be installed.");
        if (gate == null || !gate.canInstall()) {
            if (gate != null) gate.requestPermission();
            return InstallResult.PERMISSION_REQUIRED;
        }
        if (installer == null) throw new IllegalStateException("Android package installer is unavailable.");
        installer.openPackageInstaller(apk);
        return InstallResult.OPENED;
    }

    static boolean isStableVersion(String value) {
        if (value == null || !value.matches("(?:0|[1-9][0-9]*)\\.(?:0|[1-9][0-9]*)\\.(?:0|[1-9][0-9]*)")) return false;
        String[] parts = value.split("\\.");
        try { return Integer.parseInt(parts[0]) <= 2099 && Integer.parseInt(parts[1]) <= 999 && Integer.parseInt(parts[2]) <= 999; }
        catch (NumberFormatException error) { return false; }
    }

    static boolean isStableTag(String tag) { return tag != null && tag.startsWith("v") && isStableVersion(tag.substring(1)); }

    static long versionCodeFor(String versionName) {
        if (!isStableVersion(versionName)) throw new IllegalArgumentException("Invalid stable SemVer.");
        String[] parts = versionName.split("\\.");
        return Long.parseLong(parts[0]) * 1_000_000L + Long.parseLong(parts[1]) * 1_000L + Long.parseLong(parts[2]) + 1L;
    }

    static int compareSemVer(String left, String right) {
        if (!isStableVersion(left) || !isStableVersion(right)) throw new IllegalArgumentException("Invalid stable SemVer.");
        String[] a = left.split("\\."), b = right.split("\\.");
        for (int i = 0; i < 3; i++) {
            int order = Integer.compare(Integer.parseInt(a[i]), Integer.parseInt(b[i]));
            if (order != 0) return order;
        }
        return 0;
    }

    static boolean isSha256(String value) { return value != null && value.matches("[0-9a-fA-F]{64}"); }

    static String toHex(byte[] bytes) {
        StringBuilder result = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) result.append(String.format(Locale.ROOT, "%02x", value & 0xff));
        return result.toString();
    }
}
