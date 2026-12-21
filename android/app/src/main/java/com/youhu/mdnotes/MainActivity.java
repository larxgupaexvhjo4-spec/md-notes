package com.youhu.mdnotes;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends BridgeActivity {

    private final ExecutorService intentExecutor = Executors.newSingleThreadExecutor();

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ApkUpdaterPlugin.class);
        registerPlugin(LocalMdFilePlugin.class);
        registerPlugin(AppLockPlugin.class);
        registerPlugin(MigrationPackPlugin.class);
        super.onCreate(savedInstanceState);

        // 接管安卓全面屏左右边缘侧滑返回与物理返回键：优先回退上一级/取消当前操作模式，根目录直接回桌面
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView == null) {
                    moveTaskToBack(true);
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){try{return (window.__mdNotesHandleBack && window.__mdNotesHandleBack()) ? '1' : '0';}catch(e){return '0';}})()",
                    value -> {
                        if (!"\"1\"".equals(value) && !"1".equals(value)) {
                            moveTaskToBack(true);
                        }
                    }
                );
            }
        });

        processIncomingIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        processIncomingIntent(intent);
    }

    @SuppressWarnings("deprecation")
    private void processIncomingIntent(Intent intent) {
        if (intent == null) return;
        final String action = intent.getAction();
        if (!Intent.ACTION_VIEW.equals(action) && !Intent.ACTION_SEND.equals(action)) return;

        final Uri uri;
        final String sharedText;
        if (Intent.ACTION_VIEW.equals(action)) {
            uri = intent.getData();
            sharedText = null;
        } else {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                uri = intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
            } else {
                uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            }
            sharedText = intent.getStringExtra(Intent.EXTRA_TEXT);
        }

        if (uri == null) {
            if (sharedText != null && !sharedText.trim().isEmpty()) {
                JSObject payload = new JSObject();
                payload.put("id", UUID.randomUUID().toString());
                payload.put("type", "md");
                payload.put("name", "分享文本_" + System.currentTimeMillis() + ".md");
                payload.put("content", sharedText);
                LocalMdFilePlugin.deliverIncomingFile(payload);
            }
            return;
        }

        // 立刻在后台线程拷贝流至缓存目录（避免微信临时读权限过期）
        intentExecutor.execute(() -> {
            File tempFile = null;
            try {
                String displayName = queryDisplayName(uri);
                if (displayName == null || displayName.trim().isEmpty()) {
                    displayName = "external_" + System.currentTimeMillis();
                }
                String safeName = displayName.replaceAll("[/\\\\:*?\"<>|]", "_");
                File incomingDir = new File(getCacheDir(), "incoming");
                if (!incomingDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    incomingDir.mkdirs();
                }
                tempFile = new File(incomingDir, System.currentTimeMillis() + "_" + safeName);

                long total = 0L;
                long maxBytes = 100L * 1024L * 1024L;
                byte[] header = new byte[4];
                int headerLen = 0;

                try (InputStream is = getContentResolver().openInputStream(uri)) {
                    if (is == null) return;
                    try (FileOutputStream fos = new FileOutputStream(tempFile)) {
                        byte[] buf = new byte[16 * 1024];
                        int n;
                        while ((n = is.read(buf)) != -1) {
                            total += n;
                            if (total > maxBytes) {
                                throw new IllegalStateException("文件超过 100MB 限制");
                            }
                            if (headerLen < 4) {
                                int copy = Math.min(4 - headerLen, n);
                                System.arraycopy(buf, 0, header, headerLen, copy);
                                headerLen += copy;
                            }
                            fos.write(buf, 0, n);
                        }
                        fos.flush();
                    }
                }

                String lower = displayName.toLowerCase();
                boolean isZip = headerLen == 4
                    && header[0] == 0x50
                    && header[1] == 0x4B
                    && header[2] == 0x03
                    && header[3] == 0x04;

                JSObject payload = new JSObject();
                payload.put("id", UUID.randomUUID().toString());
                payload.put("name", displayName);

                if (lower.endsWith(".mdpack") || isZip) {
                    payload.put("type", "mdpack");
                    payload.put("cachePath", tempFile.getAbsolutePath());
                    LocalMdFilePlugin.deliverIncomingFile(payload);
                    return;
                }

                boolean isTextExt = lower.endsWith(".md") || lower.endsWith(".markdown") || lower.endsWith(".txt");
                if (isTextExt || (total > 0 && total <= 5L * 1024L * 1024L && isLikelyPlainText(tempFile))) {
                    String content = readUtf8File(tempFile);
                    //noinspection ResultOfMethodCallIgnored
                    tempFile.delete();
                    String finalName = isTextExt ? displayName : (displayName + ".md");
                    payload.put("type", "md");
                    payload.put("name", finalName);
                    payload.put("content", content);
                    LocalMdFilePlugin.deliverIncomingFile(payload);
                    return;
                }

                // 不支持的文件类型
                //noinspection ResultOfMethodCallIgnored
                tempFile.delete();
                payload.put("type", "unsupported");
                LocalMdFilePlugin.deliverIncomingFile(payload);
            } catch (Exception ex) {
                if (tempFile != null && tempFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tempFile.delete();
                }
            }
        });
    }

    private String queryDisplayName(Uri uri) {
        String result = null;
        if ("content".equalsIgnoreCase(uri.getScheme())) {
            try (Cursor cursor = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) {
                    int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (idx >= 0) result = cursor.getString(idx);
                }
            } catch (Exception ignored) {}
        }
        if (result == null || result.trim().isEmpty()) {
            String seg = uri.getLastPathSegment();
            if (seg != null) {
                int slash = seg.lastIndexOf('/');
                result = slash >= 0 ? seg.substring(slash + 1) : seg;
            }
        }
        return result;
    }

    private boolean isLikelyPlainText(File f) {
        try (FileInputStream fis = new FileInputStream(f)) {
            byte[] sample = new byte[Math.min(4096, (int) f.length())];
            int n = fis.read(sample);
            for (int i = 0; i < n; i++) {
                if (sample[i] == 0x00) return false;
            }
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private String readUtf8File(File f) throws Exception {
        try (FileInputStream fis = new FileInputStream(f); ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = fis.read(buf)) != -1) {
                bos.write(buf, 0, n);
            }
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        }
    }
}
