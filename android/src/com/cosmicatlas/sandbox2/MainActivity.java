package com.cosmicatlas.sandbox2;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.AssetManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

public class MainActivity extends Activity {
    private WebView webView;
    private static final String BASE_URL = "https://cosmic.app/";
    private static final String APP_URL = BASE_URL + "cosmic_atlas_3_0.html";
    private static final String PNG_DATA_URL = "data:image/png;base64,";
    private static final int SAVE_SCREENSHOT = 1;
    private String pendingScreenshot;
    private WebMessagePort screenshotPort;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        requestWindowFeature(Window.FEATURE_NO_TITLE);
        Window w = getWindow();
        w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        w.setStatusBarColor(Color.parseColor("#030711"));
        w.setNavigationBarColor(Color.parseColor("#030711"));
        applyImmersiveMode();

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#030711"));
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);

        final AssetManager assets = getAssets();
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                if (!APP_URL.equals(url)) return;
                if (screenshotPort != null) screenshotPort.close();
                WebMessagePort[] ports = view.createWebMessageChannel();
                screenshotPort = ports[0];
                screenshotPort.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                    @Override
                    public void onMessage(WebMessagePort port, WebMessage message) {
                        offerScreenshot(message.getData());
                    }
                });
                view.postWebMessage(new WebMessage("cosmic:screenshot-channel", new WebMessagePort[]{ports[1]}),
                    Uri.parse(BASE_URL));
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if ("https".equals(uri.getScheme()) && "cosmic.app".equalsIgnoreCase(uri.getHost())) return false;
                if (request.isForMainFrame() && "https".equals(uri.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                    catch (ActivityNotFoundException ignored) { }
                }
                return true;
            }
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri != null && "https".equals(uri.getScheme()) && "cosmic.app".equalsIgnoreCase(uri.getHost())) {
                    String path = uri.getPath();
                    if (path == null || path.equals("/") || path.isEmpty()) {
                        path = "/cosmic_atlas_3_0.html";
                    }
                    if (path.startsWith("/api/")) {
                        Map<String, String> headers = new HashMap<>();
                        headers.put("X-Content-Type-Options", "nosniff");
                        return new WebResourceResponse(
                            "application/json",
                            "utf-8",
                            404,
                            "Not Found",
                            headers,
                            new ByteArrayInputStream("{\"offline\":true}".getBytes(StandardCharsets.UTF_8))
                        );
                    }
                    String assetPath = path.startsWith("/") ? path.substring(1) : path;
                    try {
                        InputStream is = assets.open(assetPath);
                        String mime = guessMime(assetPath);
                        String enc = mime.startsWith("text/") || mime.contains("javascript") ? "utf-8" : null;
                        Map<String, String> headers = new HashMap<>();
                        headers.put("X-Content-Type-Options", "nosniff");
                        return new WebResourceResponse(mime, enc, 200, "OK", headers, is);
                    } catch (java.io.IOException ignored) {
                        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                            new HashMap<>(), new ByteArrayInputStream(new byte[0]));
                    }
                }
                return super.shouldInterceptRequest(view, request);
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                return true;
            }
        });
        setContentView(webView);
        webView.loadUrl(APP_URL);
    }

    private void offerScreenshot(String url) {
        if (pendingScreenshot != null || webView == null || !APP_URL.equals(webView.getUrl()) ||
                url == null || !url.startsWith(PNG_DATA_URL + "iVBORw0KGgo") || url.length() > 24_000_000) return;
        pendingScreenshot = url.substring(PNG_DATA_URL.length());
        Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        save.addCategory(Intent.CATEGORY_OPENABLE);
        save.setType("image/png");
        save.putExtra(Intent.EXTRA_TITLE, "cosmic-atlas-" + System.currentTimeMillis() + ".png");
        try {
            startActivityForResult(save, SAVE_SCREENSHOT);
        } catch (ActivityNotFoundException ignored) {
            pendingScreenshot = null;
            Toast.makeText(this, "无法打开截图保存位置", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != SAVE_SCREENSHOT) return;
        String screenshot = pendingScreenshot;
        pendingScreenshot = null;
        Uri destination = data == null ? null : data.getData();
        if (resultCode != RESULT_OK || destination == null || screenshot == null) return;
        try (OutputStream output = getContentResolver().openOutputStream(destination)) {
            if (output == null) throw new IOException("Unavailable destination");
            output.write(Base64.decode(screenshot, Base64.DEFAULT));
            Toast.makeText(this, "PNG 截图已保存", Toast.LENGTH_SHORT).show();
        } catch (IOException | IllegalArgumentException | SecurityException ignored) {
            Toast.makeText(this, "PNG 截图保存失败", Toast.LENGTH_SHORT).show();
        }
    }

    private String guessMime(String path) {
        if (path.endsWith(".html")) return "text/html";
        if (path.endsWith(".js") || path.endsWith(".mjs")) return "application/javascript";
        if (path.endsWith(".css")) return "text/css";
        if (path.endsWith(".json")) return "application/json";
        if (path.endsWith(".glb")) return "model/gltf-binary";
        if (path.endsWith(".png")) return "image/png";
        if (path.endsWith(".svg")) return "image/svg+xml";
        return "application/octet-stream";
    }

    private void applyImmersiveMode() {
        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        );
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applyImmersiveMode();
    }

    @Override
    protected void onDestroy() {
        if (screenshotPort != null) screenshotPort.close();
        if (webView != null) {
            setContentView(new View(this));
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (webView != null) {
            webView.evaluateJavascript(
                "(function(){var ad=document.getElementById('cosmic-account-dialog');if(ad&&ad.open){ad.close();return '1';}var qb=document.getElementById('book-quiz-modal');if(qb&&!qb.hidden){qb.hidden=true;return '1';}" +
                "var cb=document.getElementById('cosmic-book');if(cb&&cb.open){document.getElementById('book-close')?.click();return '1';}" +
                "var sb=document.getElementById('sandbox-modal');if(sb&&sb.open){document.getElementById('sb-close')?.click();return '1';}" +
                "var back=document.querySelector('body.img-detail [data-img-act=back]');if(back){back.click();return '1';}" +
                "return '0';})()",
                value -> {
                    if (!"\"1\"".equals(value)) {
                        finish();
                    }
                }
            );
            return;
        }
        super.onBackPressed();
    }
}
