package com.chipstack.app;

import android.os.Bundle;
import android.os.Environment;

import java.io.File;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Registered before the bridge is built, which is the only point a plugin can
        // still be added to it.
        registerPlugin(ImmersivePlugin.class);
        registerPlugin(OutsidePlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onStart() {
        super.onStart();
        sweepPhotos();
    }

    /**
     * Photos taken for counting stacks are written into a file of ours by the system
     * camera (Capacitor's file chooser does this) and nothing ever deletes them. Five
     * players, a few rounds a night, four megabytes each: that adds up, and nobody
     * expects this app to keep pictures of their table. An hour is far longer than any
     * count takes, so everything older goes whenever the app comes to the front.
     */
    private void sweepPhotos() {
        File dir = getExternalFilesDir(Environment.DIRECTORY_PICTURES);
        File[] files = dir == null ? null : dir.listFiles();
        if (files == null) return;
        long old = System.currentTimeMillis() - 60 * 60 * 1000L;
        for (File f : files) {
            if (f.getName().startsWith("JPEG_") && f.lastModified() < old) f.delete();
        }
    }
}
