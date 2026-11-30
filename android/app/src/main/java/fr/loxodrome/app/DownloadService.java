package fr.loxodrome.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.PluginCall;

/**
 * The downloads of Offline data with the screen off (docs/android.md, "The
 * download service"): a foreground service of type dataSync that runs while
 * the web app's download queue works. The WebView streams the packs
 * itself, and a foreground service is what keeps the process out
 * of the cached-app freezer and lets its network through Doze, so a stream
 * goes on with the screen off.
 *
 * The notification's words arrive from JS (the app's words live in the web
 * catalogs),
 * refreshed at most once a second while the queue works. Its Stop all ends
 * the service at once and tells the queue through DownloadPlugin, and a tap
 * opens Offline data.
 *
 * Android 15 caps dataSync at six hours in a day: onTimeout stops the
 * service within the seconds the system allows, and the queue rests until
 * the app is on screen again, which resets the cap. stopWithTask: a task
 * swiped away takes the queue with its page, and the service goes with it.
 *
 * Like the recorder's, this service must take no partial wake lock: Android
 * vitals counts one held under a foreground service (docs/android.md).
 */
public class DownloadService extends Service {

    static final String ACTION_SHOW = "fr.loxodrome.app.downloads.SHOW";
    static final String ACTION_STOP_ALL = "fr.loxodrome.app.downloads.STOP_ALL";

    static final String EXTRA_TITLE = "title";
    static final String EXTRA_TEXT = "text";
    static final String EXTRA_PROGRESS = "progress";
    static final String EXTRA_STOP_LABEL = "stopLabel";
    static final String EXTRA_CHANNEL = "channel";

    static final String CHANNEL_ID = "downloads";
    /** The run's end, which alerts where the running card stays silent. */
    static final String DONE_CHANNEL_ID = "downloads_done";
    /** Beside the recording's 1001 and the reminder's 1002. */
    static final int NOTIF_ID = 1003;
    /** What the shell says once the service has gone: a wait that outlasted
     *  it, the page's death, or the run's end. */
    static final int NOTICE_ID = 1004;

    private static volatile boolean running = false;
    private static volatile DownloadService live;

    /** Guards the start's handshake between the plugin's thread and the
     *  main one: the page's start is answered once the card is up (or the
     *  system refused it), and a stop asked meanwhile waits for that,
     *  since a service started in the foreground and stopped before its
     *  startForeground crashes the app. */
    static final Object LOCK = new Object();
    /** The page's start, answered by onStartCommand. */
    static PluginCall pendingStart;
    /** A stop asked while the start was out. */
    static boolean stopWhenUp;

    private String title = "Downloads";
    private String text = "";
    private int progress = -1;
    private String stopLabel = "Stop";
    private boolean foreground = false;

    static boolean isRunning() {
        return running;
    }

    /** The running service's words, from the plugin's thread to the main
     *  one, where the service lives. */
    static void update(String title, String text, int progress) {
        new Handler(Looper.getMainLooper()).post(() -> {
            DownloadService s = live;
            if (s == null || !s.foreground) {
                return;
            }
            s.title = title;
            s.text = text;
            s.progress = progress;
            post(s, NOTIF_ID, s.build());
        });
    }

    /** Post `n` under `id` where the pilot allows notifications (asked from
     *  Android 13). Refused, the running service's card shows in the task
     *  manager alone. */
    static void post(Context ctx, int id, Notification n) {
        if (
            Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            return;
        }
        NotificationManagerCompat.from(ctx).notify(id, n);
    }

