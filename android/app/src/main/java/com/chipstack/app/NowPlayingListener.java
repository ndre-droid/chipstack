package com.chipstack.app;

import android.service.notification.NotificationListenerService;

/**
 * Exists only so Android lists ChipStack under "notification access".
 *
 * MediaSessionManager.getActiveSessions() hands out other apps' players (Spotify,
 * SoundCloud, YouTube, a browser tab …) only to an app holding an enabled
 * notification listener, and it names that listener as its proof. Nothing here reads
 * notifications; NowPlayingPlugin asks the media sessions directly.
 */
public class NowPlayingListener extends NotificationListenerService {
}
