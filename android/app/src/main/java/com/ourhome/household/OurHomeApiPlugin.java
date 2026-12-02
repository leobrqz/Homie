package com.ourhome.household;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.JSArray;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.IOException;
import java.net.URL;
import java.net.DatagramSocket;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Iterator;
import java.util.concurrent.TimeUnit;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okio.ByteString;

@CapacitorPlugin(name = "OurHomeApi")
public class OurHomeApiPlugin extends Plugin {
    private static final String KEY_ALIAS = "ourhome.mobile.connection.v1";
    private static final String PREFERENCE_FILE = "ourhome_secure";
    private static final String CONNECTION_KEY = "encrypted_connection";
    private volatile DatagramSocket discoverySocket;
    private volatile boolean discoveryRunning;
    private volatile boolean discoveryCancelled;

    @PluginMethod
    public synchronized void discoverComputers(PluginCall call) {
        if (discoveryRunning) {
            call.reject("A busca por computadores já está em andamento.", "discovery_busy");
            return;
        }
        discoveryRunning = true;
        discoveryCancelled = false;
        new Thread(() -> {
            DatagramSocket socket = null;
            try {
                socket = new DatagramSocket();
                socket.setBroadcast(true);
                synchronized (OurHomeApiPlugin.this) {
                    discoverySocket = socket;
                }
                if (discoveryCancelled) socket.close();
                java.util.List<MobileDiscoveryClient.Host> hosts = MobileDiscoveryClient.discover(socket);
                JSArray result = new JSArray();
                for (MobileDiscoveryClient.Host host : hosts) {
                    result.put(new JSObject()
                            .put("address", host.address)
                            .put("port", host.port)
                            .put("name", host.name));
                }
                JSObject response = new JSObject();
                response.put("hosts", result);
                call.resolve(response);
            } catch (Exception error) {
                if (socket != null && socket.isClosed()) {
                    JSObject response = new JSObject();
                    response.put("hosts", new JSArray());
                    call.resolve(response);
                }
                else call.reject("Não foi possível buscar computadores nesta rede.", "discovery_failed", error);
            } finally {
                if (socket != null) socket.close();
                synchronized (OurHomeApiPlugin.this) {
                    if (discoverySocket == socket) discoverySocket = null;
                    discoveryRunning = false;
                }
            }
        }, "OurHome-Discovery").start();
    }

    @PluginMethod
    public synchronized void cancelDiscovery(PluginCall call) {
        discoveryCancelled = true;
        DatagramSocket socket = discoverySocket;
        if (socket != null) socket.close();
        call.resolve();
    }

    @PluginMethod
    public void pair(PluginCall call) {
        JSObject payload = call.getObject("payload");
        String baseUrl = payload == null ? "" : payload.optString("baseUrl", "");
        String code = payload == null ? "" : payload.optString("code", "");
        String fingerprint = payload == null ? "" : payload.optString("certificateSha256", "").toLowerCase();
        String suggestedLabel = payload == null ? "OurHome" : payload.optString("suggestedDeviceLabel", "OurHome");
        String deviceLabel = call.getString("deviceLabel", suggestedLabel).trim();
        if (deviceLabel.isEmpty()) deviceLabel = suggestedLabel;
        if (!isPrivateHttpsUrl(baseUrl) || !fingerprint.matches("^[0-9a-f]{64}$") || code.isEmpty()) {
            call.reject("QR de pareamento inválido.", "invalid_pairing");
            return;
        }
        final String label = deviceLabel;
        new Thread(() -> {
            try {
                JSONObject bodyJson = new JSONObject().put("code", code).put("deviceLabel", label);
                RequestBody body = RequestBody.create(bodyJson.toString(), MediaType.get("application/json; charset=utf-8"));
                Request request = new Request.Builder().url(baseUrl + "/api/mobile/pair").post(body).build();
                try (okhttp3.Response response = secureClient(fingerprint).newCall(request).execute()) {
                    String responseText = response.body() == null ? "" : response.body().string();
                    if (!response.isSuccessful()) {
                        String message = response.code() == 401
                                ? "QR expirado ou já utilizado. Gere outro pelo computador."
                                : "Não foi possível parear este aparelho.";
                        call.reject(message, "pairing_failed");
                        return;
                    }
                    JSONObject paired = new JSONObject(responseText);
                    JSONObject connection = new JSONObject()
                            .put("baseUrl", baseUrl.replaceAll("/$", ""))
                            .put("token", paired.getString("token"))
                            .put("certificateSha256", fingerprint);
                    persistConnection(connection.toString());
                    JSObject result = new JSObject();
                    result.put("deviceId", paired.getString("deviceId"));
                    result.put("pairedAt", paired.optString("pairedAt"));
                    call.resolve(result);
                }
            } catch (Exception error) {
                call.reject("Não foi possível acessar o computador pela rede local.", "pairing_unavailable", error);
            }
        }, "OurHome-Pairing").start();
    }

