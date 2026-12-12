package com.chipstack.app;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;


import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;

/**
 * What the Sonos speakers in this Wi-Fi are playing, for the TV's music bubble
 * (lib/nowPlaying.ts) — SoundCloud, Spotify, radio … whatever runs on Sonos.
 *
 * Deliberately NO notification access / media-session reading: Google Play Protect
 * blocks installing a sideloaded APK that declares a NotificationListenerService
 * ("App blocked to protect your device"). Sonos needs no sensitive permission.
 *
 * get() answers the shape of nowPlayingCore.ts' Raw; `art` is a small JPEG data URL.
 */
@CapacitorPlugin(name = "NowPlaying")
public class NowPlayingPlugin extends Plugin {

    private static final int ART_PX = 96;

    private String artKey = null;
    private String artData = null;
    private int artTries = 0;

    @PluginMethod
    public void access(PluginCall call) {
        JSObject r = new JSObject();
        r.put("access", true); // nothing to grant for Sonos
        call.resolve(r);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        call.resolve(); // nothing to open: Sonos needs no permission
    }

    private SonosReader sonos;

    @PluginMethod
    public void get(PluginCall call) {
        if (sonos == null) sonos = new SonosReader(getContext());
        SonosReader.Song sn = null;
        try { sn = sonos.read(); } catch (Exception ignored) { /* no Wi-Fi etc. */ }
        if (sn == null) {
            JSObject r = new JSObject();
            r.put("access", true);
            call.resolve(r);
            return;
        }
        call.resolve(fromSonos(sn));
    }

    private JSObject fromSonos(SonosReader.Song sn) {
        JSObject r = new JSObject();
        SonosReader.put(r, sn);
        String key = "sonos|" + sn.title + "|" + sn.artist + "|" + sn.artUrl;
        if (!key.equals(artKey) || artData == null) {
            if (!key.equals(artKey)) artTries = 0;
            artKey = key;
            artData = null;
            if (sn.artUrl != null && artTries < 3) {
                artTries++;
                try {
                    byte[] b = SonosReader.fetch(sn.artUrl, null, null, 2 * 1024 * 1024);
                    artData = toDataUrl(BitmapFactory.decodeByteArray(b, 0, b.length));
                } catch (Exception ignored) { /* no cover then */ }
            }
        }
        if (artData != null) r.put("art", artData);
        return r;
    }

    /** Centre square, shrunk: a few KB is all the mirrored state should carry. */
    private static String toDataUrl(Bitmap b) {
        if (b == null) return null;
        try {
            int side = Math.min(b.getWidth(), b.getHeight());
            Bitmap sq = Bitmap.createBitmap(b, (b.getWidth() - side) / 2, (b.getHeight() - side) / 2, side, side);
            Bitmap small = Bitmap.createScaledBitmap(sq, ART_PX, ART_PX, true);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            small.compress(Bitmap.CompressFormat.JPEG, 70, out);
            return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) {
            return null;
        }
    }
}
