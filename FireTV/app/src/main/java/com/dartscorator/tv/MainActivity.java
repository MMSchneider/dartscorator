/*
 * Dart Scorator - Your darts night, on the big screen.
 * Copyright (C) 2026 Mike Schneider
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

package com.dartscorator.tv;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

public final class MainActivity extends Activity {
    private static final long RECONNECT_DELAY_MS = 5_000L;
    private static final long LONG_PRESS_MS = 900L;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private WebView webView;
    private View loadingView;
    private View errorView;
    private TextView errorMessage;
    private Button touchOkButton;
    private String loadedUrl;
    private String configuredUrl;
    private boolean pageFailed;
    private boolean okLongPressed;
    private Runnable reconnectRunnable;
    private Runnable okLongPressRunnable;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        reconnectRunnable = this::retryNow;
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        enterImmersiveMode();
        buildInterface();
        configureWebView();
        loadConfiguredUrl();
    }

    private void buildInterface() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(7, 24, 33));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.rgb(7, 24, 33));
        webView.setFocusable(true);
        webView.setFocusableInTouchMode(true);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        root.addView(webView, matchParent());

        loadingView = createLoadingView();
        root.addView(loadingView, matchParent());

        errorView = createErrorView();
        errorView.setVisibility(View.GONE);
        root.addView(errorView, matchParent());

        if (getPackageManager().hasSystemFeature(android.content.pm.PackageManager.FEATURE_TOUCHSCREEN)) {
            touchOkButton = createTouchOkButton();
            touchOkButton.setVisibility(View.GONE);
            FrameLayout.LayoutParams okParams = new FrameLayout.LayoutParams(
                    dp(54), dp(54), Gravity.BOTTOM | Gravity.END);
            okParams.bottomMargin = dp(12);
            okParams.rightMargin = dp(12);
            root.addView(touchOkButton, okParams);
        }
        setContentView(root);
    }

    private Button createTouchOkButton() {
        Button button = button("⚙");
        button.setMinWidth(0);
        button.setMinHeight(0);
        button.setTextSize(26);
        button.setPadding(0, 0, 0, 0);
        button.setAlpha(0.9f);
        button.setElevation(dp(8));
        button.setContentDescription("Display menu");
        button.setOnClickListener(v -> pressDisplayOk());
        button.setOnLongClickListener(v -> {
            openSettings();
            return true;
        });
        return button;
    }

    private void pressDisplayOk() {
        if (webView != null) {
            webView.evaluateJavascript(
                    "window.DartScoratorDisplayMenu && window.DartScoratorDisplayMenu.ok()", null);
        }
    }

    private View createLoadingView() {
        LinearLayout panel = centeredPanel();
        ProgressBar progress = new ProgressBar(this);
        panel.addView(progress, new LinearLayout.LayoutParams(dp(56), dp(56)));

        TextView title = label("DartScorator", 32, Color.WHITE);
        LinearLayout.LayoutParams titleParams = wrapContent();
        titleParams.topMargin = dp(24);
        panel.addView(title, titleParams);

        TextView subtitle = label("Connecting to your dartboard…", 18, Color.rgb(169, 186, 189));
        LinearLayout.LayoutParams subtitleParams = wrapContent();
        subtitleParams.topMargin = dp(8);
        panel.addView(subtitle, subtitleParams);
        return panel;
    }

    private View createErrorView() {
        LinearLayout panel = centeredPanel();
        TextView title = label("DartScorator is unavailable", 30, Color.WHITE);
        panel.addView(title, wrapContent());

        errorMessage = label("Check that the server is running and connected to the same network.", 18,
                Color.rgb(169, 186, 189));
        errorMessage.setGravity(Gravity.CENTER);
        errorMessage.setMaxWidth(dp(720));
        LinearLayout.LayoutParams messageParams = wrapContent();
        messageParams.topMargin = dp(14);
        panel.addView(errorMessage, messageParams);

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams actionParams = wrapContent();
        actionParams.topMargin = dp(28);
        panel.addView(actions, actionParams);

        Button retry = button("Retry now");
        retry.setOnClickListener(v -> retryNow());
        actions.addView(retry, buttonParams());

        Button settings = button("Server settings");
        settings.setOnClickListener(v -> openSettings());
        LinearLayout.LayoutParams settingsParams = buttonParams();
        settingsParams.leftMargin = dp(18);
        actions.addView(settings, settingsParams);
        retry.requestFocus();
        return panel;
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        boolean television = (getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_TYPE_MASK) == Configuration.UI_MODE_TYPE_TELEVISION;
        settings.setUserAgentString(settings.getUserAgentString()
                + (television ? " DartScoratorTV/1.3.2"
                : " DartScoratorTV/1.3.2 DartScoratorTablet/1.3.2"));
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        settings.setLoadWithOverviewMode(false);
        settings.setUseWideViewPort(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                loadedUrl = url;
                pageFailed = false;
                updateTouchOkButton(null);
                showLoading();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (!pageFailed) {
                    handler.removeCallbacks(reconnectRunnable);
                    loadingView.setVisibility(View.GONE);
                    errorView.setVisibility(View.GONE);
                    webView.setVisibility(View.VISIBLE);
                    webView.requestFocus();
                    updateTouchOkButton(url);
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    showConnectionError(error.getDescription() == null ? null : error.getDescription().toString());
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request,
                                            WebResourceResponse errorResponse) {
                if (request.isForMainFrame() && errorResponse.getStatusCode() >= 400) {
                    showConnectionError("The server returned HTTP " + errorResponse.getStatusCode() + ".");
                }
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                showConnectionError("The server's HTTPS certificate could not be verified.");
            }
        });
    }

    private void loadConfiguredUrl() {
        loadedUrl = SettingsActivity.getConfiguredUrl(this);
        configuredUrl = loadedUrl;
        webView.loadUrl(loadedUrl);
    }

    private void retryNow() {
        handler.removeCallbacks(reconnectRunnable);
        showLoading();
        webView.stopLoading();
        webView.loadUrl(loadedUrl);
    }

    private void showLoading() {
        errorView.setVisibility(View.GONE);
        webView.setVisibility(View.INVISIBLE);
        loadingView.setVisibility(View.VISIBLE);
    }

    private void showConnectionError(String detail) {
        pageFailed = true;
        updateTouchOkButton(null);
        webView.stopLoading();
        loadingView.setVisibility(View.GONE);
        webView.setVisibility(View.INVISIBLE);
        errorView.setVisibility(View.VISIBLE);
        String suffix = (detail == null || detail.trim().isEmpty()) ? "" : "\n\n" + detail;
        errorMessage.setText("Check that the server is running and connected to the same network."
                + suffix + "\n\nRetrying automatically in 5 seconds…");
        scheduleReconnect();
    }

    private void scheduleReconnect() {
        handler.removeCallbacks(reconnectRunnable);
        handler.postDelayed(reconnectRunnable, RECONNECT_DELAY_MS);
    }

    private void updateTouchOkButton(String url) {
        if (touchOkButton == null) return;
        boolean display = false;
        if (url != null) {
            try {
                display = "/display.html".equals(Uri.parse(url).getPath());
            } catch (Exception ignored) {
                // A malformed WebView URL is not a display page.
            }
        }
        touchOkButton.setVisibility(display ? View.VISIBLE : View.GONE);
    }

    private void openSettings() {
        handler.removeCallbacks(reconnectRunnable);
        startActivity(new Intent(this, SettingsActivity.class));
    }

    @Override
    protected void onResume() {
        super.onResume();
        enterImmersiveMode();
        if (webView != null) {
            String configured = SettingsActivity.getConfiguredUrl(this);
            if (!configured.equals(configuredUrl)) {
                configuredUrl = configured;
                loadedUrl = configured;
                retryNow();
            } else if (pageFailed) {
                scheduleReconnect();
            }
            webView.onResume();
        }
    }

    @Override
    protected void onPause() {
        handler.removeCallbacks(reconnectRunnable);
        if (okLongPressRunnable != null) handler.removeCallbacks(okLongPressRunnable);
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (webView != null) {
            webView.stopLoading();
            webView.destroy();
        }
        super.onDestroy();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int key = event.getKeyCode();
        if (key == KeyEvent.KEYCODE_MENU && event.getAction() == KeyEvent.ACTION_UP) {
            openSettings();
            return true;
        }
        if (key == KeyEvent.KEYCODE_DPAD_CENTER || key == KeyEvent.KEYCODE_ENTER
                || key == KeyEvent.KEYCODE_NUMPAD_ENTER) {
            boolean display = webView.hasFocus() && errorView.getVisibility() != View.VISIBLE
                    && webView.getUrl() != null
                    && "/display.html".equals(android.net.Uri.parse(webView.getUrl()).getPath());
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                okLongPressed = false;
                okLongPressRunnable = () -> {
                    okLongPressed = true;
                    openSettings();
                };
                handler.postDelayed(okLongPressRunnable, LONG_PRESS_MS);
            } else if (event.getAction() == KeyEvent.ACTION_UP) {
                if (okLongPressRunnable != null) handler.removeCallbacks(okLongPressRunnable);
                if (okLongPressed) return true;
                if (display) {
                    webView.evaluateJavascript("window.DartScoratorDisplayMenu && window.DartScoratorDisplayMenu.ok()", null);
                    return true;
                }
            }
            if (display) return true;
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    public void onBackPressed() {
        webView.evaluateJavascript("Boolean(window.DartScoratorDisplayMenu && window.DartScoratorDisplayMenu.close())",
                result -> {
                    if ("true".equals(result)) return;
                    if (webView.canGoBack()) webView.goBack();
                    else openSettings();
                });
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) enterImmersiveMode();
    }

    private void enterImmersiveMode() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    private LinearLayout centeredPanel() {
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER);
        panel.setPadding(dp(40), dp(32), dp(40), dp(32));
        panel.setBackgroundColor(Color.rgb(7, 24, 33));
        return panel;
    }

    private TextView label(String text, int sp, int color) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextSize(sp);
        view.setTextColor(color);
        return view;
    }

    private Button button(String text) {
        Button button = new Button(this);
        button.setText(text);
        button.setTextSize(17);
        button.setAllCaps(false);
        button.setFocusable(true);
        button.setTextColor(Color.WHITE);
        button.setBackgroundResource(R.drawable.tv_focus);
        button.setMinWidth(dp(180));
        button.setMinHeight(dp(56));
        return button;
    }

    private FrameLayout.LayoutParams matchParent() {
        return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT);
    }

    private LinearLayout.LayoutParams wrapContent() {
        return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT);
    }

    private LinearLayout.LayoutParams buttonParams() {
        return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(60));
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
