package com.chipstack.app;

import android.content.ActivityNotFoundException;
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

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The two things the photo count needs from Android and a web page cannot do.
 *
 * 1. Open a page in the BROWSER. An ordinary link to claude.ai may be caught by the
 *    Claude app, whose viewer hands a page neither the camera nor, perhaps, pictures.
 *    So the page is sent to the browser by name, and as a Custom Tab: it slides in over
 *    ChipStack, shares the browser's sign-in, and is gone again when the count comes back.
 * 2. Say whether links to our own web address open this app straight away. Android only
 *    does that for a domain that vouches for the app, which github.io cannot, or after
 *    the user has switched it on - which this can show the way to.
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
