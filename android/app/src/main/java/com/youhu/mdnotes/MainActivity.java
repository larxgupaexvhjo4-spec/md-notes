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
        final String sharedSubject;
        if (Intent.ACTION_VIEW.equals(action)) {
            uri = intent.getData();
            sharedText = null;
            sharedSubject = null;
        } else {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                uri = intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
            } else {
                uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            }
            String txt = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (txt == null || txt.trim().isEmpty()) {
                CharSequence htmlTxt = intent.getCharSequenceExtra(Intent.EXTRA_HTML_TEXT);
                if (htmlTxt != null) txt = htmlTxt.toString();
            }
            sharedText = txt;
            String subj = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            sharedSubject = subj != null ? subj.trim() : "";
        }

        if (uri == null) {
            if (sharedText != null && !sharedText.trim().isEmpty()) {
                JSObject payload = new JSObject();
                payload.put("id", UUID.randomUUID().toString());
                payload.put("type", "shared_text");
                payload.put("subject", sharedSubject != null ? sharedSubject : "");
                payload.put("content", sharedText.trim());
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
                boolean isOle2 = headerLen == 4
                    && (header[0] & 0xFF) == 0xD0
                    && (header[1] & 0xFF) == 0xCF
                    && (header[2] & 0xFF) == 0x11
                    && (header[3] & 0xFF) == 0xE0;

                JSObject payload = new JSObject();
                payload.put("id", UUID.randomUUID().toString());
                payload.put("name", displayName);
                String defaultTitle = DocToMarkdownConverter.stripExtension(displayName);

                // 优先区分 ZIP：含 word/document.xml 识别为 .docx Word 文档，否则视为 .mdpack 迁移包
                if (isZip || lower.endsWith(".docx")) {
                    if (isZip && DocToMarkdownConverter.isDocxZip(tempFile)) {
                        String md = DocToMarkdownConverter.convertDocxToMarkdown(tempFile);
                        //noinspection ResultOfMethodCallIgnored
                        tempFile.delete();
                        payload.put("type", "doc_convert");
                        payload.put("sourceFormat", "DOCX");
                        payload.put("defaultTitle", defaultTitle);
                        payload.put("content", md);
                        LocalMdFilePlugin.deliverIncomingFile(payload);
                        return;
                    }
                    payload.put("type", "mdpack");
                    payload.put("cachePath", tempFile.getAbsolutePath());
                    LocalMdFilePlugin.deliverIncomingFile(payload);
                    return;
                }

                // 旧版二进制 .doc 文档（尽力提取纯文本兜底）
                if (lower.endsWith(".doc") || isOle2) {
                    String extracted = DocToMarkdownConverter.tryExtractLegacyDocText(tempFile);
                    //noinspection ResultOfMethodCallIgnored
                    tempFile.delete();
                    if (extracted.length() >= 8) {
                        payload.put("type", "doc_convert");
                        payload.put("sourceFormat", "DOC");
                        payload.put("defaultTitle", defaultTitle);
                        payload.put("content", extracted);
                        payload.put("warning", "旧版 .doc 格式仅支持纯文本提取，如需保留标题/表格排版建议在 WPS/Word 另存为 .docx");
                    } else {
                        payload.put("type", "doc_unsupported");
                        payload.put("reason", "旧版二进制 .doc 文档可能已加密或包含复杂排版，建议在 WPS/Word 中另存为 .docx 后再用 md笔记 打开。");
                    }
                    LocalMdFilePlugin.deliverIncomingFile(payload);
                    return;
                }

                // RTF 文档转 Markdown
                if (lower.endsWith(".rtf")) {
                    String md = DocToMarkdownConverter.convertRtfToMarkdown(tempFile);
                    //noinspection ResultOfMethodCallIgnored
                    tempFile.delete();
                    payload.put("type", "doc_convert");
                    payload.put("sourceFormat", "RTF");
                    payload.put("defaultTitle", defaultTitle);
                    payload.put("content", md);
                    LocalMdFilePlugin.deliverIncomingFile(payload);
                    return;
                }

                // HTML 文档转 Markdown
                if (lower.endsWith(".html") || lower.endsWith(".htm")) {
                    String html = DocToMarkdownConverter.readTextSmart(tempFile);
                    String md = DocToMarkdownConverter.convertHtmlToMarkdown(html);
                    //noinspection ResultOfMethodCallIgnored
                    tempFile.delete();
                    payload.put("type", "doc_convert");
                    payload.put("sourceFormat", "HTML");
                    payload.put("defaultTitle", defaultTitle);
                    payload.put("content", md);
                    LocalMdFilePlugin.deliverIncomingFile(payload);
                    return;
                }

                boolean isTextExt = lower.endsWith(".md") || lower.endsWith(".markdown") || lower.endsWith(".txt");
                if (isTextExt || (total > 0 && total <= 5L * 1024L * 1024L && isLikelyPlainText(tempFile))) {
                    String content = DocToMarkdownConverter.readTextSmart(tempFile);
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