    /** Creating a channel that exists renames it and keeps what the pilot
     *  set for it in Android's settings. */
    static void createChannel(Context ctx, String name) {
        if (Build.VERSION.SDK_INT < 26) {
            return;
        }
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, name, NotificationManager.IMPORTANCE_LOW);
        ch.setShowBadge(false);
        ctx.getSystemService(NotificationManager.class).createNotificationChannel(ch);
    }

    /** The channel as the page named it, created under the shell's own name
     *  only where it is missing: Stop all and a restart carry no name, and
     *  creating it again would rename it. */
    static void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT >= 26 && ctx.getSystemService(NotificationManager.class).getNotificationChannel(CHANNEL_ID) == null) {
            createChannel(ctx, "Downloads");
        }
    }

    /** The tap: the app, opened on Offline data (DownloadPlugin reads the
     *  extra). */
    static PendingIntent openIntent(Context ctx, int requestCode) {
        Intent tap = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        if (tap == null) {
            return null;
        }
        tap.putExtra(DownloadPlugin.EXTRA_OPEN_OFFLINE, true);
        return PendingIntent.getActivity(ctx, requestCode, tap, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** A notice in the service's place, dismissed by a tap, which opens
     *  Offline data. With `doneChannel` it says the run's end, on a channel
     *  of its own of that name, which alerts. */
    static void notice(Context ctx, String title, String text, String doneChannel) {
        String channel = CHANNEL_ID;
        if (doneChannel != null) {
            channel = DONE_CHANNEL_ID;
            if (Build.VERSION.SDK_INT >= 26) {
                ctx
                    .getSystemService(NotificationManager.class)
                    .createNotificationChannel(new NotificationChannel(DONE_CHANNEL_ID, doneChannel, NotificationManager.IMPORTANCE_DEFAULT));
            }
        }
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, channel)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(openIntent(ctx, 5))
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_STATUS);
        post(ctx, NOTICE_ID, b.build());
    }

    @Override
    public void onCreate() {
        super.onCreate();
        live = this;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        if (ACTION_SHOW.equals(action)) {
            title = textOf(intent, EXTRA_TITLE, title);
            text = textOf(intent, EXTRA_TEXT, text);
            progress = intent.getIntExtra(EXTRA_PROGRESS, -1);
            stopLabel = textOf(intent, EXTRA_STOP_LABEL, stopLabel);
            createChannel(this, textOf(intent, EXTRA_CHANNEL, "Downloads"));
        } else {
            ensureChannel(this);
        }
        // Started through startForegroundService, so the notification goes up
        // FIRST in every branch, Stop all's included.
        boolean up = ensureForeground();
        PluginCall answer = null;
        boolean stopNow = false;
        if (ACTION_SHOW.equals(action)) {
            synchronized (LOCK) {
                answer = pendingStart;
                pendingStart = null;
                stopNow = stopWhenUp;
                stopWhenUp = false;
            }
        }
        if (!up) {
            teardown(startId);
            if (answer != null) {
                answer.reject("refused");
            }
            return START_NOT_STICKY;
        }
        if (ACTION_STOP_ALL.equals(action)) {
            DownloadPlugin.emitStopAll();
            teardown(startId);
            return START_NOT_STICKY;
        }
        if (!ACTION_SHOW.equals(action) || stopNow) {
            // A restart finds its queue gone with the page it lived in, and a
            // stop asked while the start was out goes now the card is up:
            // the start hears that its service is down.
            teardown(startId);
            if (answer != null) {
                answer.resolve(answerUp(false));
            }
            return START_NOT_STICKY;
        }
        running = true;
        // A new run: what the last one's notice said no longer stands.
        NotificationManagerCompat.from(this).cancel(NOTICE_ID);
        if (answer != null) {
            answer.resolve(answerUp(true));
        }
        return START_NOT_STICKY;
    }

    private static JSObject answerUp(boolean up) {
        JSObject o = new JSObject();
        o.put("up", up);
        return o;
    }

    /** Android 15's cap on dataSync, six hours in a day: the service stops
     *  within the seconds the system allows, the queue rests, and a notice
     *  says how to resume. */
    @Override
    public void onTimeout(int startId, int fgsType) {
        // On screen the page starts the service again, Android's count
        // starting over with the app in front: no notice then.
        boolean shown = DownloadPlugin.onScreen();
        DownloadPlugin.emitTimeout();
        teardown(-1);
        if (!shown) {
            DownloadPlugin.pausedNotice(this);
        }
    }

    @Override
    public void onDestroy() {
        running = false;
        foreground = false;
        live = null;
        // An update the main thread ran after the system took the card down
        // posted it again, an ongoing card with no service: this is the last
        // word.
        NotificationManagerCompat.from(this).cancel(NOTIF_ID);
        super.onDestroy();
    }

    /** Take the card down and stop, unless a start came after `startId`
     *  that this instance has yet to see (stopSelfResult): stopped before
     *  its startForeground, that start would crash the app. -1, Android's
     *  time limit, stops whatever came. */
    private void teardown(int startId) {
        running = false;
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        foreground = false;
        if (startId < 0) {
            stopSelf();
        } else {
            stopSelfResult(startId);
        }
    }

    private static String textOf(Intent intent, String key, String fallback) {
        String s = intent.getStringExtra(key);
        return s == null ? fallback : s;
    }

    private Notification build() {
        Intent stop = new Intent(this, DownloadService.class).setAction(ACTION_STOP_ALL);
        // getForegroundService: a stale notification's Stop all after a
        // process kill would make getService a background service start,
        // which throws.
        PendingIntent stopPi = Build.VERSION.SDK_INT >= 26
            ? PendingIntent.getForegroundService(this, 4, stop, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
            : PendingIntent.getService(this, 4, stop, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(title)
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setShowWhen(false)
            .setContentIntent(openIntent(this, 3))
            .addAction(0, stopLabel, stopPi)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        if (progress >= 0) {
            b.setProgress(100, Math.min(100, progress), false);
        }
        if (Build.VERSION.SDK_INT >= 31) {
            b.setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE);
        }
        return b.build();
    }

    /** Whether the notification is up. The system refuses it here without
     *  the dataSync permission (API 34+), or past Android 15's time limit:
     *  a start from the background (API 31+) has thrown earlier, in the
     *  plugin's startForegroundService. */
    private boolean ensureForeground() {
        if (foreground) {
            post(this, NOTIF_ID, build());
            return true;
        }
        int type = Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC : 0;
        try {
            ServiceCompat.startForeground(this, NOTIF_ID, build(), type);
        } catch (SecurityException | IllegalStateException e) {
            Logger.error("Downloads: foreground service refused", e);
            return false;
        }
        foreground = true;
        return true;
    }
}
