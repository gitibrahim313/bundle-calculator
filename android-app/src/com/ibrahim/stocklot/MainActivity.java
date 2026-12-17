package com.ibrahim.stocklot;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

public class MainActivity extends Activity {

    private static final String APP_HOST = "app.stocklot.local";
    private static final String START_URL = "https://" + APP_HOST + "/index.html";
    private static final String PREFS_NAME = "stocklot_prefs";
    private static final String KEY_LINKED_URI = "linked_csv_uri";

    private static final int REQ_FILE_CHOOSER = 1001;
    private static final int REQ_CAMERA_PERM_WEB = 1002;
    private static final int REQ_CAMERA_PERM_CHOOSER = 1003;
    private static final int REQ_CREATE_CSV = 1004;
    private static final int REQ_OPEN_CSV = 1005;
    private static final int REQ_SAVE_SNAPSHOT = 1006;

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private Uri pendingCameraUri;
    private WebChromeClient.FileChooserParams pendingChooserParams;
    private PermissionRequest pendingWebPermission;

    private String pendingCsvWriteContent;
    private String pendingCsvCallbackFn;
    private String pendingSnapshotFilename;

    @SuppressLint({"SetJavaScriptEnabled", "ClickableViewAccessibility"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        // Lock zoom completely inside Android WebView
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setTextZoom(100);

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidStockBridge");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (url != null && APP_HOST.equalsIgnoreCase(url.getHost())) {
                    String path = url.getPath();
                    if (path == null || "/".equals(path) || path.isEmpty()) {
                        path = "/index.html";
                    }
                    String assetPath = "www" + path;
                    try {
                        InputStream stream = getAssets().open(assetPath);
                        String mime = guessMimeType(path);
                        String encoding = isTextMime(mime) ? "UTF-8" : null;
                        return new WebResourceResponse(mime, encoding, stream);
                    } catch (IOException ignored) {
                        return new WebResourceResponse(
                                "text/plain",
                                "UTF-8",
                                new ByteArrayInputStream("Not Found".getBytes(StandardCharsets.UTF_8))
                        );
                    }
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (url != null && APP_HOST.equalsIgnoreCase(url.getHost())) {
                    return false;
                }
                if (url != null) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, url));
                    } catch (Exception ignored) {
                    }
                }
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    String[] resources = request.getResources();
                    boolean wantsCamera = false;
                    if (resources != null) {
                        for (String r : resources) {
                            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) {
                                wantsCamera = true;
                                break;
                            }
                        }
                    }
                    if (wantsCamera && !hasCameraPermission()) {
                        pendingWebPermission = request;
                        requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA_PERM_WEB);
                    } else {
                        request.grant(resources);
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(
                    WebView webView,
                    ValueCallback<Uri[]> filePathCallback,
                    FileChooserParams fileChooserParams) {
                if (MainActivity.this.filePathCallback != null) {
                    MainActivity.this.filePathCallback.onReceiveValue(null);
                }
                MainActivity.this.filePathCallback = filePathCallback;
                MainActivity.this.pendingChooserParams = fileChooserParams;

                boolean capture = fileChooserParams != null && fileChooserParams.isCaptureEnabled();
                if (capture && !hasCameraPermission()) {
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA_PERM_CHOOSER);
                    return true;
                }

                launchFileOrCameraChooser(capture);
                return true;
            }
        });

        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimetype, long contentLength) {
                Toast.makeText(MainActivity.this, "Use Save / Excel button inside All Records.", Toast.LENGTH_SHORT).show();
            }
        });

        webView.loadUrl(START_URL);
    }

    private boolean hasCameraPermission() {
        return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    private void launchFileOrCameraChooser(boolean preferCamera) {
        pendingCameraUri = null;
        Intent cameraIntent = null;
        if (hasCameraPermission()) {
            cameraIntent = createCameraCaptureIntent();
        }

        if (preferCamera && cameraIntent != null) {
            try {
                startActivityForResult(cameraIntent, REQ_FILE_CHOOSER);
                return;
            } catch (Exception ignored) {
            }
        }

        Intent galleryIntent = new Intent(Intent.ACTION_GET_CONTENT);
        galleryIntent.addCategory(Intent.CATEGORY_OPENABLE);
        galleryIntent.setType("image/*");

        if (cameraIntent != null) {
            Intent chooser = Intent.createChooser(galleryIntent, "Select Label Photo");
            chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{cameraIntent});
            startActivityForResult(chooser, REQ_FILE_CHOOSER);
        } else {
            startActivityForResult(Intent.createChooser(galleryIntent, "Select Label Photo"), REQ_FILE_CHOOSER);
        }
    }

    private Intent createCameraCaptureIntent() {
        Intent takePictureIntent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        if (takePictureIntent.resolveActivity(getPackageManager()) == null) {
            return null;
        }
        ContentValues values = new ContentValues();
        values.put(MediaStore.Images.Media.DISPLAY_NAME, "lot_tag_" + System.currentTimeMillis() + ".jpg");
        values.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/StockLotEntry");
        }
        Uri uri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
        if (uri == null) {
            return null;
        }
        pendingCameraUri = uri;
        takePictureIntent.putExtra(MediaStore.EXTRA_OUTPUT, uri);
        takePictureIntent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        return takePictureIntent;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        boolean granted = grantResults != null && grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;

        if (requestCode == REQ_CAMERA_PERM_WEB) {
            if (pendingWebPermission != null) {
                if (granted) {
                    pendingWebPermission.grant(pendingWebPermission.getResources());
                } else {
                    pendingWebPermission.deny();
                }
                pendingWebPermission = null;
            }
            return;
        }

        if (requestCode == REQ_CAMERA_PERM_CHOOSER) {
            boolean preferCamera = pendingChooserParams != null && pendingChooserParams.isCaptureEnabled();
            launchFileOrCameraChooser(granted && preferCamera);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);

        if (requestCode == REQ_FILE_CHOOSER) {
            if (filePathCallback == null) {
                return;
            }
            Uri[] results = null;
            if (resultCode == RESULT_OK) {
                if (data != null && data.getData() != null) {
                    results = new Uri[]{data.getData()};
                } else if (pendingCameraUri != null) {
                    results = new Uri[]{pendingCameraUri};
                }
            } else if (pendingCameraUri != null) {
                try {
                    getContentResolver().delete(pendingCameraUri, null, null);
                } catch (Exception ignored) {
                }
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
            pendingCameraUri = null;
            pendingChooserParams = null;
            return;
        }

        if (requestCode == REQ_CREATE_CSV || requestCode == REQ_OPEN_CSV) {
            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                dispatchBridgeResult(pendingCsvCallbackFn, false, "", "", "cancelled");
                clearPendingCsvOp();
                return;
            }
            Uri uri = data.getData();
            takePersistableAccess(uri);
            String fileName = queryDisplayName(uri);
            if (requestCode == REQ_OPEN_CSV) {
                String existingText = readTextFromUri(uri);
                saveLinkedUri(uri.toString());
                dispatchBridgeResult(pendingCsvCallbackFn, true, fileName, existingText, "");
            } else {
                boolean ok = writeTextToUri(uri, pendingCsvWriteContent != null ? pendingCsvWriteContent : "");
                if (ok) {
                    saveLinkedUri(uri.toString());
                    dispatchBridgeResult(pendingCsvCallbackFn, true, fileName, "", "");
                } else {
                    dispatchBridgeResult(pendingCsvCallbackFn, false, fileName, "", "write_failed");
                }
            }
            clearPendingCsvOp();
            return;
        }

        if (requestCode == REQ_SAVE_SNAPSHOT) {
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                Uri uri = data.getData();
                boolean ok = writeTextToUri(uri, pendingCsvWriteContent != null ? pendingCsvWriteContent : "");
                String fileName = queryDisplayName(uri);
                dispatchBridgeResult(pendingCsvCallbackFn, ok, fileName, "", ok ? "" : "write_failed");
            } else {
                dispatchBridgeResult(pendingCsvCallbackFn, false, "", "", "cancelled");
            }
            clearPendingCsvOp();
        }
    }

    private void clearPendingCsvOp() {
        pendingCsvWriteContent = null;
        pendingCsvCallbackFn = null;
        pendingSnapshotFilename = null;
    }

    private void takePersistableAccess(Uri uri) {
        try {
            final int flags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
            getContentResolver().takePersistableUriPermission(uri, flags);
        } catch (Exception ignored) {
        }
    }

    private void saveLinkedUri(String uriString) {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        if (uriString == null || uriString.isEmpty()) {
            prefs.edit().remove(KEY_LINKED_URI).apply();
        } else {
            prefs.edit().putString(KEY_LINKED_URI, uriString).apply();
        }
    }

    private Uri getLinkedUri() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        String raw = prefs.getString(KEY_LINKED_URI, null);
        if (raw == null || raw.isEmpty()) {
            return null;
        }
        try {
            return Uri.parse(raw);
        } catch (Exception e) {
            return null;
        }
    }

    private String queryDisplayName(Uri uri) {
        if (uri == null) return "stock-lot-records.csv";
        Cursor cursor = null;
        try {
            cursor = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null);
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    String name = cursor.getString(idx);
                    if (name != null && !name.trim().isEmpty()) {
                        return name;
                    }
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (cursor != null) cursor.close();
        }
        return "stock-lot-records.csv";
    }

    private String readTextFromUri(Uri uri) {
        if (uri == null) return "";
        StringBuilder sb = new StringBuilder();
        try (InputStream is = getContentResolver().openInputStream(uri)) {
            if (is == null) return "";
            BufferedReader reader = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8));
            char[] buf = new char[4096];
            int n;
            while ((n = reader.read(buf)) != -1) {
                sb.append(buf, 0, n);
            }
        } catch (Exception ignored) {
            return "";
        }
        return sb.toString();
    }

    private boolean writeTextToUri(Uri uri, String content) {
        if (uri == null) return false;
        try (OutputStream os = getContentResolver().openOutputStream(uri, "wt")) {
            if (os == null) return false;
            os.write((content != null ? content : "").getBytes(StandardCharsets.UTF_8));
            os.flush();
            return true;
        } catch (Exception e) {
            try (OutputStream os2 = getContentResolver().openOutputStream(uri, "w")) {
                if (os2 == null) return false;
                os2.write((content != null ? content : "").getBytes(StandardCharsets.UTF_8));
                os2.flush();
                return true;
            } catch (Exception ignored) {
                return false;
            }
        }
    }

    private void dispatchBridgeResult(String callbackName, boolean ok, String name, String content, String error) {
        if (callbackName == null || callbackName.isEmpty() || webView == null) return;
        String payload = "{"
                + "\"ok\":" + ok + ","
                + "\"name\":" + quoteJs(name) + ","
                + "\"content\":" + quoteJs(content) + ","
                + "\"error\":" + quoteJs(error)
                + "}";
        String script = "if(window." + callbackName + "){window." + callbackName + "(" + payload + ");}";
        runOnUiThread(() -> webView.evaluateJavascript(script, null));
    }

    private static String quoteJs(String s) {
        if (s == null) return "\"\"";
        StringBuilder out = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': out.append("\\\""); break;
                case '\\': out.append("\\\\"); break;
                case '\n': out.append("\\n"); break;
                case '\r': out.append("\\r"); break;
                case '\t': out.append("\\t"); break;
                case '\u2028': out.append("\\u2028"); break;
                case '\u2029': out.append("\\u2029"); break;
                default: out.append(c); break;
            }
        }
        out.append("\"");
        return out.toString();
    }

    @Override
    public void onBackPressed() {
        if (webView != null) {
            webView.evaluateJavascript(
                    "(function(){if(window.StockEntryApp&&window.StockEntryApp.state&&window.StockEntryApp.state.activeTab==='records'){window.StockEntryApp.navigation.switchTab('entry');return 'tab';}return 'exit';})()",
                    value -> {
                        if (!"\"tab\"".equals(value)) {
                            MainActivity.super.onBackPressed();
                        }
                    }
            );
            return;
        }
        super.onBackPressed();
    }

    private static String guessMimeType(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html")) return "text/html";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".js")) return "application/javascript";
        if (lower.endsWith(".webmanifest") || lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        return "application/octet-stream";
    }

    private static boolean isTextMime(String mime) {
        return mime.startsWith("text/") || "application/javascript".equals(mime) || "application/json".equals(mime);
    }

    public final class AndroidBridge {
        @JavascriptInterface
        public String getLinkedFileName() {
            Uri uri = getLinkedUri();
            return uri != null ? queryDisplayName(uri) : "";
        }

        @JavascriptInterface
        public boolean writeLinkedCsv(String csvContent) {
            Uri uri = getLinkedUri();
            if (uri == null) return false;
            return writeTextToUri(uri, csvContent);
        }

        @JavascriptInterface
        public void unlinkCsvFile() {
            saveLinkedUri(null);
        }

        @JavascriptInterface
        public void pickExistingCsv(String callbackFn) {
            runOnUiThread(() -> {
                pendingCsvCallbackFn = callbackFn;
                pendingCsvWriteContent = null;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"text/csv", "text/comma-separated-values", "application/csv", "text/plain"});
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                try {
                    startActivityForResult(intent, REQ_OPEN_CSV);
                } catch (Exception e) {
                    dispatchBridgeResult(callbackFn, false, "", "", "picker_failed");
                    clearPendingCsvOp();
                }
            });
        }

        @JavascriptInterface
        public void createCsvFile(String suggestedName, String csvContent, String callbackFn) {
            runOnUiThread(() -> {
                pendingCsvCallbackFn = callbackFn;
                pendingCsvWriteContent = csvContent;
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("text/csv");
                intent.putExtra(Intent.EXTRA_TITLE, suggestedName != null && !suggestedName.isEmpty() ? suggestedName : "stock-lot-records.csv");
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                try {
                    startActivityForResult(intent, REQ_CREATE_CSV);
                } catch (Exception e) {
                    dispatchBridgeResult(callbackFn, false, "", "", "picker_failed");
                    clearPendingCsvOp();
                }
            });
        }

        @JavascriptInterface
        public void saveSnapshotCsv(String suggestedName, String csvContent, String callbackFn) {
            runOnUiThread(() -> {
                pendingCsvCallbackFn = callbackFn;
                pendingCsvWriteContent = csvContent;
                pendingSnapshotFilename = suggestedName;
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("text/csv");
                intent.putExtra(Intent.EXTRA_TITLE, suggestedName != null && !suggestedName.isEmpty() ? suggestedName : "stock-lot-records.csv");
                try {
                    startActivityForResult(intent, REQ_SAVE_SNAPSHOT);
                } catch (Exception e) {
                    dispatchBridgeResult(callbackFn, false, "", "", "picker_failed");
                    clearPendingCsvOp();
                }
            });
        }
    }
}
