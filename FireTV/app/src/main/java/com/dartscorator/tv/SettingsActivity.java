package com.dartscorator.tv;

import android.app.Activity;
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
    private static final String DEFAULT_URL = "http://192.168.73.85";

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private EditText urlInput;
    private TextView status;
    private ProgressBar progress;
    private Button testButton;
    private Button saveButton;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        enterImmersiveMode();
        setContentView(createContent());
        urlInput.requestFocus();
    }

    private View createContent() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setPadding(dp(72), dp(32), dp(72), dp(32));
        root.setBackgroundColor(Color.rgb(7, 24, 33));

        TextView title = text("Server settings", 30, Color.WHITE);
        root.addView(title, wrap());

        TextView help = text("Enter an HTTP or HTTPS address. IP addresses and .local hostnames are supported.",
                17, Color.rgb(169, 186, 189));
        help.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams helpParams = wrap();
        helpParams.topMargin = dp(10);
        root.addView(help, helpParams);

        urlInput = new EditText(this);
        urlInput.setSingleLine(true);
        urlInput.setText(getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .getString(KEY_SERVER_URL, DEFAULT_URL));
        urlInput.setTextSize(20);
        urlInput.setSelectAllOnFocus(false);
        urlInput.setHint("http://dartscorator.local");
        urlInput.setInputType(android.text.InputType.TYPE_CLASS_TEXT
                | android.text.InputType.TYPE_TEXT_VARIATION_URI);
        LinearLayout.LayoutParams inputParams = new LinearLayout.LayoutParams(
                Math.min(dp(760), getResources().getDisplayMetrics().widthPixels - dp(144)), dp(64));
        inputParams.topMargin = dp(24);
        root.addView(urlInput, inputParams);

        status = text("The address will be tested before it is saved.", 16,
                Color.rgb(169, 186, 189));
        status.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams statusParams = wrap();
        statusParams.topMargin = dp(14);
        root.addView(status, statusParams);

        progress = new ProgressBar(this);
        progress.setVisibility(View.GONE);
        LinearLayout.LayoutParams progressParams = new LinearLayout.LayoutParams(dp(34), dp(34));
        progressParams.topMargin = dp(12);
        root.addView(progress, progressParams);

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams actionsParams = wrap();
        actionsParams.topMargin = dp(18);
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

        TextView remoteHint = text("Remote: hold OK or press Menu to open this screen • Back returns to DartScorator",
                14, Color.rgb(122, 143, 147));
        LinearLayout.LayoutParams hintParams = wrap();
        hintParams.topMargin = dp(24);
        root.addView(remoteHint, hintParams);
        return root;
    }

    private void test(boolean saveOnSuccess) {
        String normalized;
        try {
            normalized = normalizeAndValidate(urlInput.getText().toString());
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
                                .putString(KEY_SERVER_URL, normalized).apply();
                        showStatus("Connected. Server address saved.", false);
                        mainHandler.postDelayed(this::finish, 650L);
                    } else {
                        showStatus("Connection successful. Select Test & save to use this server.", false);
                        saveButton.requestFocus();
                    }
                } else {
                    showStatus("Connection failed: " + error, true);
                    testButton.requestFocus();
                }
            });
        });
    }

    private static String normalizeAndValidate(String value) {
        String candidate = value == null ? "" : value.trim();
        if (candidate.isEmpty()) throw new IllegalArgumentException("Enter a server address.");
        if (!candidate.contains("://")) candidate = "http://" + candidate;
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
            throw new IllegalArgumentException("Enter a valid server URL.");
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
            connection.setRequestProperty("User-Agent", "DartScorator-TV/1.0");
            int code = connection.getResponseCode();
            if (code >= 100 && code <= 599) return null;
            return "unexpected response from server";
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
        urlInput.setEnabled(!busy);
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
        button.setMinWidth(dp(160));
        return button;
    }

    private LinearLayout.LayoutParams wrap() {
        return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT);
    }

    private LinearLayout.LayoutParams buttonParams() {
        return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(58));
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
