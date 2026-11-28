package com.ourhome.household;

import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;

/** Redirect-limited HTTPS fetcher with an injectable transport for local JVM tests. */
final class AndroidUpdateHttp {
    interface Cancellation { boolean isCancelled(); }
    interface Transport { Response open(URI uri, Cancellation cancellation) throws IOException; }

    static final class Response implements Closeable {
        final int status;
        final URI uri;
        final String location;
        final long contentLength;
        final InputStream body;
        final Closeable owner;
        Response(int status, URI uri, String location, long contentLength, InputStream body, Closeable owner) {
            this.status = status; this.uri = uri; this.location = location;
            this.contentLength = contentLength; this.body = body; this.owner = owner;
        }
        @Override public void close() throws IOException { if (owner != null) owner.close(); else if (body != null) body.close(); }
    }

    private AndroidUpdateHttp() {}

    static Response open(URI initial, Transport transport, Cancellation cancellation) throws IOException {
        URI current = initial;
        for (int redirects = 0; redirects <= AndroidUpdatePolicy.MAX_REDIRECTS; redirects++) {
            if (cancellation != null && cancellation.isCancelled()) throw new java.util.concurrent.CancellationException("Update request cancelled.");
            Response response = transport.open(current, cancellation);
            if (response == null) throw new IOException("Empty update response.");
            if (isRedirect(response.status)) {
                try {
                    if (redirects == AndroidUpdatePolicy.MAX_REDIRECTS) throw new IOException("Too many update redirects.");
                    current = AndroidUpdatePolicy.validateRedirect(current, response.location);
                } catch (IllegalArgumentException error) {
                    throw new IOException("Untrusted update redirect.", error);
                } finally {
                    response.close();
                }
                continue;
            }
            if (response.status < 200 || response.status >= 300) {
                response.close();
                throw new IOException("Update server returned an error.");
            }
            return response;
        }
        throw new IOException("Too many update redirects.");
    }

    static byte[] readLimited(Response response, long maxBytes, Cancellation cancellation) throws IOException {
        try (Response closeable = response; InputStream input = response.body; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            if (input == null) throw new IOException("Update response has no body.");
            if (response.contentLength > maxBytes) throw new IOException("Update response is too large.");
            byte[] buffer = new byte[8192];
            long size = 0;
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (cancellation != null && cancellation.isCancelled()) throw new java.util.concurrent.CancellationException("Update request cancelled.");
                size += count;
                if (size > maxBytes) throw new IOException("Update response is too large.");
                output.write(buffer, 0, count);
            }
            return output.toByteArray();
        }
    }

    private static boolean isRedirect(int status) { return status == 301 || status == 302 || status == 303 || status == 307 || status == 308; }
}
