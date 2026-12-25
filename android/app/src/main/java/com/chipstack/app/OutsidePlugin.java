package com.chipstack.app;

import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.pm.verify.domain.DomainVerificationManager;
import android.content.pm.verify.domain.DomainVerificationUserState;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Base64;
import android.view.WindowManager;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/**
 * The five things the photo count needs from Android and a web page cannot do.
 *
 * 1. Open a page in the BROWSER. An ordinary link to claude.ai may be caught by the
 *    Claude app, whose viewer hands a page neither the camera nor, perhaps, pictures.
 *    So the page is sent to the browser by name, and as a Custom Tab: it slides in over
 *    ChipStack, shares the browser's sign-in, and is gone again when the count comes back.
 * 2. Say whether links to our own web address open this app straight away. Android only
 *    does that for a domain that vouches for the app, which github.io cannot, or after
 *    the user has switched it on - which this can show the way to.
 * 3. Show Android's page about this app. A camera permission that was refused twice is
 *    never asked for again: from then on that page is the only place to allow it.
 * 4. Hand a picture to another app. The web view knows no share sheet, and a stack that was
 *    counted wrong is only good for something if its picture can be sent to somebody.
 * 5. Keep the screen on. A walk round the table with the camera is a minute in which nobody
 *    touches the phone, and whether the web view grants a page a wake lock is not certain.
 */
@CapacitorPlugin(name = "Outside")
public class OutsidePlugin extends Plugin {

    private static final String HOST = "ndre-droid.github.io";

    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || !url.startsWith("https://")) {
            call.reject("https only");
            return;
        }
        Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        view.addCategory(Intent.CATEGORY_BROWSABLE);
        // this extra, even empty, is what turns a browser window into a Custom Tab
        Bundle tab = new Bundle();
        tab.putBinder("android.support.customtabs.extra.SESSION", null);
        view.putExtras(tab);
        view.putExtra("android.support.customtabs.extra.TOOLBAR_COLOR", 0xFF0B1412);
        view.putExtra("android.support.customtabs.extra.TITLE_VISIBILITY", 1);
        String browser = browser();
        if (browser != null) view.setPackage(browser);
        try {
            getActivity().startActivity(view);
        } catch (ActivityNotFoundException gone) {
            view.setPackage(null);
            try {
                getActivity().startActivity(view);
            } catch (ActivityNotFoundException none) {
                call.reject("no browser");
                return;
            }
        }
        call.resolve();
    }

    /** The browser the user has chosen; Chrome if Android would ask; null to let it ask. */
    private String browser() {
        PackageManager pm = getContext().getPackageManager();
        Intent any = new Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com/"));
        any.addCategory(Intent.CATEGORY_BROWSABLE);
        ResolveInfo to = pm.resolveActivity(any, PackageManager.MATCH_DEFAULT_ONLY);
        String name = to != null && to.activityInfo != null ? to.activityInfo.packageName : null;
        if (name != null && !name.equals("android") && !name.equals(getContext().getPackageName())) return name;
        try {
            pm.getPackageInfo("com.android.chrome", 0);
            return "com.android.chrome";
        } catch (PackageManager.NameNotFoundException none) {
            return null;
        }
    }

    /** "on", "off", or "unknown" where Android has no such switch (before 12). */
    @PluginMethod
    public void links(PluginCall call) {
        String state = "unknown";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                DomainVerificationManager m = getContext().getSystemService(DomainVerificationManager.class);
                DomainVerificationUserState us = m.getDomainVerificationUserState(getContext().getPackageName());
                if (us != null) {
                    Integer host = us.getHostToStateMap().get(HOST);
                    boolean on = us.isLinkHandlingAllowed() && host != null
                            && host != DomainVerificationUserState.DOMAIN_STATE_NONE;
                    state = on ? "on" : "off";
                }
            } catch (Exception ignored) {
                // a phone maker's Android without it: nothing to offer
            }
        }
        JSObject out = new JSObject();
        out.put("state", state);
        call.resolve(out);
    }

    @PluginMethod
    public void shareImage(PluginCall call) {
        String data = call.getString("data", "");
        String name = call.getString("name", "chipstack.jpg");
        if (data == null || data.isEmpty() || name == null) {
            call.reject("nothing to share");
            return;
        }
        try {
            // one picture at a time: the last one has been sent or not, it is not needed any more
            File dir = new File(getContext().getCacheDir(), "shared");
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete();
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("no room");
            File file = new File(dir, name.replaceAll("[^A-Za-z0-9._+-]", "_"));
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(Base64.decode(data, Base64.DEFAULT));
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("image/jpeg");
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.setClipData(ClipData.newRawUri("", uri));
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(Intent.createChooser(send, null));
            call.resolve();
        } catch (IOException | IllegalArgumentException | ActivityNotFoundException e) {
            call.reject(e.getMessage());
        }
    }

    /** As long as this is on, the screen does not go dark while the app is in front. */
    @PluginMethod
    public void keepOn(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    /** Android's page about this app, with its permissions. */
    @PluginMethod
    public void appSettings(PluginCall call) {
        Uri self = Uri.parse("package:" + getContext().getPackageName());
        getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, self));
        call.resolve();
    }

    /** Android's own page "Open by default" for this app. */
    @PluginMethod
    public void linkSettings(PluginCall call) {
        Context c = getContext();
        Uri self = Uri.parse("package:" + c.getPackageName());
        Intent page = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                ? new Intent(Settings.ACTION_APP_OPEN_BY_DEFAULT_SETTINGS, self)
                : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, self);
        try {
            getActivity().startActivity(page);
        } catch (ActivityNotFoundException missing) {
            getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, self));
        }
        call.resolve();
    }
}
