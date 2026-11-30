package com.ourhome.household;

import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/** LAN-only, unauthenticated host hints. These results never establish trust. */
final class MobileDiscoveryClient {
    static final int DISCOVERY_PORT = 3033;
    static final int API_PORT = 3032;
    static final int MAX_PACKET_BYTES = 256;
    static final long SCAN_WINDOW_MS = 1500;
    private static final long RETRY_INTERVAL_MS = 500;
    private static final Pattern NONCE_PATTERN = Pattern.compile("^[A-Za-z0-9_-]{22}$");
    private static final char[] BASE64_URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_".toCharArray();
    private static final SecureRandom RANDOM = new SecureRandom();

    private MobileDiscoveryClient() { }

    static String newNonce() {
        byte[] bytes = new byte[16];
        RANDOM.nextBytes(bytes);
        StringBuilder encoded = new StringBuilder(22);
        int accumulator = 0;
        int bits = 0;
        for (byte value : bytes) {
            accumulator = (accumulator << 8) | (value & 0xff);
            bits += 8;
            while (bits >= 6) {
                bits -= 6;
                encoded.append(BASE64_URL[(accumulator >> bits) & 0x3f]);
            }
        }
        if (bits > 0) encoded.append(BASE64_URL[(accumulator << (6 - bits)) & 0x3f]);
        return encoded.toString();
    }

    static byte[] queryBytes(String nonce) throws Exception {
        if (!isNonce(nonce)) throw new IllegalArgumentException("Invalid discovery nonce");
        JSONObject query = new JSONObject()
                .put("type", "ourhome-mobile-discover")
                .put("version", 1)
                .put("nonce", nonce);
        return query.toString().getBytes(StandardCharsets.UTF_8);
    }

    static List<Host> discover(DatagramSocket socket) throws IOException {
        final String nonce;
        try {
            nonce = newNonce();
        } catch (Exception error) {
            throw new IOException("Could not create discovery nonce", error);
        }
        byte[] query;
        try {
            query = queryBytes(nonce);
        } catch (Exception error) {
            throw new IOException("Could not encode discovery request", error);
        }
        long started = System.nanoTime();
        long deadline = started + SCAN_WINDOW_MS * 1_000_000L;
        long nextSend = started;
        Map<String, Host> hosts = new LinkedHashMap<>();
        Map<String, InetAddress> destinations = broadcastDestinations();
        byte[] receiveBuffer = new byte[MAX_PACKET_BYTES + 1];

        while (!socket.isClosed()) {
            long now = System.nanoTime();
            if (now >= deadline) break;
            if (now >= nextSend) {
                for (InetAddress destination : destinations.values()) {
                    DatagramPacket request = new DatagramPacket(query, query.length, destination, DISCOVERY_PORT);
                    socket.send(request);
                }
                nextSend += RETRY_INTERVAL_MS * 1_000_000L;
            }
            long untilDeadline = deadline - System.nanoTime();
            long untilRetry = Math.max(1L, nextSend - System.nanoTime());
            socket.setSoTimeout((int) Math.max(1L, Math.min(untilDeadline, untilRetry) / 1_000_000L));
            DatagramPacket response = new DatagramPacket(receiveBuffer, receiveBuffer.length);
            try {
                socket.receive(response);
            } catch (java.net.SocketTimeoutException ignored) {
                continue;
            } catch (IOException error) {
                if (socket.isClosed()) break;
                throw error;
            }
            if (response.getLength() > MAX_PACKET_BYTES || !(response.getAddress() instanceof Inet4Address)
                    || response.getPort() != DISCOVERY_PORT) continue;
            String json = new String(response.getData(), response.getOffset(), response.getLength(), StandardCharsets.UTF_8);
            Host host = parseResponse(json, nonce, response.getAddress().getHostAddress(), response.getPort());
            if (host != null) hosts.putIfAbsent(host.address, host);
        }
        return new ArrayList<>(hosts.values());
    }

