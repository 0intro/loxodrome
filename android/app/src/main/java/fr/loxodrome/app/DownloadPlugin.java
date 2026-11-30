package fr.loxodrome.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.lifecycle.Lifecycle;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * The web app's handle on the download service (DownloadService, its
 * contract in docs/android.md "The download service", the web side in
 * $lib/native/downloads.ts + $lib/state/offlineService.svelte.ts), and the
 * network's metered reading the queue's mobile-data rule reads: Android's
 * NOT_METERED capability, so a phone hotspot reads as metered.
 *
 * The service reaches the page through the static seam below, the recorder's
 * way: `instance` is the plugin of the live bridge, set at load() and
 * cleared by handleOnDestroy() and by webDied(). The queue lives in the page,
 * so a page that goes ends the service, with a notice saying how to resume
 * (the words given at the start, from the web catalogs).
 */
@CapacitorPlugin(
    name = "Downloads",
    permissions = {
        @Permission(alias = DownloadPlugin.ALIAS_NOTIFICATIONS, strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class DownloadPlugin extends Plugin {

    static final String ALIAS_NOTIFICATIONS = "notifications";

    /** The tap's extra: open Offline data. */
    static final String EXTRA_OPEN_OFFLINE = "fr.loxodrome.app.OPEN_OFFLINE";

    private static final String EVENT_STOP_ALL = "stopAll";
    private static final String EVENT_TIMEOUT = "timeout";
    private static final String EVENT_OPEN = "open";
    private static final String EVENT_NETWORK = "network";

    private static volatile DownloadPlugin instance;
    private static volatile String pausedTitle;
    private static volatile String pausedText;

    private ConnectivityManager.NetworkCallback network;

    @Override
    public void load() {
        instance = this;
        watchNetwork();
        readOpen(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        readOpen(intent);
    }

    @Override
    protected void handleOnDestroy() {
        if (network != null) {
            ConnectivityManager cm = getContext().getSystemService(ConnectivityManager.class);
            try {
                cm.unregisterNetworkCallback(network);
            } catch (IllegalArgumentException e) {
                // The registration had failed in load().
            }
            network = null;
        }
        if (instance == this) {
            webDied(getContext());
        }
        super.handleOnDestroy();
    }

    /** The page is gone (a dead renderer's rebuild, the activity's end), and
     *  the queue with it: the service stops, and a notice says how to resume
     *  what the parts kept. */
    static void webDied(Context ctx) {
        instance = null;
        synchronized (DownloadService.LOCK) {
            if (DownloadService.pendingStart != null) {
                // Stopped before its startForeground, a service started in
                // the foreground crashes the app: it stops once its card is up.
                DownloadService.stopWhenUp = true;
            } else if (DownloadService.isRunning()) {
                ctx.stopService(new Intent(ctx, DownloadService.class));
            } else {
                return;
            }
        }
        pausedNotice(ctx);
    }

    /** Whether the app is on screen: a page alive in a started activity. */
    static boolean onScreen() {
        DownloadPlugin p = instance;
        if (p == null) {
            return false;
        }
        AppCompatActivity a = p.getActivity();
        return a != null && a.getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED);
    }

    /** "Downloads paused. Open Loxodrome to resume.", in the words the
     *  page gave at the start. */
    static void pausedNotice(Context ctx) {
        String title = pausedTitle;
        String text = pausedText;
        if (title != null && text != null) {
            DownloadService.notice(ctx, title, text, null);
        }
    }

    static void emitStopAll() {
        DownloadPlugin p = instance;
        if (p != null) {
            p.notifyListeners(EVENT_STOP_ALL, new JSObject());
        }
    }

    static void emitTimeout() {
        DownloadPlugin p = instance;
        if (p != null) {
            p.notifyListeners(EVENT_TIMEOUT, new JSObject());
        }
    }

    /** A tap on the service's notification or a notice: retained, so a page
     *  the tap started hears it once its listener is in. */
    private void readOpen(Intent intent) {
        if (intent != null && intent.getBooleanExtra(EXTRA_OPEN_OFFLINE, false)) {
            intent.removeExtra(EXTRA_OPEN_OFFLINE);
            notifyListeners(EVENT_OPEN, new JSObject(), true);
        }
    }

    // --- The service ------------------------------------------------------

    @PluginMethod
    public void start(PluginCall call) {
        Context ctx = getContext();
        JSObject paused = call.getObject("paused");
        if (paused != null) {
            pausedTitle = paused.getString("title");
            pausedText = paused.getString("text");
        }
        Intent i = new Intent(ctx, DownloadService.class).setAction(DownloadService.ACTION_SHOW);
        i.putExtra(DownloadService.EXTRA_TITLE, call.getString("title", ""));
        i.putExtra(DownloadService.EXTRA_TEXT, call.getString("text", ""));
        Integer progress = call.getInt("progress", -1);
        i.putExtra(DownloadService.EXTRA_PROGRESS, progress == null ? -1 : progress.intValue());
        i.putExtra(DownloadService.EXTRA_STOP_LABEL, call.getString("stopLabel", "Stop"));
        i.putExtra(DownloadService.EXTRA_CHANNEL, call.getString("channel", "Downloads"));
        synchronized (DownloadService.LOCK) {
            if (DownloadService.pendingStart != null) {
                call.reject("busy");
                return;
            }
            // Answered by the service once its card is up, or refused there.
            DownloadService.pendingStart = call;
            DownloadService.stopWhenUp = false;
        }
        try {
            ContextCompat.startForegroundService(ctx, i);
        } catch (IllegalStateException | SecurityException e) {
            // From the background (API 31+) the system refuses the start: the
            // page keeps the screen awake instead.
            synchronized (DownloadService.LOCK) {
                DownloadService.pendingStart = null;
            }
            call.reject("refused");
        }
    }

    /** Whether a service runs or is starting, which a page that just loaded
     *  did not ask for: a reload leaves the old page's behind, or its start
     *  still out, which a stop then takes down once its card is up. */
    @PluginMethod
    public void running(PluginCall call) {
        JSObject out = new JSObject();
        synchronized (DownloadService.LOCK) {
            out.put("running", DownloadService.isRunning() || DownloadService.pendingStart != null);
        }
        call.resolve(out);
    }

    @PluginMethod
    public void update(PluginCall call) {
        Integer progress = call.getInt("progress", -1);
        DownloadService.update(call.getString("title", ""), call.getString("text", ""), progress == null ? -1 : progress);
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Context ctx = getContext();
        synchronized (DownloadService.LOCK) {
            if (DownloadService.pendingStart != null) {
                // Stopped before its startForeground, a service started in
                // the foreground crashes the app: it stops once its card is up.
                DownloadService.stopWhenUp = true;
            } else {
                ctx.stopService(new Intent(ctx, DownloadService.class));
            }
        }
        JSObject notice = call.getObject("notice");
        if (notice != null) {
            String title = notice.getString("title");
            String text = notice.getString("text");
            if (title != null && text != null) {
                DownloadService.notice(ctx, title, text, notice.getString("doneChannel"));
            }
        }
        call.resolve();
    }

    /** Ask for notifications, the system's question from Android 13, and
     *  resolve whatever the answer: a refusal hides the cards alone, and the
     *  downloads run on. */
    @PluginMethod
    public void askNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState(ALIAS_NOTIFICATIONS) == PermissionState.GRANTED) {
            call.resolve();
            return;
        }
        requestPermissionForAlias(ALIAS_NOTIFICATIONS, call, "notificationsCallback");
    }

    @PermissionCallback
    private void notificationsCallback(PluginCall call) {
        call.resolve();
    }

    // --- The network ------------------------------------------------------

    /** Whether `caps` costs by the byte. Null caps, the network gone, read
     *  as unmetered: the queue then waits for the network. */
    private static boolean isMetered(NetworkCapabilities caps) {
        return caps != null && !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED);
    }

    @PluginMethod
    public void metered(PluginCall call) {
        ConnectivityManager cm = getContext().getSystemService(ConnectivityManager.class);
        JSObject out = new JSObject();
        out.put("metered", cm != null && isMetered(cm.getNetworkCapabilities(cm.getActiveNetwork())));
        call.resolve(out);
    }

    private void emitNetwork(boolean metered) {
        JSObject o = new JSObject();
        o.put("metered", metered);
        notifyListeners(EVENT_NETWORK, o);
    }

    private void watchNetwork() {
        ConnectivityManager cm = getContext().getSystemService(ConnectivityManager.class);
        if (cm == null) {
            return;
        }
        network = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onCapabilitiesChanged(Network n, NetworkCapabilities caps) {
                emitNetwork(isMetered(caps));
            }

            @Override
            public void onLost(Network n) {
                emitNetwork(false);
            }
        };
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                cm.registerDefaultNetworkCallback(network, new Handler(Looper.getMainLooper()));
            } else {
                cm.registerDefaultNetworkCallback(network);
            }
        } catch (RuntimeException e) {
            // Too many callbacks, or the permission missing: the page reads
            // the browser's connection type instead.
            network = null;
        }
    }
}
