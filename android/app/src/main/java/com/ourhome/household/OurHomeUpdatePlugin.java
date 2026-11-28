package com.ourhome.household;

import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.Enumeration;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

import okhttp3.Call;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.ResponseBody;

@CapacitorPlugin(name = "OurHomeUpdate")
public class OurHomeUpdatePlugin extends Plugin {
    private static final String UPDATE_PREFS = "ourhome_android_updates";
    private static final String CANDIDATE_KEY = "validated_candidate_v1";
    private final ExecutorService worker = Executors.newSingleThreadExecutor(runnable -> new Thread(runnable, "OurHome-Updates"));
    private final AtomicBoolean cancelDownload = new AtomicBoolean(false);
    private volatile Call activeCall;
    private volatile AndroidUpdatePolicy.Manifest latestManifest;
    private volatile AndroidUpdatePolicy.InstalledApp installedApp;
    private volatile File verifiedApk;

    @PluginMethod
    public void checkForUpdate(PluginCall call) {
        worker.execute(() -> {
            try {
                AndroidUpdatePolicy.Manifest manifest = fetchLatestManifest(() -> false);
                AndroidUpdatePolicy.InstalledApp installed = getInstalledApp();
                AndroidUpdatePolicy.Release release = lastRelease;
                AndroidUpdatePolicy.Decision decision = AndroidUpdatePolicy.validateRelease(
                        release, manifest, installed, Build.VERSION.SDK_INT, supportedAbis());
                latestManifest = decision == AndroidUpdatePolicy.Decision.AVAILABLE ? manifest : null;
                installedApp = installed;
                if (latestManifest != null) persistCandidate(latestManifest);
                else clearCandidate();
                verifiedApk = decision == AndroidUpdatePolicy.Decision.AVAILABLE ? cachedVerifiedApk(manifest, installed) : null;
                cleanupUpdateFiles(verifiedApk);
                call.resolve(updateResult(decision, installed, manifest, verifiedApk != null));
            } catch (CancellationException error) {
                call.reject("Verificação cancelada.", "cancelled");
            } catch (Exception error) {
                latestManifest = null;
                verifiedApk = null;
                call.reject(userMessage(error), errorCode(error));
            } finally {
                activeCall = null;
            }
        });
    }

    @PluginMethod
    public void downloadUpdate(PluginCall call) {
        cancelDownload.set(false);
        worker.execute(() -> {
            try {
                AndroidUpdatePolicy.Manifest manifest = fetchLatestManifest(cancelDownload::get);
                AndroidUpdatePolicy.InstalledApp installed = getInstalledApp();
                AndroidUpdatePolicy.Decision decision = AndroidUpdatePolicy.validateRelease(
                        lastRelease, manifest, installed, Build.VERSION.SDK_INT, supportedAbis());
                if (decision != AndroidUpdatePolicy.Decision.AVAILABLE) {
                    latestManifest = null;
                    verifiedApk = null;
                    clearCandidate();
                    call.resolve(updateResult(decision, installed, manifest, false));
                    return;
                }
                latestManifest = manifest;
                installedApp = installed;
                persistCandidate(manifest);
                URI apkUri = AndroidUpdatePolicy.validateInitialAssetUrl(lastRelease.apkAsset.browserDownloadUrl,
                        lastRelease.tagName, AndroidUpdatePolicy.APK_NAME);
                AndroidUpdateHttp.Response response = AndroidUpdateHttp.open(apkUri, this::openHttp, cancelDownload::get);
                try {
                    if (response.contentLength >= 0 && response.contentLength != manifest.assetSize)
                        throw new IOException("APK size does not match release metadata.");
                    File updateDirectory = new File(getContext().getFilesDir(), "updates");
                    String fileName = "ourhome-update-" + manifest.versionCode + ".apk";
                    File file = AndroidUpdatePolicy.download(response.body, updateDirectory, fileName,
                            manifest.assetSize, manifest.assetSha256, cancelDownload::get,
                            (received, total) -> {
                                JSObject progress = new JSObject();
                                progress.put("receivedBytes", received);
                                progress.put("totalBytes", total);
                                notifyListeners("downloadProgress", progress);
                            }, (partial, ready) -> {
                                try {
                                    android.system.Os.rename(partial.getAbsolutePath(), ready.getAbsolutePath());
                                } catch (android.system.ErrnoException error) {
                                    throw new IOException("Could not atomically finalize update download.", error);
                                }
                            });
                    if (cancelDownload.get()) {
                        file.delete();
                        throw new CancellationException("Update download cancelled.");
                    }
                    validateDownloadedApk(file, manifest, installed);
                    verifiedApk = file;
                    cleanupUpdateFiles(file);
                    call.resolve(updateResult(AndroidUpdatePolicy.Decision.AVAILABLE, installed, manifest, true));
                } finally {
                    response.close();
                }
            } catch (CancellationException error) {
                call.resolve(new JSObject().put("status", "cancelled"));
            } catch (Exception error) {
                if (cancelDownload.get() && error instanceof IOException)
                    call.resolve(new JSObject().put("status", "cancelled"));
                else call.reject(userMessage(error), errorCode(error));
            } finally {
                activeCall = null;
                cancelDownload.set(false);
            }
        });
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        cancelDownload.set(true);
        Call request = activeCall;
        if (request != null) request.cancel();
        call.resolve();
    }

