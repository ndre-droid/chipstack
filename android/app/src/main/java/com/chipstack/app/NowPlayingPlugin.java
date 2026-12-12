package com.chipstack.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Base64;

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.util.List;

/**
 * What is playing on this phone, for the TV's music bubble (lib/nowPlaying.ts).
 *
 * Reads Android's media sessions, so it is player-agnostic: SoundCloud, Spotify,
 * YouTube Music, a browser tab, the Sonos app — whatever shows media controls in the
 * notification shade. Needs "notification access" (NowPlayingListener), granted once.
 * Plus the Sonos speakers in the same Wi-Fi (SonosReader), which need no access at all.
 *
 * get() answers: { access, playing, title, artist, app, appLabel, art, duration, position }
 * — the shape of nowPlayingCore.ts' Raw. `art` is a small JPEG data URL, because it
 * travels to the TV inside the mirrored state; it is rebuilt only when the song changes.
 */
@CapacitorPlugin(name = "NowPlaying")
public class NowPlayingPlugin extends Plugin {

    private static final int ART_PX = 96;

    private String artKey = null;
    private String artData = null;
    private int artTries = 0;

    private boolean hasAccess() {
        Context ctx = getContext();
        return NotificationManagerCompat.getEnabledListenerPackages(ctx).contains(ctx.getPackageName());
    }

    @PluginMethod
    public void access(PluginCall call) {
        JSObject r = new JSObject();
        r.put("access", hasAccess());
        call.resolve(r);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        try {
            Intent i = new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS");
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Exception e) {
            try {
                Intent i = new Intent(Settings.ACTION_SETTINGS);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
            } catch (Exception ignored) {
                /* nothing to open */
            }
        }
        call.resolve();
    }

    private SonosReader sonos;

    /**
     * Sonos first when it is PLAYING (that is where the music usually is at the table,
     * and it needs no notification access), then the phone's own media sessions, then
     * a paused Sonos. Each source failing on its own is just "no news" from it.
     */
    @PluginMethod
    public void get(PluginCall call) {
        if (sonos == null) sonos = new SonosReader(getContext());
        SonosReader.Song sn = null;
        try { sn = sonos.read(); } catch (Exception ignored) { /* no Wi-Fi etc. */ }
        if (sn != null && sn.playing) { call.resolve(fromSonos(sn)); return; }

        JSObject r = fromSessions();
        boolean sessionPlaying = r.has("title") && r.optBoolean("playing", false);
        if (!sessionPlaying && sn != null) { call.resolve(fromSonos(sn)); return; }
        call.resolve(r);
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

    private JSObject fromSessions() {
        JSObject r = new JSObject();
        if (!hasAccess()) {
            r.put("access", false);
            return r;
        }
        r.put("access", true);
        Context ctx = getContext();
        List<MediaController> sessions;
        try {
            MediaSessionManager msm = (MediaSessionManager) ctx.getSystemService(Context.MEDIA_SESSION_SERVICE);
            sessions = msm.getActiveSessions(new ComponentName(ctx, NowPlayingListener.class));
        } catch (Exception e) {
            // SecurityException right after access was revoked, or a vendor quirk.
            return r;
        }

        // A playing player wins; otherwise the most recent one that has a song (paused).
        MediaController pick = null;
        for (MediaController c : sessions) {
            if (ctx.getPackageName().equals(c.getPackageName())) continue;
            MediaMetadata md = c.getMetadata();
            if (md == null || title(md) == null) continue;
            PlaybackState st = c.getPlaybackState();
            boolean playing = st != null && st.getState() == PlaybackState.STATE_PLAYING;
            if (playing) { pick = c; break; }
            if (pick == null) pick = c;
        }
        if (pick == null) return r;

        MediaMetadata md = pick.getMetadata();
        PlaybackState st = pick.getPlaybackState();
        boolean playing = st != null && st.getState() == PlaybackState.STATE_PLAYING;
        String title = title(md);
        String artist = firstNonEmpty(
            md.getString(MediaMetadata.METADATA_KEY_ARTIST),
            md.getString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST),
            md.getString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE));
        String pkg = pick.getPackageName();

        r.put("playing", playing);
        r.put("title", title);
        if (artist != null) r.put("artist", artist);
        r.put("app", pkg);
        r.put("appLabel", label(pkg));

        long duration = md.getLong(MediaMetadata.METADATA_KEY_DURATION);
        if (duration > 0) r.put("duration", duration);
        if (st != null && st.getPosition() >= 0) {
            long pos = st.getPosition();
            if (playing && st.getLastPositionUpdateTime() > 0) {
                long since = SystemClock.elapsedRealtime() - st.getLastPositionUpdateTime();
                pos += (long) (since * st.getPlaybackSpeed());
            }
            if (duration > 0 && pos > duration) pos = duration;
            r.put("position", pos);
        }

        // Players often deliver the cover a moment after the title: retry while missing.
        String key = pkg + "|" + title + "|" + artist;
        if (!key.equals(artKey) || artData == null) {
            artKey = key;
            artData = art(md);
        }
        if (artData != null) r.put("art", artData);
        return r;
    }

    private static String title(MediaMetadata md) {
        return firstNonEmpty(
            md.getString(MediaMetadata.METADATA_KEY_TITLE),
            md.getString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE));
    }

    private static String firstNonEmpty(String... s) {
        for (String x : s) if (x != null && !x.trim().isEmpty()) return x.trim();
        return null;
    }

    private String label(String pkg) {
        try {
            PackageManager pm = getContext().getPackageManager();
            ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
            return pm.getApplicationLabel(ai).toString();
        } catch (Exception e) {
            return null;
        }
    }

    private static String art(MediaMetadata md) {
        Bitmap b = md.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART);
        if (b == null) b = md.getBitmap(MediaMetadata.METADATA_KEY_ART);
        if (b == null) b = md.getBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON);
        return toDataUrl(b);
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
