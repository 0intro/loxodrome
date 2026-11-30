package fr.loxodrome.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Whether the activity was built from saved state (docs/android.md "Coming
 * back where the pilot was"): after the WebView's renderer died and
 * MainActivity rebuilt it, or after Android ended the process behind
 * another app and the pilot came back to the task, from the launcher too.
 * Answered once: a reload of the page in the same activity is a fresh
 * start, and so is a file or a share opened to the app
 * (MainActivity.onNewIntent), a first launch and one after a force stop.
 * The page asks at boot, through native/resume.ts, and comes back where the
 * pilot was (state/resume.svelte.ts).
 */
@CapacitorPlugin(name = "Resume")
public class ResumePlugin extends Plugin {

    @PluginMethod
    public void restored(PluginCall call) {
        boolean restored = false;
        if (getActivity() instanceof MainActivity) {
            MainActivity activity = (MainActivity) getActivity();
            restored = activity.restored;
            activity.restored = false;
        }
        JSObject ret = new JSObject();
        ret.put("restored", restored);
        call.resolve(ret);
    }
}