    @PluginMethod
    public void installUpdate(PluginCall call) {
        worker.execute(() -> {
            try {
                AndroidUpdatePolicy.InstalledApp installed = installedApp == null ? getInstalledApp() : installedApp;
                AndroidUpdatePolicy.Manifest manifest = latestManifest == null ? readCandidate() : latestManifest;
                if (manifest == null) throw new IllegalStateException("Verifique novamente e baixe uma atualização antes de instalar.");
                validateCachedCandidate(manifest, installed);
                File file = verifiedApk == null ? cachedVerifiedApk(manifest, installed) : verifiedApk;
                if (file == null) throw new IllegalStateException("O APK validado não está mais disponível. Baixe a atualização novamente.");
                latestManifest = manifest;
                installedApp = installed;
                verifiedApk = file;
                validateDownloadedApk(file, manifest, installed);
                AndroidUpdatePolicy.InstallResult result = AndroidUpdatePolicy.requestInstaller(file, true,
                        new AndroidUpdatePolicy.InstallGate() {
                            @Override public boolean canInstall() {
                                return Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getContext().getPackageManager().canRequestPackageInstalls();
                            }
                            @Override public void requestPermission() {
                                Intent settings = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                                        ? new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()))
                                        : new Intent(android.provider.Settings.ACTION_SECURITY_SETTINGS);
                                settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                                getActivity().startActivity(settings);
                            }
                        }, apk -> {
                            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
                            Intent install = new Intent(Intent.ACTION_INSTALL_PACKAGE);
                            install.setDataAndType(uri, "application/vnd.android.package-archive");
                            install.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                            getActivity().startActivity(install);
                        });
                JSObject response = new JSObject();
                response.put("status", result == AndroidUpdatePolicy.InstallResult.PERMISSION_REQUIRED ? "permission_required" : "installer_opened");
                call.resolve(response);
            } catch (Exception error) {
                call.reject(userMessage(error), errorCode(error));
            }
        });
    }

    private volatile AndroidUpdatePolicy.Release lastRelease;

    private AndroidUpdatePolicy.Manifest fetchLatestManifest(AndroidUpdateHttp.Cancellation cancellation) throws Exception {
        byte[] releaseBytes;
        try (AndroidUpdateHttp.Response response = AndroidUpdateHttp.open(
                URI.create(AndroidUpdatePolicy.latestReleaseApiUrl()), this::openHttp, cancellation)) {
            releaseBytes = AndroidUpdateHttp.readLimited(response, 1024 * 1024, cancellation);
        }
        JSONObject releaseJson = new JSONObject(new String(releaseBytes, StandardCharsets.UTF_8));
        String tag = releaseJson.optString("tag_name", "");
        JSONArray assetsJson = releaseJson.optJSONArray("assets");
        AndroidUpdatePolicy.Asset manifestAsset = findAsset(assetsJson, AndroidUpdatePolicy.MANIFEST_NAME);
        AndroidUpdatePolicy.Asset apkAsset = findAsset(assetsJson, AndroidUpdatePolicy.APK_NAME);
        AndroidUpdatePolicy.Release release = new AndroidUpdatePolicy.Release(tag,
                releaseJson.optBoolean("draft", true), releaseJson.optBoolean("prerelease", true), manifestAsset, apkAsset);
        URI manifestUri = AndroidUpdatePolicy.validateInitialAssetUrl(manifestAsset == null ? "" : manifestAsset.browserDownloadUrl,
                tag, AndroidUpdatePolicy.MANIFEST_NAME);
        byte[] manifestBytes;
        try (AndroidUpdateHttp.Response response = AndroidUpdateHttp.open(manifestUri, this::openHttp, cancellation)) {
            if (response.contentLength >= 0 && response.contentLength != manifestAsset.size)
                throw new IOException("Release manifest size does not match.");
            manifestBytes = AndroidUpdateHttp.readLimited(response, AndroidUpdatePolicy.MAX_MANIFEST_BYTES, cancellation);
        }
        if (manifestBytes.length != manifestAsset.size)
            throw new IOException("Release manifest size does not match.");
        AndroidUpdatePolicy.Manifest manifest = parseManifest(new JSONObject(new String(manifestBytes, StandardCharsets.UTF_8)));
        lastRelease = release;
        return manifest;
    }

    private AndroidUpdateHttp.Response openHttp(URI uri, AndroidUpdateHttp.Cancellation cancellation) throws IOException {
        OkHttpClient client = new OkHttpClient.Builder()
                .followRedirects(false).followSslRedirects(false)
                .connectTimeout(10, java.util.concurrent.TimeUnit.SECONDS)
                .readTimeout(30, java.util.concurrent.TimeUnit.SECONDS)
                .callTimeout(2, java.util.concurrent.TimeUnit.MINUTES)
                .build();
        Request request = new Request.Builder().url(uri.toString())
                .header("User-Agent", "OurHome-Android-Updater")
                .header("Accept", uri.getHost().equals("api.github.com") ? "application/vnd.github+json" : "application/octet-stream")
                .get().build();
        Call call = client.newCall(request);
        activeCall = call;
        if (cancellation != null && cancellation.isCancelled()) call.cancel();
        okhttp3.Response response;
        try { response = call.execute(); }
        catch (IOException error) {
            if (cancellation != null && cancellation.isCancelled()) throw new CancellationException("Update request cancelled.");
            throw error;
        }
        ResponseBody body = response.body();
        return new AndroidUpdateHttp.Response(response.code(), uri, response.header("Location"),
                body == null ? -1 : body.contentLength(), body == null ? null : body.byteStream(), response);
    }

    private AndroidUpdatePolicy.Asset findAsset(JSONArray assets, String name) throws Exception {
        AndroidUpdatePolicy.Asset found = null;
        if (assets == null) return null;
        for (int index = 0; index < assets.length(); index++) {
            JSONObject asset = assets.getJSONObject(index);
            if (!name.equals(asset.optString("name"))) continue;
            if (found != null) throw new IllegalArgumentException("Duplicate release asset.");
            found = new AndroidUpdatePolicy.Asset(name, asset.optString("browser_download_url", ""), asset.optLong("size", -1));
        }
        return found;
    }

    private AndroidUpdatePolicy.Manifest parseManifest(JSONObject json) throws Exception {
        JSONObject asset = json.getJSONObject("asset");
        return new AndroidUpdatePolicy.Manifest(
                json.getInt("schemaVersion"), json.getString("packageName"), json.getString("versionName"), json.getLong("versionCode"),
                json.getInt("minSdk"), json.getInt("targetSdk"), json.isNull("maxSdk") ? null : json.getInt("maxSdk"),
                stringSet(json.getJSONArray("abis")), stringSet(json.getJSONArray("signerSha256")),
                asset.getString("name"), asset.getLong("size"), asset.getString("sha256"));
    }

    private void persistCandidate(AndroidUpdatePolicy.Manifest manifest) throws Exception {
        JSONObject asset = new JSONObject()
                .put("name", manifest.assetName).put("size", manifest.assetSize).put("sha256", manifest.assetSha256);
        JSONObject json = new JSONObject()
                .put("schemaVersion", manifest.schemaVersion).put("packageName", manifest.packageName)
                .put("versionName", manifest.versionName).put("versionCode", manifest.versionCode)
                .put("minSdk", manifest.minSdk).put("targetSdk", manifest.targetSdk)
                .put("maxSdk", manifest.maxSdk == null ? JSONObject.NULL : manifest.maxSdk)
                .put("abis", new JSONArray(manifest.abis)).put("signerSha256", new JSONArray(manifest.signerSha256))
                .put("asset", asset);
        getContext().getSharedPreferences(UPDATE_PREFS, 0).edit().putString(CANDIDATE_KEY, json.toString()).apply();
    }

    private AndroidUpdatePolicy.Manifest readCandidate() {
        String saved = getContext().getSharedPreferences(UPDATE_PREFS, 0).getString(CANDIDATE_KEY, null);
        if (saved == null) return null;
        try { return parseManifest(new JSONObject(saved)); }
        catch (Exception ignored) { clearCandidate(); return null; }
    }

    private void clearCandidate() {
        getContext().getSharedPreferences(UPDATE_PREFS, 0).edit().remove(CANDIDATE_KEY).apply();
    }

    private void validateCachedCandidate(AndroidUpdatePolicy.Manifest manifest,
                                         AndroidUpdatePolicy.InstalledApp installed) throws Exception {
        if (manifest.schemaVersion != 1 || !AndroidUpdatePolicy.PACKAGE_NAME.equals(manifest.packageName)
                || !AndroidUpdatePolicy.isStableVersion(manifest.versionName)
                || manifest.versionCode != AndroidUpdatePolicy.versionCodeFor(manifest.versionName)
                || !AndroidUpdatePolicy.APK_NAME.equals(manifest.assetName)
                || manifest.assetSize <= 0 || manifest.assetSize > AndroidUpdatePolicy.MAX_APK_BYTES
                || !AndroidUpdatePolicy.isSha256(manifest.assetSha256)
                || manifest.minSdk > Build.VERSION.SDK_INT || manifest.maxSdk != null
                || manifest.targetSdk < manifest.minSdk || manifest.signerSha256.isEmpty()
                || !installed.signerSha256.equals(manifest.signerSha256)
                || manifest.versionCode <= installed.versionCode
                || AndroidUpdatePolicy.compareSemVer(manifest.versionName, installed.versionName) <= 0
                || (!manifest.abis.isEmpty() && Collections.disjoint(manifest.abis, supportedAbis())))
            throw new IllegalStateException("A atualização salva não é compatível com esta instalação.");
    }

    private Set<String> stringSet(JSONArray array) throws Exception {
        Set<String> values = new HashSet<>();
        for (int index = 0; index < array.length(); index++) {
            Object raw = array.get(index);
            if (!(raw instanceof String)) throw new IllegalArgumentException("Invalid string list in update metadata.");
            String value = (String) raw;
            if (!values.add(value)) throw new IllegalArgumentException("Duplicate value in update metadata.");
        }
        return values;
    }

    private AndroidUpdatePolicy.InstalledApp getInstalledApp() throws Exception {
        PackageManager manager = getContext().getPackageManager();
        PackageInfo info = packageInfo(manager, getContext().getPackageName());
        long versionCode = Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
        return new AndroidUpdatePolicy.InstalledApp(getContext().getPackageName(), info.versionName, versionCode, signerHashes(info));
    }

    private PackageInfo packageInfo(PackageManager manager, String packageName) throws Exception {
        @SuppressWarnings("deprecation") int flags = Build.VERSION.SDK_INT >= 28
                ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        @SuppressWarnings("deprecation") PackageInfo info = manager.getPackageInfo(packageName, flags);
        return info;
    }

    private Set<String> signerHashes(PackageInfo info) throws Exception {
        android.content.pm.Signature[] signatures;
        if (Build.VERSION.SDK_INT >= 28 && info.signingInfo != null)
            signatures = info.signingInfo.getApkContentsSigners();
        else signatures = info.signatures;
        if (signatures == null || signatures.length == 0) return Collections.emptySet();
        Set<String> result = new HashSet<>();
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        for (android.content.pm.Signature signature : signatures)
            result.add(AndroidUpdatePolicy.toHex(digest.digest(signature.toByteArray())));
        return result;
    }

    private Set<String> supportedAbis() {
        Set<String> result = new HashSet<>();
        Collections.addAll(result, Build.SUPPORTED_ABIS);
        return result;
    }

    private JSObject updateResult(AndroidUpdatePolicy.Decision decision, AndroidUpdatePolicy.InstalledApp installed,
                                  AndroidUpdatePolicy.Manifest manifest, boolean downloaded) {
        JSObject result = new JSObject();
        String status = decision == AndroidUpdatePolicy.Decision.AVAILABLE ? "available"
                : decision == AndroidUpdatePolicy.Decision.SIGNER_MISMATCH ? "signature_mismatch" : "up_to_date";
        result.put("status", status);
        result.put("currentVersion", installed.versionName);
        result.put("currentVersionCode", installed.versionCode);
        result.put("latestVersion", manifest.versionName);
        result.put("latestVersionCode", manifest.versionCode);
        result.put("downloaded", downloaded);
        if (decision == AndroidUpdatePolicy.Decision.SIGNER_MISMATCH)
            result.put("message", "Esta instalação usa uma assinatura diferente das versões públicas. Instale uma versão release compatível manualmente.");
        else if (decision == AndroidUpdatePolicy.Decision.UP_TO_DATE)
            result.put("message", "Você já está usando a versão estável mais recente.");
        else result.put("message", "A versão " + manifest.versionName + " está disponível.");
        return result;
    }

    private File cachedVerifiedApk(AndroidUpdatePolicy.Manifest manifest, AndroidUpdatePolicy.InstalledApp installed) {
        File file = new File(new File(getContext().getFilesDir(), "updates"), "ourhome-update-" + manifest.versionCode + ".apk");
        if (!file.isFile() || file.length() != manifest.assetSize) return null;
        try { validateDownloadedApk(file, manifest, installed); return file; }
        catch (Exception ignored) { file.delete(); return null; }
    }

    private void cleanupUpdateFiles(File keep) {
        File directory = new File(getContext().getFilesDir(), "updates");
        File[] files = directory.listFiles();
        if (files == null) return;
        for (File file : files) {
            if (!file.getName().startsWith("ourhome-update-") || file.equals(keep)) continue;
            if (file.getName().endsWith(".apk") || file.getName().endsWith(".apk.part")) file.delete();
        }
    }

    private void validateDownloadedApk(File file, AndroidUpdatePolicy.Manifest manifest,
                                       AndroidUpdatePolicy.InstalledApp installed) throws Exception {
        if (file == null || !file.isFile() || file.length() != manifest.assetSize || !sha256(file).equals(manifest.assetSha256))
            throw new IOException("Downloaded APK failed integrity validation.");
        PackageInfo archive = archivePackageInfo(getContext().getPackageManager(), file.getAbsolutePath());
        if (!AndroidUpdatePolicy.PACKAGE_NAME.equals(archive.packageName)
                || !manifest.versionName.equals(archive.versionName)
                || (Build.VERSION.SDK_INT >= 28 ? archive.getLongVersionCode() : archive.versionCode) != manifest.versionCode)
            throw new IOException("Downloaded APK package or version does not match.");
        ApplicationInfo app = archive.applicationInfo;
        if (app == null || app.minSdkVersion != manifest.minSdk || app.targetSdkVersion != manifest.targetSdk || manifest.maxSdk != null)
            throw new IOException("Downloaded APK Android SDK metadata does not match.");
        if (!manifest.abis.equals(apkAbis(file))) throw new IOException("Downloaded APK architecture metadata does not match.");
        Set<String> apkSigners = signerHashes(archive);
        if (!installed.signerSha256.equals(apkSigners) || !manifest.signerSha256.equals(apkSigners))
            throw new IOException("Downloaded APK signing certificate does not match this installation.");
    }

    private Set<String> apkAbis(File file) throws IOException {
        Set<String> values = new HashSet<>();
        try (ZipFile archive = new ZipFile(file)) {
            Enumeration<? extends ZipEntry> entries = archive.entries();
            while (entries.hasMoreElements()) {
                String name = entries.nextElement().getName();
                if (!name.startsWith("lib/")) continue;
                int secondSlash = name.indexOf('/', 4);
                if (secondSlash <= 4 || secondSlash == name.length() - 1) continue;
                String abi = name.substring(4, secondSlash);
                if (abi.matches("[A-Za-z0-9_-]+") && name.endsWith(".so")) values.add(abi);
            }
        }
        return values;
    }

    private PackageInfo archivePackageInfo(PackageManager manager, String apkPath) throws Exception {
        @SuppressWarnings("deprecation") int flags = Build.VERSION.SDK_INT >= 28
                ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        @SuppressWarnings("deprecation") PackageInfo info = manager.getPackageArchiveInfo(apkPath, flags);
        if (info == null) throw new IOException("Downloaded APK could not be inspected.");
        return info;
    }

    private String sha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (java.io.InputStream input = new java.io.FileInputStream(file)) {
            byte[] buffer = new byte[32 * 1024];
            int read;
            while ((read = input.read(buffer)) != -1) digest.update(buffer, 0, read);
        }
        return AndroidUpdatePolicy.toHex(digest.digest());
    }

    private String errorCode(Exception error) {
        if (error instanceof CancellationException) return "cancelled";
        if (error instanceof IOException) return "update_network_or_integrity_error";
        return "update_metadata_error";
    }

    private String userMessage(Exception error) {
        if (error instanceof CancellationException) return "O download da atualização foi cancelado.";
        if (error instanceof IllegalStateException && error.getMessage() != null) return error.getMessage();
        if (error instanceof IOException) return "Não foi possível concluir a atualização. Confira a internet e tente novamente.";
        return "Não foi possível validar a atualização mais recente. Tente novamente mais tarde.";
    }
}