    @PluginMethod
    public void request(PluginCall call) {
        String path = call.getString("path", "");
        if (!path.startsWith("/api/") || path.startsWith("//")) {
            call.reject("Caminho de API inválido.", "invalid_path");
            return;
        }
        new Thread(() -> {
            try {
                JSONObject connection = readConnection();
                if (connection == null) throw new IOException("O aparelho não está pareado.");
                String baseUrl = connection.getString("baseUrl");
                String fingerprint = connection.getString("certificateSha256");
                String token = connection.getString("token");
                String method = call.getString("method", "GET").toUpperCase();
                String contentType = call.getString("contentType", "application/json; charset=utf-8");
                String requestBase64 = call.getString("bodyBase64");
                String requestText = call.getString("body");
                byte[] requestBytes = requestBase64 != null
                        ? Base64.decode(requestBase64, Base64.NO_WRAP)
                        : requestText == null ? null : requestText.getBytes(StandardCharsets.UTF_8);
                MediaType mediaType = MediaType.parse(contentType);
                Request.Builder builder = new Request.Builder().url(baseUrl + path)
                        .header("Authorization", "Bearer " + token)
                        .header("Accept", "application/json");
                JSObject headers = call.getObject("headers");
                if (headers != null) {
                    Iterator<String> names = headers.keys();
                    while (names.hasNext()) {
                        String name = names.next();
                        if (!name.equalsIgnoreCase("authorization")) builder.header(name, headers.optString(name));
                    }
                }
                RequestBody body = requestBytes == null ? null : RequestBody.create(requestBytes, mediaType);
                if (method.equals("GET") || method.equals("HEAD")) builder.method(method, null);
                else builder.method(method, body == null ? RequestBody.create(new byte[0], mediaType) : body);
                boolean longChatTurn = method.equals("POST") && path.matches("/api/ai/chats/[^/]+/messages");
                OkHttpClient client = longChatTurn ? secureClient(fingerprint, 300, 60) : secureClient(fingerprint);
                try (okhttp3.Response response = client.newCall(builder.build()).execute()) {
                    byte[] bytes = response.body() == null ? new byte[0] : response.body().bytes();
                    JSObject result = new JSObject();
                    result.put("status", response.code());
                    result.put("contentType", response.header("Content-Type", ""));
                    if (call.getBoolean("responseBase64", false)) {
                        result.put("bodyBase64", Base64.encodeToString(bytes, Base64.NO_WRAP));
                    } else {
                        result.put("body", new String(bytes, StandardCharsets.UTF_8));
                    }
                    call.resolve(result);
                }
            } catch (Exception error) {
                call.reject("Não foi possível acessar o computador pela rede local. Confira se ele e o servidor estão ligados.", "network_unavailable", error);
            }
        }, "OurHome-Api").start();
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        getContext().getSharedPreferences(PREFERENCE_FILE, 0).edit().remove(CONNECTION_KEY).apply();
        call.resolve();
    }

    @PluginMethod
    public void connectionStatus(PluginCall call) {
        new Thread(() -> {
            try {
                JSONObject connection = readConnection();
                JSObject result = new JSObject();
                if (connection == null) {
                    MobileConnectionSnapshot state = MobileConnectionSnapshot.unpaired();
                    result.put("paired", state.paired);
                    result.put("online", state.online);
                    result.put("authorized", state.authorized);
                    call.resolve(result);
                    return;
                }
                String baseUrl = connection.getString("baseUrl");
                String fingerprint = connection.getString("certificateSha256");
                String token = connection.getString("token");
                Request request = new Request.Builder().url(baseUrl + "/api/local-context")
                        .header("Authorization", "Bearer " + token)
                        .header("Accept", "application/json")
                        .get().build();
                try (okhttp3.Response response = secureClient(fingerprint).newCall(request).execute()) {
                    JSObject state = new JSObject();
                    MobileConnectionSnapshot snapshot = MobileConnectionSnapshot.fromHttpStatus(response.code());
                    state.put("paired", snapshot.paired);
                    state.put("online", snapshot.online);
                    state.put("authorized", snapshot.authorized);
                    call.resolve(state);
                }
            } catch (Exception error) {
                JSObject state = new JSObject();
                MobileConnectionSnapshot snapshot = MobileConnectionSnapshot.offline();
                state.put("paired", snapshot.paired);
                state.put("online", snapshot.online);
                state.put("authorized", snapshot.authorized);
                call.resolve(state);
            }
        }, "OurHome-Status").start();
    }

