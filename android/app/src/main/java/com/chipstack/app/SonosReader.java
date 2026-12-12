package com.chipstack.app;

import android.content.Context;
import android.net.wifi.WifiManager;
import android.os.SystemClock;

import com.getcapacitor.JSObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * What the Sonos speakers in this Wi-Fi are playing — SoundCloud, Spotify, radio …
 * whatever the Sonos app put on them, without any account or cloud login.
 *
 * Every Sonos speaker answers UPnP/SOAP on http://IP:1400 inside the home network.
 * The phone finds them once by SSDP (multicast M-SEARCH), then asks each one
 * AVTransport.GetPositionInfo (song, artist, cover, position) and GetTransportInfo
 * (playing or not). Group members only point at their coordinator (x-rincon:…), and
 * TV sound / line-in carry no song, so those are skipped.
 *
 * Only the phone can do this: the TV page is https, so a browser there may not call
 * plain-http LAN addresses at all.
 */
final class SonosReader {

    private static final int HTTP_TIMEOUT_MS = 800;
    private static final long REDISCOVER_MS = 5 * 60_000L;
    private static final long EMPTY_RETRY_MS = 30_000L;

    static final class Song {
        boolean playing;
        String title, artist, room, artUrl, service;
        long durationMs = -1, positionMs = -1;
    }

    private final Context ctx;
    /** ip -> room name */
    private final Map<String, String> speakers = new LinkedHashMap<>();
    private long discoveredAt = 0;

    SonosReader(Context ctx) {
        this.ctx = ctx.getApplicationContext();
    }

    /** The playing coordinator if any, else a paused one with a song, else null. */
    Song read() {
        long now = SystemClock.elapsedRealtime();
        long age = now - discoveredAt;
        if (discoveredAt == 0 || age > REDISCOVER_MS || (speakers.isEmpty() && age > EMPTY_RETRY_MS)) {
            discover();
            discoveredAt = SystemClock.elapsedRealtime();
        }
        Song paused = null;
        for (Map.Entry<String, String> e : new ArrayList<>(speakers.entrySet())) {
            Song s;
            try {
                s = readSpeaker(e.getKey(), e.getValue());
            } catch (Exception ex) {
                // Gone (unplugged, IP changed): look again next round.
                discoveredAt = 0;
                continue;
            }
            if (s == null) continue;
            if (s.playing) return s;
            if (paused == null) paused = s;
        }
        return paused;
    }

    private Song readSpeaker(String ip, String room) throws Exception {
        String pos = soap(ip, "GetPositionInfo");
        String uri = unescape(tag(pos, "TrackURI"));
        if (uri == null || uri.isEmpty()) return null;
        // Member of a group (the coordinator answers for it), TV sound, line-in.
        if (uri.startsWith("x-rincon:") || uri.startsWith("x-sonos-htastream:") || uri.startsWith("x-rincon-stream:")) return null;

        String didl = unescape(tag(pos, "TrackMetaData"));
        if (didl == null || didl.isEmpty() || "NOT_IMPLEMENTED".equals(didl)) return null;
        Song s = new Song();
        s.title = clean(unescape(tag(didl, "dc:title")));
        s.artist = clean(unescape(tag(didl, "dc:creator")));
        String stream = clean(unescape(tag(didl, "r:streamContent")));
        // Radio: the station is the "title", the song sits in streamContent ("Artist - Song").
        if (stream != null && !stream.startsWith("ZPSTR_")) {
            int dash = stream.indexOf(" - ");
            if (dash > 0) { s.artist = stream.substring(0, dash).trim(); s.title = stream.substring(dash + 3).trim(); }
            else { s.artist = s.title; s.title = stream; }
        }
        if (s.title == null) return null;
        s.room = room;
        s.service = service(uri);
        String art = clean(unescape(tag(didl, "upnp:albumArtURI")));
        if (art != null) s.artUrl = art.startsWith("http") ? art : "http://" + ip + ":1400" + (art.startsWith("/") ? "" : "/") + art;
        s.durationMs = hms(tag(pos, "TrackDuration"));
        s.positionMs = hms(tag(pos, "RelTime"));

        String st = tag(soap(ip, "GetTransportInfo"), "CurrentTransportState");
        s.playing = "PLAYING".equals(st) || "TRANSITIONING".equals(st);
        return s;
    }

    /** Which service the speaker streams from, for the pill's app colour. */
    private static String service(String uri) {
        String u = uri.toLowerCase();
        if (u.contains("sid=160") || u.contains("soundcloud")) return "sonos.soundcloud";
        if (u.startsWith("x-sonos-spotify:") || u.contains("spotify")) return "sonos.spotify";
        if (u.contains("sid=284") || u.contains("youtube")) return "sonos.youtube.music";
        if (u.contains("deezer") || u.contains("sid=2&")) return "sonos.deezer";
        if (u.contains("tidal") || u.contains("sid=174")) return "sonos.tidal";
        if (u.contains("amazon") || u.contains("sid=201")) return "sonos.amazonmusic";
        return "sonos";
    }

    // ---- discovery -------------------------------------------------------------