    private static Map<String, InetAddress> broadcastDestinations() {
        Map<String, InetAddress> destinations = new LinkedHashMap<>();
        try {
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            if (interfaces == null) return destinations;
            while (interfaces.hasMoreElements()) {
                NetworkInterface networkInterface = interfaces.nextElement();
                if (!networkInterface.isUp() || networkInterface.isLoopback() || networkInterface.isVirtual()) continue;
                for (InterfaceAddress interfaceAddress : networkInterface.getInterfaceAddresses()) {
                    InetAddress localAddress = interfaceAddress.getAddress();
                    InetAddress broadcast = interfaceAddress.getBroadcast();
                    if (localAddress instanceof Inet4Address && broadcast instanceof Inet4Address
                            && isPrivateIpv4(localAddress.getHostAddress()) && isPrivateIpv4(broadcast.getHostAddress())) {
                        destinations.putIfAbsent(broadcast.getHostAddress(), broadcast);
                    }
                }
            }
        } catch (Exception ignored) {
            // A discovery attempt without a readable LAN interface simply returns no candidates.
        }
        return destinations;
    }

    static Host parseResponse(String json, String expectedNonce, String originAddress, int originPort) {
        try {
            if (json == null || json.getBytes(StandardCharsets.UTF_8).length > MAX_PACKET_BYTES
                    || !isNonce(expectedNonce) || originPort != DISCOVERY_PORT || !isPrivateIpv4(originAddress)) return null;
            JSONTokener tokener = new JSONTokener(json);
            Object value = tokener.nextValue();
            if (!(value instanceof JSONObject) || tokener.nextClean() != 0) return null;
            JSONObject payload = (JSONObject) value;
            if (payload.length() != 6
                    || !"ourhome-mobile-host".equals(payload.optString("type"))
                    || !(payload.get("version") instanceof Integer) || payload.getInt("version") != 1
                    || !expectedNonce.equals(payload.optString("nonce"))) return null;
            Object addressValue = payload.get("address");
            Object portValue = payload.get("port");
            Object nameValue = payload.get("name");
            if (!(addressValue instanceof String) || !(portValue instanceof Integer) || !(nameValue instanceof String)) return null;
            String address = (String) addressValue;
            String name = (String) nameValue;
            if (!isPrivateIpv4(address) || !address.equals(originAddress) || ((Integer) portValue) != API_PORT
                    || name.codePointCount(0, name.length()) > 64 || name.trim().isEmpty()) return null;
            for (int index = 0; index < name.length(); index++) {
                if (Character.isISOControl(name.charAt(index))) return null;
            }
            return new Host(address, API_PORT, name);
        } catch (Exception ignored) {
            return null;
        }
    }

    static boolean isPrivateIpv4(String value) {
        if (value == null || !value.matches("(?:[0-9]{1,3}\\.){3}[0-9]{1,3}")) return false;
        String[] parts = value.split("\\.", -1);
        int[] octets = new int[4];
        try {
            for (int index = 0; index < 4; index++) {
                if (parts[index].length() > 1 && parts[index].startsWith("0")) return false;
                octets[index] = Integer.parseInt(parts[index]);
                if (octets[index] > 255) return false;
            }
        } catch (NumberFormatException ignored) {
            return false;
        }
        return octets[0] == 10 || (octets[0] == 172 && octets[1] >= 16 && octets[1] <= 31)
                || (octets[0] == 192 && octets[1] == 168);
    }

    private static boolean isNonce(String nonce) {
        if (nonce == null || !NONCE_PATTERN.matcher(nonce).matches()) return false;
        return nonce.charAt(21) == 'A' || nonce.charAt(21) == 'Q' || nonce.charAt(21) == 'g' || nonce.charAt(21) == 'w';
    }

    static final class Host {
        final String address;
        final int port;
        final String name;

        Host(String address, int port, String name) {
            this.address = address;
            this.port = port;
            this.name = name;
        }
    }
}
