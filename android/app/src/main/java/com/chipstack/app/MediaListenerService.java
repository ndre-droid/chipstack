package com.chipstack.app;

import android.service.notification.NotificationListenerService;

/**
 * Exists so Android lets the app see what is playing.
 *
 * Reading other apps' media sessions (Spotify, SoundCloud, YouTube…) needs the
 * "notification access" the user grants in system settings, and that access is
 * granted to a NotificationListenerService. This one does nothing with
 * notifications: its component name is only the key NowPlayingPlugin hands to
 * MediaSessionManager.getActiveSessions().
 */
public class MediaListenerService extends NotificationListenerService {}
