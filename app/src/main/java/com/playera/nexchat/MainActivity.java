package com.playera.nexchat;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.webkit.WebViewAssetLoader;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

public class MainActivity extends Activity {

    private static final int FILE_CHOOSER_REQUEST_CODE = 1001;
    private static final int PERMISSIONS_REQUEST_CODE = 1002;
    private static final String APP_ORIGIN = "https://appassets.androidplatform.net";
    private static final String[] VAULT_SUBFOLDERS = {
        "Media", "Videos", "Documents", "Voice", "Data", "Obb"
    };

    private WebView webView;
    private WebViewAssetLoader assetLoader;
    private ValueCallback<Uri[]> filePathCallback;

    private static class PendingSave {
        final File tempFile;
        final String fileName;
        final String mimeType;
        final String category;

        PendingSave(File tempFile, String fileName, String mimeType, String category) {
            this.tempFile = tempFile;
            this.fileName = fileName;
            this.mimeType = mimeType;
            this.category = category;
        }
    }

    private final Map<String, PendingSave> pendingSaves = new ConcurrentHashMap<>();

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            getWindow().setStatusBarColor(Color.parseColor("#008069"));
        }

        ensureAppVaultFolders();
        requestNeededRuntimePermissions();

        assetLoader = new WebViewAssetLoader.Builder()
            .addPathHandler("/", new WebViewAssetLoader.AssetsPathHandler(this))
            .build();

        webView = new WebView(this);
        webView.setLayoutParams(new ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));
        webView.setBackgroundColor(Color.parseColor("#F8F9FA"));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setSupportMultipleWindows(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new NexChatAndroidBridge(), "NexChatAndroid");

        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(
                String url,
                String userAgent,
                String contentDisposition,
                String mimetype,
                long contentLength
            ) {
                if (url == null || url.startsWith("blob:") || url.startsWith("data:")) {
                    return;
                }
                try {
                    DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                    String fileName = URLUtil.guessFileName(url, contentDisposition, mimetype);
                    req.setMimeType(mimetype);
                    String cookies = CookieManager.getInstance().getCookie(url);
                    if (cookies != null) req.addRequestHeader("cookie", cookies);
                    req.addRequestHeader("User-Agent", userAgent);
                    req.setTitle(fileName);
                    req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    req.setDestinationInExternalPublicDir(
                        Environment.DIRECTORY_DOWNLOADS,
                        "NexChat/" + sanitizeName(fileName)
                    );
                    DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
                    if (dm != null) {
                        dm.enqueue(req);
                        Toast.makeText(MainActivity.this, "Downloading to Downloads/NexChat", Toast.LENGTH_SHORT).show();
                    }
                } catch (Exception ignored) {
                }
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (url != null && "appassets.androidplatform.net".equals(url.getHost())) {
                    String path = url.getPath();
                    if (path != null && path.startsWith("/api/")) {
                        byte[] payload = "{\"offline\":true}".getBytes(StandardCharsets.UTF_8);
                        return new WebResourceResponse(
                            "application/json",
                            "utf-8",
                            404,
                            "Offline",
                            null,
                            new ByteArrayInputStream(payload)
                        );
                    }
                    WebResourceResponse res = assetLoader.shouldInterceptRequest(url);
                    if (res != null) {
                        return res;
                    }
                    if (path == null || path.equals("/") || !path.contains(".")) {
                        return assetLoader.shouldInterceptRequest(Uri.parse(APP_ORIGIN + "/index.html"));
                    }
                }
                return super.shouldInterceptRequest(view, request);
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> request.grant(request.getResources()));
            }

            @Override
            public boolean onCreateWindow(
                WebView view,
                boolean isDialog,
                boolean isUserGesture,
                android.os.Message resultMsg
            ) {
                WebView popupView = new WebView(MainActivity.this);
                WebSettings popupSettings = popupView.getSettings();
                popupSettings.setJavaScriptEnabled(true);
                popupSettings.setDomStorageEnabled(true);
                popupSettings.setJavaScriptCanOpenWindowsAutomatically(true);
                CookieManager.getInstance().setAcceptThirdPartyCookies(popupView, true);

                final android.app.Dialog dialog = new android.app.Dialog(
                    MainActivity.this,
                    android.R.style.Theme_DeviceDefault_Light_NoActionBar
                );
                dialog.setContentView(popupView);
                dialog.show();

                popupView.setWebViewClient(new WebViewClient());
                popupView.setWebChromeClient(new WebChromeClient() {
                    @Override
                    public void onCloseWindow(WebView window) {
                        dialog.dismiss();
                        window.destroy();
                    }
                });

                WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                transport.setWebView(popupView);
                resultMsg.sendToTarget();
                return true;
            }

            @Override
            public boolean onShowFileChooser(
                WebView webView,
                ValueCallback<Uri[]> filePathCallback,
                FileChooserParams fileChooserParams
            ) {
                if (MainActivity.this.filePathCallback != null) {
                    MainActivity.this.filePathCallback.onReceiveValue(null);
                }
                MainActivity.this.filePathCallback = filePathCallback;

                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                if (fileChooserParams != null &&
                    fileChooserParams.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }

                try {
                    startActivityForResult(
                        Intent.createChooser(intent, "Select file or media"),
                        FILE_CHOOSER_REQUEST_CODE
                    );
                } catch (Exception e) {
                    MainActivity.this.filePathCallback = null;
                    return false;
                }
                return true;
            }
        });

        setContentView(webView);
        webView.loadUrl(APP_ORIGIN + "/index.html");
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_CHOOSER_REQUEST_CODE) {
            if (filePathCallback == null) return;
            Uri[] results = null;
            if (resultCode == Activity.RESULT_OK && data != null) {
                ClipData clipData = data.getClipData();
                if (clipData != null && clipData.getItemCount() > 0) {
                    results = new Uri[clipData.getItemCount()];
                    for (int i = 0; i < clipData.getItemCount(); i++) {
                        results[i] = clipData.getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    results = new Uri[]{ data.getData() };
                }
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    private void requestNeededRuntimePermissions() {
        List<String> needed = new ArrayList<>();
        String[] basePerms = new String[]{
            Manifest.permission.CAMERA,
            Manifest.permission.RECORD_AUDIO
        };
        for (String p : basePerms) {
            if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) {
                needed.add(p);
            }
        }
        if (Build.VERSION.SDK_INT >= 33) {
            String[] mediaPerms = new String[]{
                Manifest.permission.READ_MEDIA_IMAGES,
                Manifest.permission.READ_MEDIA_VIDEO,
                Manifest.permission.READ_MEDIA_AUDIO
            };
            for (String p : mediaPerms) {
                if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) {
                    needed.add(p);
                }
            }
        } else {
            if (checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.READ_EXTERNAL_STORAGE);
            }
            if (Build.VERSION.SDK_INT <= 29 &&
                checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
            }
        }
        if (!needed.isEmpty()) {
            requestPermissions(needed.toArray(new String[0]), PERMISSIONS_REQUEST_CODE);
        }
    }

    private List<File> getAppVaultRoots() {
        List<File> roots = new ArrayList<>();
        File dataDir = getExternalFilesDir(null);
        if (dataDir != null) {
            roots.add(new File(dataDir, "NexChat"));
        }
        File obbDir = getObbDir();
        if (obbDir != null) {
            roots.add(new File(obbDir, "NexChat"));
        }
        File[] mediaDirs = getExternalMediaDirs();
        if (mediaDirs != null && mediaDirs.length > 0 && mediaDirs[0] != null) {
            roots.add(new File(mediaDirs[0], "NexChat"));
        }
        return roots;
    }

    private void ensureAppVaultFolders() {
        for (File root : getAppVaultRoots()) {
            for (String sub : VAULT_SUBFOLDERS) {
                File dir = new File(root, sub);
                if (!dir.exists()) {
                    dir.mkdirs();
                }
            }
        }
    }

    private static String sanitizeName(String name) {
        if (name == null || name.trim().isEmpty()) return "file.bin";
        return name.replaceAll("[/\\\\?%*:|\"<>]", "_");
    }

    private static void copyFile(File src, File dst) throws IOException {
        File parent = dst.getParentFile();
        if (parent != null && !parent.exists()) {
            parent.mkdirs();
        }
        try (InputStream in = new FileInputStream(src);
             OutputStream out = new FileOutputStream(dst)) {
            byte[] buf = new byte[16384];
            int len;
            while ((len = in.read(buf)) > 0) {
                out.write(buf, 0, len);
            }
        }
    }

    private boolean saveToPublicDownloads(File srcFile, String safeName, String mimeType) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                values.put(MediaStore.Downloads.MIME_TYPE,
                    (mimeType != null && !mimeType.isEmpty()) ? mimeType : "application/octet-stream");
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/NexChat");
                Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) return false;
                try (InputStream in = new FileInputStream(srcFile);
                     OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) return false;
                    byte[] buf = new byte[16384];
                    int len;
                    while ((len = in.read(buf)) > 0) {
                        out.write(buf, 0, len);
                    }
                }
                return true;
            } else {
                File dlRoot = new File(
                    Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                    "NexChat"
                );
                if (!dlRoot.exists()) dlRoot.mkdirs();
                File dst = new File(dlRoot, safeName);
                copyFile(srcFile, dst);
                MediaScannerConnection.scanFile(
                    this,
                    new String[]{ dst.getAbsolutePath() },
                    new String[]{ mimeType },
                    null
                );
                return true;
            }
        } catch (Exception e) {
            return false;
        }
    }

    private class NexChatAndroidBridge {
        @JavascriptInterface
        public boolean startSave(String transferId, String fileName, String mimeType, String category) {
            try {
                File staging = new File(getCacheDir(), "nx_save_" + sanitizeName(transferId));
                if (staging.exists()) staging.delete();
                pendingSaves.put(
                    transferId,
                    new PendingSave(
                        staging,
                        sanitizeName(fileName),
                        mimeType,
                        sanitizeName(category)
                    )
                );
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean appendSaveChunk(String transferId, String base64Chunk) {
            PendingSave ps = pendingSaves.get(transferId);
            if (ps == null) return false;
            try (FileOutputStream fos = new FileOutputStream(ps.tempFile, true)) {
                byte[] bytes = Base64.decode(base64Chunk, Base64.DEFAULT);
                fos.write(bytes);
                return true;
            } catch (Exception e) {
                pendingSaves.remove(transferId);
                ps.tempFile.delete();
                return false;
            }
        }

        @JavascriptInterface
        public boolean finishSave(String transferId, boolean alsoSaveToDownloads) {
            PendingSave ps = pendingSaves.remove(transferId);
            if (ps == null || !ps.tempFile.exists()) return false;
            boolean savedAnywhere = false;
            try {
                for (File root : getAppVaultRoots()) {
                    File target = new File(new File(root, ps.category), ps.fileName);
                    try {
                        copyFile(ps.tempFile, target);
                        savedAnywhere = true;
                    } catch (Exception ignored) {
                    }
                }
                if (alsoSaveToDownloads) {
                    boolean dlOk = saveToPublicDownloads(ps.tempFile, ps.fileName, ps.mimeType);
                    if (dlOk) {
                        savedAnywhere = true;
                        runOnUiThread(() -> Toast.makeText(
                            MainActivity.this,
                            "Saved to Downloads/NexChat & NexChat folders",
                            Toast.LENGTH_SHORT
                        ).show());
                    }
                }
            } finally {
                ps.tempFile.delete();
            }
            return savedAnywhere;
        }
    }
}
