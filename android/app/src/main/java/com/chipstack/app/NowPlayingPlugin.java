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
 * "What is playing right now" for the big screen's music bubble.
 *
 * Asks Android for the active media sessions — the same thing the lock-screen
 * player shows — so it works for Spotify, SoundCloud, YouTube, YouTube Music or
 * anything else that plays media, without logging in anywhere. Spotify also keeps
 * a session while it is only the REMOTE for another device (Spotify Connect to the
 * Xbox or the Sonos), so a song playing on the console still shows up here.
 *
 * Needs notification access (see MediaListenerService); without it `get` answers
 * `{ access: false }` and `openSettings` takes the user to the switch.
 */
@CapacitorPlugin(name = "NowPlaying")
public class NowPlayingPlugin extends Plugin {

    private boolean hasAccess() {
        Context ctx = getContext();
        return NotificationManagerCompat.getEnabledListenerPackages(ctx).contains(ctx.getPackageName());
    }

    @PluginMethod
    public void access(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("access", hasAccess());
        call.resolve(ret);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void get(PluginCall call) {
        JSObject ret = new JSObject();
        if (!hasAccess()) {
            ret.put("access", false);
            call.resolve(ret);
            return;
        }
        ret.put("access", true);
        try {
            Context ctx = getContext();
            MediaSessionManager msm = (MediaSessionManager) ctx.getSystemService(Context.MEDIA_SESSION_SERVICE);
            List<MediaController> sessions =
                msm.getActiveSessions(new ComponentName(ctx, MediaListenerService.class));
            MediaController pick = null;
            // a session that is actually playing beats one that was merely opened last
            for (MediaController c : sessions) {
                PlaybackState st = c.getPlaybackState();
                if (st != null && st.getState() == PlaybackState.STATE_PLAYING) { pick = c; break; }
            }
            if (pick == null && !sessions.isEmpty()) pick = sessions.get(0);
            if (pick == null || pick.getMetadata() == null) {
                ret.put("playing", false);
                call.resolve(ret);
                return;
            }
            MediaMetadata md = pick.getMetadata();
            PlaybackState st = pick.getPlaybackState();
            ret.put("playing", st != null && st.getState() == PlaybackState.STATE_PLAYING);
            ret.put("title", md.getString(MediaMetadata.METADATA_KEY_TITLE));
            String artist = md.getString(MediaMetadata.METADATA_KEY_ARTIST);
            if (artist == null) artist = md.getString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST);
            ret.put("artist", artist);
            ret.put("duration", md.getLong(MediaMetadata.METADATA_KEY_DURATION));
            if (st != null) {
                // the session reports where it was at its last update; carry that to now
                long pos = st.getPosition();
                if (st.getState() == PlaybackState.STATE_PLAYING && st.getLastPositionUpdateTime() > 0) {
                    pos += (long) ((SystemClock.elapsedRealtime() - st.getLastPositionUpdateTime()) * st.getPlaybackSpeed());
                }
                ret.put("position", Math.max(0, pos));
            }
            String pkg = pick.getPackageName();
            ret.put("app", pkg);
            try {
                PackageManager pm = ctx.getPackageManager();
                ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
                ret.put("appLabel", pm.getApplicationLabel(ai).toString());
            } catch (Exception ignored) { }
            Bitmap art = md.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART);
            if (art == null) art = md.getBitmap(MediaMetadata.METADATA_KEY_ART);
            if (art == null) art = md.getBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON);
            if (art != null) ret.put("art", toDataUrl(art));
        } catch (SecurityException e) {
            ret.put("access", false);
        } catch (Exception e) {
            ret.put("playing", false);
        }
        call.resolve(ret);
    }

    /** A small square JPEG: enough for a bubble on the TV, small enough to sync. */
    private static String toDataUrl(Bitmap src) {
        int side = Math.min(src.getWidth(), src.getHeight());
        Bitmap sq = Bitmap.createBitmap(src, (src.getWidth() - side) / 2, (src.getHeight() - side) / 2, side, side);
        Bitmap small = Bitmap.createScaledBitmap(sq, 160, 160, true);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        small.compress(Bitmap.CompressFormat.JPEG, 72, out);
        return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
    }
}
