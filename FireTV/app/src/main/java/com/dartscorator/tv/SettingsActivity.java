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

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;

import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class SettingsActivity extends Activity {
    public static final String PREFS_NAME = "dartscorator_settings";
    public static final String KEY_SERVER_URL = "server_url";
    private static final String KEY_USE_LOCAL = "use_local_hostname";
    private static final String KEY_START_PAGE = "start_page";
    // Kept for migration from versions before 1.3.
    private static final String KEY_LIVE_DISPLAY = "use_live_display";
    private static final String KEY_USE_HTTPS = "use_https";
    private static final String KEY_IP_ADDRESS = "ip_address";
    private static final String PAGE_DISPLAY = "display";
    private static final String PAGE_KEYPAD = "keypad";
    private static final String PAGE_APP = "app";
    private static final String DEFAULT_HOST = "dartscorator.local";
    private static final String DEFAULT_IP = "192.168.73.85";
    public static final String DEFAULT_URL = "http://dartscorator.local/display.html";

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private Switch localSwitch;
    private Switch httpsSwitch;
    private RadioGroup pageGroup;
    private RadioButton displayPage;
    private RadioButton keypadPage;
    private RadioButton appPage;
    private EditText hostInput;
    private TextView urlPreview;
    private TextView status;
    private ProgressBar progress;
    private Button testButton;
    private Button saveButton;

    public static String getConfiguredUrl(Context context) {
        SharedPreferences preferences = context.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        boolean useLocal = preferences.getBoolean(KEY_USE_LOCAL, true);
        boolean useHttps = preferences.getBoolean(KEY_USE_HTTPS, false);
        String address = preferences.getString(KEY_IP_ADDRESS, legacyIpAddress(preferences));
        try {
            return buildUrl(useLocal, startupPage(preferences), useHttps, address);
        } catch (IllegalArgumentException ignored) {
            return DEFAULT_URL;
        }
    }

    private static String startupPage(SharedPreferences preferences) {
        String page = preferences.getString(KEY_START_PAGE, null);
        if (PAGE_DISPLAY.equals(page) || PAGE_KEYPAD.equals(page) || PAGE_APP.equals(page)) return page;
        return preferences.getBoolean(KEY_LIVE_DISPLAY, true) ? PAGE_DISPLAY : PAGE_APP;
    }

    private static String legacyIpAddress(SharedPreferences preferences) {
        String legacy = preferences.getString(KEY_SERVER_URL, "");
        try {
            URI uri = new URI(legacy);
            String host = uri.getHost();
            if (host != null && !host.trim().isEmpty() && !host.equalsIgnoreCase(DEFAULT_HOST)) {
                return uri.getPort() > 0 ? host + ":" + uri.getPort() : host;
            }
        } catch (Exception ignored) {
            // Use the original project IP when migrating an invalid legacy value.
        }
        return DEFAULT_IP;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        enterImmersiveMode();
        setContentView(createContent());
        localSwitch.requestFocus();
    }

    private View createContent() {
        SharedPreferences preferences = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(Color.rgb(7, 24, 33));

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setPadding(dp(32), dp(20), dp(32), dp(20));
        root.setBackgroundColor(Color.rgb(7, 24, 33));
        scroll.addView(root, new ScrollView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        root.addView(text("DartScorator settings", 30, Color.WHITE), wrap());

        TextView help = text("Choose the server and the page shown when the app starts.",
                16, Color.rgb(169, 186, 189));
        LinearLayout.LayoutParams helpParams = wrap();
        helpParams.topMargin = dp(6);
        root.addView(help, helpParams);

        LinearLayout choices = new LinearLayout(this);
        choices.setOrientation(LinearLayout.HORIZONTAL);
        choices.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams choicesParams = wrap();
        choicesParams.topMargin = dp(14);
        root.addView(choices, choicesParams);

        localSwitch = optionSwitch("Use dartscorator.local", preferences.getBoolean(KEY_USE_LOCAL, true));
        choices.addView(localSwitch, switchParams());

        httpsSwitch = optionSwitch("Use HTTPS", preferences.getBoolean(KEY_USE_HTTPS, false));
        LinearLayout.LayoutParams httpsParams = switchParams();
        httpsParams.leftMargin = dp(30);
        choices.addView(httpsSwitch, httpsParams);

        TextView pageLabel = text("Startup page", 16, Color.rgb(169, 186, 189));
        LinearLayout.LayoutParams pageLabelParams = wrap();
        pageLabelParams.topMargin = dp(12);
        root.addView(pageLabel, pageLabelParams);

        pageGroup = new RadioGroup(this);
        pageGroup.setOrientation(RadioGroup.HORIZONTAL);
        pageGroup.setGravity(Gravity.CENTER);
        displayPage = pageOption("Display");
        keypadPage = pageOption("Keypad");
        appPage = pageOption("Full app");
        pageGroup.addView(displayPage, radioParams());
        pageGroup.addView(keypadPage, radioParams());
        pageGroup.addView(appPage, radioParams());
        String selectedPage = startupPage(preferences);
        (PAGE_KEYPAD.equals(selectedPage) ? keypadPage
                : PAGE_APP.equals(selectedPage) ? appPage : displayPage).setChecked(true);
        LinearLayout.LayoutParams pageParams = wrap();
        pageParams.topMargin = dp(4);
        root.addView(pageGroup, pageParams);

        hostInput = new EditText(this);
        hostInput.setTextColor(Color.WHITE);
        hostInput.setHintTextColor(Color.LTGRAY);
        hostInput.setBackgroundResource(R.drawable.tv_focus);
        hostInput.setSingleLine(true);
        hostInput.setText(preferences.getString(KEY_IP_ADDRESS, legacyIpAddress(preferences)));
        hostInput.setTextSize(19);
        hostInput.setHint("192.168.73.85 or 192.168.73.85:8080");
        hostInput.setInputType(android.text.InputType.TYPE_CLASS_TEXT
                | android.text.InputType.TYPE_TEXT_VARIATION_URI);
        LinearLayout.LayoutParams inputParams = new LinearLayout.LayoutParams(
                Math.min(dp(760), getResources().getDisplayMetrics().widthPixels - dp(64)), dp(58));
        inputParams.topMargin = dp(14);
        root.addView(hostInput, inputParams);

        urlPreview = text("", 17, Color.rgb(169, 230, 219));
        urlPreview.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams previewParams = wrap();
        previewParams.topMargin = dp(10);
        root.addView(urlPreview, previewParams);

        status = text("The selected address will be tested before it is saved.", 15,
                Color.rgb(169, 186, 189));
        status.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams statusParams = wrap();
        statusParams.topMargin = dp(8);
        root.addView(status, statusParams);

        progress = new ProgressBar(this);
        progress.setVisibility(View.GONE);
        LinearLayout.LayoutParams progressParams = new LinearLayout.LayoutParams(dp(30), dp(30));
        progressParams.topMargin = dp(8);
        root.addView(progress, progressParams);

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams actionsParams = wrap();
        actionsParams.topMargin = dp(10);
        root.addView(actions, actionsParams);

        testButton = button("Test connection");
        testButton.setOnClickListener(v -> test(false));
        actions.addView(testButton, buttonParams());

        saveButton = button("Test & save");
        saveButton.setOnClickListener(v -> test(true));
        LinearLayout.LayoutParams saveParams = buttonParams();
        saveParams.leftMargin = dp(16);
        actions.addView(saveButton, saveParams);

        Button cancel = button("Cancel");
        cancel.setOnClickListener(v -> finish());
        LinearLayout.LayoutParams cancelParams = buttonParams();
        cancelParams.leftMargin = dp(16);
        actions.addView(cancel, cancelParams);

        TextView remoteHint = text("Switches: OK toggles • Hold OK or press Menu to open settings • Back returns",
                13, Color.rgb(122, 143, 147));
        LinearLayout.LayoutParams hintParams = wrap();
        hintParams.topMargin = dp(14);
        root.addView(remoteHint, hintParams);

        View.OnClickListener update = v -> updateSelection();
        localSwitch.setOnClickListener(update);
        httpsSwitch.setOnClickListener(update);
        pageGroup.setOnCheckedChangeListener((group, checkedId) -> updateSelection());
        hostInput.setOnFocusChangeListener((v, hasFocus) -> {
            if (!hasFocus) updateSelection();
        });
        updateSelection();
        return scroll;
    }

    private void updateSelection() {
        boolean local = localSwitch.isChecked();
        hostInput.setEnabled(!local);
        hostInput.setAlpha(local ? 0.5f : 1.0f);
        try {
            urlPreview.setText("Selected URL: " + selectedUrl());
        } catch (IllegalArgumentException error) {
            urlPreview.setText("Selected URL: enter a valid IP address");
        }
    }

    private String selectedUrl() {
        return buildUrl(localSwitch.isChecked(), selectedPage(),
                httpsSwitch.isChecked(), hostInput.getText().toString());
    }

    private String selectedPage() {
        if (keypadPage.isChecked()) return PAGE_KEYPAD;
        if (appPage.isChecked()) return PAGE_APP;
        return PAGE_DISPLAY;
    }

    private static String buildUrl(boolean useLocal, String page, boolean useHttps, String address) {
        String authority = useLocal ? DEFAULT_HOST : (address == null ? "" : address.trim());
        if (authority.isEmpty()) throw new IllegalArgumentException("Enter an IP address.");
        if (authority.contains("://") || authority.contains("/") || authority.contains("?")) {
            throw new IllegalArgumentException("Enter only an IP address or hostname, with an optional port.");
        }
        String path = PAGE_KEYPAD.equals(page) ? "/keypad.html"
                : PAGE_APP.equals(page) ? "/index.html" : "/display.html";
        String candidate = (useHttps ? "https://" : "http://") + authority + path;
        return normalizeAndValidate(candidate);
    }

    private void test(boolean saveOnSuccess) {
        String normalized;
        try {
            normalized = selectedUrl();
        } catch (IllegalArgumentException error) {
            showStatus(error.getMessage(), true);
            return;
        }

        setBusy(true);
        showStatus("Testing " + normalized + " …", false);
        executor.execute(() -> {
            String error = checkConnection(normalized);
            mainHandler.post(() -> {
                setBusy(false);
                if (error == null) {
                    if (saveOnSuccess) {
                        getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit()
                                .putBoolean(KEY_USE_LOCAL, localSwitch.isChecked())
                                .putString(KEY_START_PAGE, selectedPage())
                                .putBoolean(KEY_USE_HTTPS, httpsSwitch.isChecked())
                                .putString(KEY_IP_ADDRESS, hostInput.getText().toString().trim())
                                .putString(KEY_SERVER_URL, normalized)
                                .apply();
                        showStatus("Connected. Startup page saved.", false);
                        mainHandler.postDelayed(this::finish, 650L);
                    } else {
                        showStatus("Connection successful. Select Test & save to apply it.", false);
                        saveButton.requestFocus();
                    }
                } else {
                    showStatus("Connection failed: " + error, true);
                    testButton.requestFocus();
                }
            });
        });
    }

    private static String normalizeAndValidate(String candidate) {
        try {
            URI uri = new URI(candidate);
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            if (!scheme.equals("http") && !scheme.equals("https")) {
                throw new IllegalArgumentException("Only HTTP and HTTPS addresses are supported.");
            }
            if (uri.getHost() == null || uri.getHost().trim().isEmpty() || uri.getUserInfo() != null) {
                throw new IllegalArgumentException("Enter a valid IP address or hostname.");
            }
            if (uri.getPort() < -1 || uri.getPort() > 65535) {
                throw new IllegalArgumentException("The port number is invalid.");
            }
            return uri.normalize().toASCIIString();
        } catch (IllegalArgumentException error) {
            throw error;
        } catch (Exception error) {
            throw new IllegalArgumentException("Enter a valid server address.");
        }
    }

    private static String checkConnection(String address) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(address).openConnection();
            connection.setConnectTimeout(5_000);
            connection.setReadTimeout(5_000);
            connection.setInstanceFollowRedirects(true);
            connection.setRequestMethod("GET");
            connection.setRequestProperty("User-Agent", "DartScorator-TV/1.1");
            int code = connection.getResponseCode();
            if (code >= 100 && code <= 399) return null;
            return "server returned HTTP " + code;
        } catch (javax.net.ssl.SSLException error) {
            return "HTTPS certificate could not be verified";
        } catch (java.net.UnknownHostException error) {
            return "hostname not found";
        } catch (java.net.SocketTimeoutException error) {
            return "server timed out";
        } catch (Exception error) {
            String message = error.getMessage();
            return message == null || message.trim().isEmpty() ? "server is unavailable" : message;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private void setBusy(boolean busy) {
        progress.setVisibility(busy ? View.VISIBLE : View.GONE);
        localSwitch.setEnabled(!busy);
        httpsSwitch.setEnabled(!busy);
        displayPage.setEnabled(!busy);
        keypadPage.setEnabled(!busy);
        appPage.setEnabled(!busy);
        hostInput.setEnabled(!busy && !localSwitch.isChecked());
        testButton.setEnabled(!busy);
        saveButton.setEnabled(!busy);
    }

    private void showStatus(String message, boolean error) {
        status.setText(message);
        status.setTextColor(error ? Color.rgb(255, 133, 143) : Color.rgb(169, 230, 219));
    }

    @Override
    public boolean onKeyUp(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            finish();
            return true;
        }
        return super.onKeyUp(keyCode, event);
    }

    @Override
    protected void onDestroy() {
        executor.shutdownNow();
        mainHandler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) enterImmersiveMode();
    }

    private void enterImmersiveMode() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    private Switch optionSwitch(String value, boolean checked) {
        Switch option = new Switch(this);
        option.setText(value);
        option.setTextSize(17);
        option.setTextColor(Color.WHITE);
        option.setChecked(checked);
        option.setFocusable(true);
        option.setBackgroundResource(R.drawable.tv_focus);
        option.setPadding(dp(12), dp(6), dp(12), dp(6));
        return option;
    }

    private RadioButton pageOption(String value) {
        RadioButton option = new RadioButton(this);
        option.setId(View.generateViewId());
        option.setText(value);
        option.setTextSize(17);
        option.setTextColor(Color.WHITE);
        option.setFocusable(true);
        option.setBackgroundResource(R.drawable.tv_focus);
        option.setPadding(dp(12), dp(6), dp(12), dp(6));
        return option;
    }

    private TextView text(String value, int sp, int color) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(sp);
        view.setTextColor(color);
        return view;
    }

    private Button button(String value) {
        Button button = new Button(this);
        button.setText(value);
        button.setTextSize(16);
        button.setAllCaps(false);
        button.setFocusable(true);
        button.setTextColor(Color.WHITE);
        button.setBackgroundResource(R.drawable.tv_focus);
        button.setMinWidth(dp(160));
        return button;
    }

    private LinearLayout.LayoutParams wrap() {
        return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT);
    }

    private LinearLayout.LayoutParams switchParams() {
        return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(56));
    }

    private RadioGroup.LayoutParams radioParams() {
        RadioGroup.LayoutParams params = new RadioGroup.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(56));
        params.setMargins(dp(4), 0, dp(4), 0);
        return params;
    }

    private LinearLayout.LayoutParams buttonParams() {
        return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(56));
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