    private OkHttpClient secureClient(String fingerprint) throws Exception {
        return secureClient(fingerprint, 30);
    }

    private OkHttpClient secureClient(String fingerprint, long readTimeoutSeconds) throws Exception {
        return secureClient(fingerprint, readTimeoutSeconds, 30);
    }

    private OkHttpClient secureClient(String fingerprint, long readTimeoutSeconds, long writeTimeoutSeconds) throws Exception {
        byte[] expected = ByteString.decodeHex(fingerprint).toByteArray();
        X509TrustManager trustManager = new X509TrustManager() {
            @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
            @Override public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                throw new CertificateException("Client certificates are not accepted");
            }
            @Override public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                if (chain == null || chain.length == 0) throw new CertificateException("Missing server certificate");
                X509Certificate certificate = chain[0];
                certificate.checkValidity();
                try {
                    byte[] actual = MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded());
                    if (!MessageDigest.isEqual(expected, actual)) throw new CertificateException("Certificate pin mismatch");
                } catch (CertificateException error) {
                    throw error;
                } catch (Exception error) {
                    throw new CertificateException("Could not validate server certificate", error);
                }
            }
        };
        SSLContext sslContext = SSLContext.getInstance("TLS");
        sslContext.init(null, new TrustManager[]{trustManager}, new SecureRandom());
        return new OkHttpClient.Builder()
                .sslSocketFactory(sslContext.getSocketFactory(), trustManager)
                .connectTimeout(8, TimeUnit.SECONDS)
                .readTimeout(readTimeoutSeconds, TimeUnit.SECONDS)
                .writeTimeout(writeTimeoutSeconds, TimeUnit.SECONDS)
                .build();
    }

    /**
     * Pairing accepts only the literal IPv4 address advertised by the PC.
     * Tailscale uses the RFC 6598 shared range 100.64.0.0/10; accepting that
     * range explicitly keeps tailnet pairing available without falling back to
     * DNS resolution or permitting arbitrary hosts.
     */
    static boolean isPrivateHttpsUrl(String value) {
        try {
            URL url = new URL(value);
            if (!"https".equals(url.getProtocol()) || !url.getPath().isEmpty() || url.getQuery() != null
                    || url.getRef() != null || url.getUserInfo() != null || url.getPort() != 3032) return false;
            String host = url.getHost();
            if (!host.matches("(?:[0-9]{1,3}\\.){3}[0-9]{1,3}")) return false;
            String[] octets = host.split("\\.", -1);
            int[] address = new int[4];
            for (int index = 0; index < octets.length; index++) {
                if ((octets[index].length() > 1 && octets[index].startsWith("0"))) return false;
                address[index] = Integer.parseInt(octets[index]);
                if (address[index] > 255) return false;
            }
            int first = address[0];
            int second = address[1];
            return first == 10 || (first == 192 && second == 168) || (first == 172 && second >= 16 && second <= 31)
                    || (first == 100 && second >= 64 && second <= 127);
        } catch (Exception ignored) {
            return false;
        }
    }

    private void persistConnection(String value) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
        byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
        byte[] combined = new byte[cipher.getIV().length + encrypted.length];
        System.arraycopy(cipher.getIV(), 0, combined, 0, cipher.getIV().length);
        System.arraycopy(encrypted, 0, combined, cipher.getIV().length, encrypted.length);
        getContext().getSharedPreferences(PREFERENCE_FILE, 0).edit()
                .putString(CONNECTION_KEY, Base64.encodeToString(combined, Base64.NO_WRAP))
                .apply();
    }

    private JSONObject readConnection() throws Exception {
        String value = getContext().getSharedPreferences(PREFERENCE_FILE, 0).getString(CONNECTION_KEY, null);
        if (value == null) return null;
        byte[] combined = Base64.decode(value, Base64.NO_WRAP);
        if (combined.length <= 12) throw new IOException("Stored connection data is invalid");
        byte[] iv = new byte[12];
        byte[] encrypted = new byte[combined.length - 12];
        System.arraycopy(combined, 0, iv, 0, 12);
        System.arraycopy(combined, 12, encrypted, 0, encrypted.length);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(128, iv));
        return new JSONObject(new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8));
    }

    private SecretKey getOrCreateKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        java.security.Key existing = keyStore.getKey(KEY_ALIAS, null);
        if (existing instanceof SecretKey) return (SecretKey) existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build());
        return generator.generateKey();
    }
}
