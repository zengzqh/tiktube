package com.liteview.app;

import android.content.Context;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;

/**
 * Android 6.0 (API 23) TLS & Root CA 兼容层：
 *  - 合并系统信任库与随包内置的现代 Mozilla Root CA (assets/cacerts.pem，含 ISRG Root X1/X2、DigiCert G2/G3、GlobalSign R6 等)
 *  - 确保所有 SSLSocket 显式启用 TLSv1.2 / TLSv1.3，修复旧版 Android 系统因根证书过期导致国内/国际 CDN 与 API 握手失败的问题
 *  - 仍执行完整 X.509 证书链与主机名校验，绝不盲目信任任意自签证书
 */
final class TlsCompat {

    private static volatile boolean initialized = false;
    private static volatile SSLSocketFactory compatSocketFactory = null;
    private static volatile X509TrustManager compatTrustManager = null;

    private TlsCompat() {
    }

    static synchronized void init(Context ctx) {
        if (initialized && compatSocketFactory != null) return;
        try {
            X509TrustManager sysTm = findX509TrustManager(null);
            X509TrustManager bundledTm = loadBundledTrustManager(ctx);
            X509TrustManager composite = buildCompositeTrustManager(sysTm, bundledTm);
            compatTrustManager = composite;

            SSLContext sslCtx = SSLContext.getInstance("TLS");
            sslCtx.init(null, new TrustManager[]{composite}, null);
            compatSocketFactory = new TlsEnabledSocketFactory(sslCtx.getSocketFactory());
            HttpsURLConnection.setDefaultSSLSocketFactory(compatSocketFactory);
            initialized = true;
        } catch (Exception ignored) {
            // 若极少数定制 ROM 初始化失败，仍保持系统默认 SSLSocketFactory 兜底
        }
    }

    static SSLSocketFactory getSocketFactory() {
        SSLSocketFactory f = compatSocketFactory;
        return f != null ? f : (SSLSocketFactory) SSLSocketFactory.getDefault();
    }

    static X509TrustManager getTrustManager() {
        return compatTrustManager;
    }

    static void apply(HttpURLConnection conn) {
        if (conn instanceof HttpsURLConnection) {
            apply((HttpsURLConnection) conn);
        }
    }

    static void apply(HttpsURLConnection conn) {
        if (conn == null) return;
        SSLSocketFactory f = compatSocketFactory;
        if (f != null) {
            conn.setSSLSocketFactory(f);
        }
    }

    private static X509TrustManager findX509TrustManager(KeyStore ks) {
        try {
            TrustManagerFactory tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            tmf.init(ks);
            for (TrustManager tm : tmf.getTrustManagers()) {
                if (tm instanceof X509TrustManager) {
                    return (X509TrustManager) tm;
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private static X509TrustManager loadBundledTrustManager(Context ctx) {
        if (ctx == null) return null;
        try (InputStream is = ctx.getAssets().open("cacerts.pem");
             BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.US_ASCII))) {
            CertificateFactory cf = CertificateFactory.getInstance("X.509");
            KeyStore ks = KeyStore.getInstance(KeyStore.getDefaultType());
            ks.load(null, null);

            StringBuilder pem = null;
            int idx = 0;
            String line;
            while ((line = br.readLine()) != null) {
                if (line.contains("-----BEGIN CERTIFICATE-----")) {
                    pem = new StringBuilder();
                    pem.append(line).append('\n');
                } else if (pem != null) {
                    pem.append(line).append('\n');
                    if (line.contains("-----END CERTIFICATE-----")) {
                        try {
                            byte[] raw = pem.toString().getBytes(StandardCharsets.US_ASCII);
                            Certificate cert = cf.generateCertificate(new ByteArrayInputStream(raw));
                            ks.setCertificateEntry("ca-" + (idx++), cert);
                        } catch (Exception ignored) {
                        }
                        pem = null;
                    }
                }
            }
            if (idx == 0) return null;
            return findX509TrustManager(ks);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static X509TrustManager buildCompositeTrustManager(final X509TrustManager sysTm, final X509TrustManager bundledTm) {
        final List<X509TrustManager> delegates = new ArrayList<>(2);
        if (sysTm != null) delegates.add(sysTm);
        if (bundledTm != null) delegates.add(bundledTm);

        final List<X509Certificate> issuers = new ArrayList<>();
        for (X509TrustManager tm : delegates) {
            try {
                X509Certificate[] arr = tm.getAcceptedIssuers();
                if (arr != null) Collections.addAll(issuers, arr);
            } catch (Exception ignored) {
            }
        }
        final X509Certificate[] mergedIssuers = issuers.toArray(new X509Certificate[0]);

        return new X509TrustManager() {
            @Override
            public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                CertificateException last = null;
                for (X509TrustManager tm : delegates) {
                    try {
                        tm.checkClientTrusted(chain, authType);
                        return;
                    } catch (CertificateException e) {
                        last = e;
                    }
                }
                if (last != null) throw last;
                throw new CertificateException("No trust manager available");
            }

            @Override
            public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                CertificateException last = null;
                for (X509TrustManager tm : delegates) {
                    try {
                        tm.checkServerTrusted(chain, authType);
                        return;
                    } catch (CertificateException e) {
                        last = e;
                    }
                }
                if (last != null) throw last;
                throw new CertificateException("No trust manager available");
            }

            @Override
            public X509Certificate[] getAcceptedIssuers() {
                return mergedIssuers;
            }
        };
    }

    private static final class TlsEnabledSocketFactory extends SSLSocketFactory {
        private final SSLSocketFactory delegate;

        TlsEnabledSocketFactory(SSLSocketFactory delegate) {
            this.delegate = delegate;
        }

        @Override
        public String[] getDefaultCipherSuites() {
            return delegate.getDefaultCipherSuites();
        }

        @Override
        public String[] getSupportedCipherSuites() {
            return delegate.getSupportedCipherSuites();
        }

        @Override
        public Socket createSocket(Socket s, String host, int port, boolean autoClose) throws java.io.IOException {
            return patch(delegate.createSocket(s, host, port, autoClose));
        }

        @Override
        public Socket createSocket(String host, int port) throws java.io.IOException {
            return patch(delegate.createSocket(host, port));
        }

        @Override
        public Socket createSocket(String host, int port, InetAddress localHost, int localPort) throws java.io.IOException {
            return patch(delegate.createSocket(host, port, localHost, localPort));
        }

        @Override
        public Socket createSocket(InetAddress host, int port) throws java.io.IOException {
            return patch(delegate.createSocket(host, port));
        }

        @Override
        public Socket createSocket(InetAddress address, int port, InetAddress localAddress, int localPort) throws java.io.IOException {
            return patch(delegate.createSocket(address, port, localAddress, localPort));
        }

        private static Socket patch(Socket socket) {
            if (socket instanceof SSLSocket) {
                SSLSocket ssl = (SSLSocket) socket;
                try {
                    String[] supported = ssl.getSupportedProtocols();
                    if (supported != null) {
                        Set<String> supSet = new LinkedHashSet<>(Arrays.asList(supported));
                        List<String> want = new ArrayList<>();
                        for (String p : new String[]{"TLSv1.3", "TLSv1.2", "TLSv1.1", "TLSv1"}) {
                            if (supSet.contains(p)) want.add(p);
                        }
                        if (!want.isEmpty()) {
                            ssl.setEnabledProtocols(want.toArray(new String[0]));
                        }
                    }
                } catch (Exception ignored) {
                }
            }
            return socket;
        }
    }
}