    private void discover() {
        speakers.clear();
        WifiManager.MulticastLock lock = null;
        DatagramSocket sock = null;
        try {
            WifiManager wm = (WifiManager) ctx.getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                lock = wm.createMulticastLock("chipstack-sonos");
                lock.setReferenceCounted(false);
                lock.acquire();
            }
            String msg = "M-SEARCH * HTTP/1.1\r\n"
                + "HOST: 239.255.255.250:1900\r\n"
                + "MAN: \"ssdp:discover\"\r\n"
                + "MX: 1\r\n"
                + "ST: urn:schemas-upnp-org:device:ZonePlayer:1\r\n\r\n";
            byte[] out = msg.getBytes(StandardCharsets.US_ASCII);
            sock = new DatagramSocket();
            sock.setSoTimeout(300);
            InetAddress group = InetAddress.getByName("239.255.255.250");
            for (int i = 0; i < 2; i++) sock.send(new DatagramPacket(out, out.length, group, 1900));
            long until = SystemClock.elapsedRealtime() + 1500;
            byte[] buf = new byte[2048];
            List<String> found = new ArrayList<>();
            while (SystemClock.elapsedRealtime() < until) {
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                try {
                    sock.receive(p);
                } catch (SocketTimeoutException t) {
                    continue;
                }
                String head = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8);
                if (!head.toLowerCase().contains("sonos")) continue;
                String ip = p.getAddress().getHostAddress();
                if (ip != null && !found.contains(ip)) found.add(ip);
            }
            for (String ip : found) speakers.put(ip, roomName(ip));
        } catch (Exception ignored) {
            /* no Wi-Fi, multicast blocked: nothing found this round */
        } finally {
            if (sock != null) sock.close();
            if (lock != null && lock.isHeld()) lock.release();
        }
    }

    private static String roomName(String ip) {
        try {
            String xml = http("http://" + ip + ":1400/xml/device_description.xml", null, null);
            String r = clean(unescape(tag(xml, "roomName")));
            return r != null ? r : "Sonos";
        } catch (Exception e) {
            return "Sonos";
        }
    }

    // ---- transport ---------------------------------------------------------------

    private static String soap(String ip, String action) throws Exception {
        String body = "<?xml version=\"1.0\" encoding=\"utf-8\"?>"
            + "<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\">"
            + "<s:Body><u:" + action + " xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\"><InstanceID>0</InstanceID></u:" + action + "></s:Body></s:Envelope>";
        return http("http://" + ip + ":1400/MediaRenderer/AVTransport/Control", body,
            "\"urn:schemas-upnp-org:service:AVTransport:1#" + action + "\"");
    }

    private static String http(String url, String body, String soapAction) throws Exception {
        byte[] bytes = fetch(url, body, soapAction, 256 * 1024);
        return new String(bytes, StandardCharsets.UTF_8);
    }

    /** Raw bytes of a URL (for the cover). Capped, so a huge image cannot stall a poll. */
    static byte[] fetch(String url, String body, String soapAction, int max) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setConnectTimeout(HTTP_TIMEOUT_MS);
            c.setReadTimeout(HTTP_TIMEOUT_MS * 2);
            if (body != null) {
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "text/xml; charset=\"utf-8\"");
                c.setRequestProperty("SOAPACTION", soapAction);
                byte[] b = body.getBytes(StandardCharsets.UTF_8);
                c.setFixedLengthStreamingMode(b.length);
                try (OutputStream o = c.getOutputStream()) { o.write(b); }
            }
            if (c.getResponseCode() != 200) throw new Exception("HTTP " + c.getResponseCode());
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    if (out.size() > max) throw new Exception("too big");
                }
                return out.toByteArray();
            }
        } finally {
            c.disconnect();
        }
    }

    // ---- tiny XML helpers (the answers are small and flat) -------------------------

    private static String tag(String xml, String name) {
        if (xml == null) return null;
        Matcher m = Pattern.compile("<" + Pattern.quote(name) + "(?:\\s[^>]*)?>(.*?)</" + Pattern.quote(name) + ">", Pattern.DOTALL).matcher(xml);
        return m.find() ? m.group(1) : null;
    }

    private static String unescape(String s) {
        if (s == null) return null;
        return s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&");
    }

    private static String clean(String s) {
        if (s == null) return null;
        s = s.trim();
        return s.isEmpty() ? null : s;
    }

    /** "0:03:25" -> ms; NOT_IMPLEMENTED / empty -> -1 */
    private static long hms(String t) {
        if (t == null) return -1;
        String[] p = t.trim().split(":");
        if (p.length != 3) return -1;
        try {
            return ((Long.parseLong(p[0]) * 60 + Long.parseLong(p[1])) * 60 + Long.parseLong(p[2])) * 1000L;
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    static void put(JSObject r, Song s) {
        r.put("access", true);
        r.put("playing", s.playing);
        r.put("title", s.title);
        if (s.artist != null) r.put("artist", s.artist);
        r.put("app", s.service);
        r.put("appLabel", "Sonos · " + s.room);
        if (s.durationMs > 0) r.put("duration", s.durationMs);
        if (s.positionMs >= 0) r.put("position", s.positionMs);
    }
}
