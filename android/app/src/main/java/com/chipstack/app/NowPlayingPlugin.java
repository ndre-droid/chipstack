package com.chipstack.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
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

    @PluginMethod
    public void get(PluginCall call) {
        JSObject r = new JSObject();
        if (!hasAccess()) {
            r.put("access", false);
            call.resolve(r);
            return;
        }
        r.put("access", true);
        Context ctx = getContext();
        List<MediaController> sessions;
        try {
            MediaSessionManager msm = (MediaSessionManager) ctx.getSystemService(Context.MEDIA_SESSION_SERVICE);
            sessions = msm.getActiveSessions(new ComponentName(ctx, NowPlayingListener.class));
        } catch (Exception e) {
            // SecurityException right after access was revoked, or a vendor quirk.
            call.resolve(r);
            return;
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
        if (pick == null) {
            call.resolve(r);
            return;
        }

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

        String key = pkg + "|" + title + "|" + artist;
        if (!key.equals(artKey)) {
            artKey = key;
            artData = art(md);
        }
        if (artData != null) r.put("art", artData);
        call.resolve(r);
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
        if (b == null) return null;
        try {
            // Centre square, shrunk: a few KB is all the mirrored state should carry.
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
