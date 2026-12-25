package com.sikokunaehanbai.forestwalker;

import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Parcelable;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.webkit.JavascriptInterface;
import androidx.core.content.FileProvider;
import com.getcapacitor.BridgeActivity;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONArray;
import org.json.JSONObject;

/** 他のアプリ(LINE・ファイルなど)から渡されたKML/KMZ/GeoJSONを受け取り、Web側へ渡す */
public class MainActivity extends BridgeActivity {
  private final Object lock = new Object();
  private JSONArray pending = new JSONArray();

  /** Web側(JavaScript)から呼ばれる窓口 */
  public class NativeBridge {
    @JavascriptInterface
    public String takePending() {
      synchronized (lock) {
        String s = pending.toString();
        pending = new JSONArray();
        return s;
      }
    }

    /** KMLを「ダウンロード」フォルダへ保存する */
    @JavascriptInterface
    public boolean saveKml(String name, String text) {
      try {
        if (Build.VERSION.SDK_INT < 29) return false;
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        v.put(MediaStore.MediaColumns.MIME_TYPE, "application/vnd.google-earth.kml+xml");
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        final Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        if (uri == null) return false;
        try (OutputStream os = getContentResolver().openOutputStream(uri)) {
          if (os == null) return false;
          os.write(text.getBytes("UTF-8"));
        }
        return true;
      } catch (Exception e) {
        return false;
      }
    }

    /** KMLファイルをLINEへ渡す(LINEの送り先を選ぶ画面が開く)。LINEで開けないときは、送るアプリを選ぶ画面を出す */
    @JavascriptInterface
    public boolean sendKmlLine(String name, String text) {
      try {
        File dir = new File(getCacheDir(), "kml");
        if (!dir.exists() && !dir.mkdirs()) return false;
        File f = new File(dir, new File(name).getName());
        try (OutputStream os = new FileOutputStream(f)) { os.write(text.getBytes("UTF-8")); }
        final Uri uri = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".fileprovider", f);
        runOnUiThread(() -> {
          for (String type : new String[]{"application/vnd.google-earth.kml+xml", "application/octet-stream"}) {
            try {
              startActivity(kmlIntent(uri, type).setPackage("jp.naver.line.android"));
              return;
            } catch (Exception e) { /* 次の方法を試す */ }
          }
          try {
            startActivity(Intent.createChooser(kmlIntent(uri, "application/octet-stream"), "KMLを転送"));
          } catch (Exception e) { /* 送れるアプリがない */ }
        });
        return true;
      } catch (Exception e) {
        return false;
      }
    }

    private Intent kmlIntent(Uri uri, String type) {
      Intent i = new Intent(Intent.ACTION_SEND);
      i.setType(type);
      i.putExtra(Intent.EXTRA_STREAM, uri);
      i.setClipData(android.content.ClipData.newRawUri("", uri));
      i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
      return i;
    }
  }

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    getBridge().getWebView().addJavascriptInterface(new NativeBridge(), "FWNative");
    handleIntent(getIntent());
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    handleIntent(intent);
    runOnUiThread(() -> getBridge().getWebView().evaluateJavascript(
        "window.fwNativeCheck && window.fwNativeCheck()", null));
  }

  @SuppressWarnings("deprecation")
  private void handleIntent(Intent intent) {
    if (intent == null) return;
    String action = intent.getAction();
    List<Uri> uris = new ArrayList<>();
    try {
      if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null) {
        uris.add(intent.getData());
      } else if (Intent.ACTION_SEND.equals(action)) {
        Parcelable p = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        if (p instanceof Uri) uris.add((Uri) p);
        String t = intent.getStringExtra(Intent.EXTRA_TEXT);
        if (t != null && (t.contains("<kml") || t.trim().startsWith("{"))) add("shared.kml", t);
      } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
        ArrayList<Parcelable> ps = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
        if (ps != null) for (Parcelable p : ps) if (p instanceof Uri) uris.add((Uri) p);
      }
    } catch (Exception e) { /* 無視 */ }
    for (Uri u : uris) readUri(u);
    if (!uris.isEmpty()) { intent.setAction(null); intent.setData(null); }
  }

  private void readUri(Uri uri) {
    try (InputStream in = getContentResolver().openInputStream(uri)) {
      if (in == null) return;
      ByteArrayOutputStream bo = new ByteArrayOutputStream();
      byte[] buf = new byte[16384];
      int n, total = 0;
      while ((n = in.read(buf)) > 0) { bo.write(buf, 0, n); total += n; if (total > 30 * 1024 * 1024) return; }
      byte[] data = bo.toByteArray();
      String name = displayName(uri);
      if (data.length > 2 && data[0] == 'P' && data[1] == 'K') {   // KMZ(zip)
        try (ZipInputStream z = new ZipInputStream(new ByteArrayInputStream(data))) {
          ZipEntry e;
          while ((e = z.getNextEntry()) != null) {
            if (e.getName().toLowerCase().endsWith(".kml")) {
              ByteArrayOutputStream ko = new ByteArrayOutputStream();
              int k; while ((k = z.read(buf)) > 0) ko.write(buf, 0, k);
              add(name.replaceAll("(?i)\\.kmz$", "") + ".kml", new String(ko.toByteArray(), "UTF-8"));
              return;
            }
          }
        }
        return;
      }
      add(name, new String(data, "UTF-8"));
    } catch (Exception e) { /* 読めなかった場合は何もしない */ }
  }

  private String displayName(Uri uri) {
    String name = null;
    try (Cursor c = getContentResolver().query(uri, null, null, null, null)) {
      if (c != null && c.moveToFirst()) {
        int i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
        if (i >= 0) name = c.getString(i);
      }
    } catch (Exception e) { /* 無視 */ }
    if (name == null || name.isEmpty()) {
      String p = uri.getLastPathSegment();
      name = (p == null || p.isEmpty()) ? "area.kml" : p;
    }
    return name;
  }

  private void add(String name, String text) {
    try {
      JSONObject o = new JSONObject();
      o.put("name", name);
      o.put("text", text);
      synchronized (lock) { pending.put(o); }
    } catch (Exception e) { /* 無視 */ }
  }
}
