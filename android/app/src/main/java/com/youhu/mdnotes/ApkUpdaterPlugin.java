// Template placeholders: com.youhu.mdnotes (e.g. com.example.app), MdNotes (e.g. MyApp)
package com.youhu.mdnotes;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(name = "ApkUpdater")
public class ApkUpdaterPlugin extends Plugin {

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile File pendingInstallApk = null;
    private volatile boolean waitingForInstallPermission = false;

    @PluginMethod
    public void getAppVersion(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageInfo info = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? info.getLongVersionCode()
                : info.versionCode;
            boolean canInstall = canRequestPackageInstalls(ctx);

            JSObject ret = new JSObject();
            ret.put("versionName", info.versionName != null ? info.versionName : "1.0.0");
            ret.put("versionCode", versionCode);
            ret.put("canInstallPackages", canInstall);
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("读取版本信息失败: " + ex.getMessage());
        }
    }

    @PluginMethod
    public void fetchRemoteJson(PluginCall call) {
        JSArray urlsArr = call.getArray("urls");
        final List<String> urls = extractUrls(urlsArr);
        if (urls.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            call.resolve(ret);
            return;
        }

        executor.execute(() -> {
            for (String candidateUrl : urls) {
                HttpURLConnection conn = null;
                try {
                    conn = openFollowingRedirects(candidateUrl, 5500, 6500);
                    int status = conn.getResponseCode();
                    if (status >= 200 && status < 300) {
                        String body = readTextStream(conn.getInputStream(), 256 * 1024);
                        JSONObject parsed = new JSONObject(body);
                        if (parsed.has("version") && !parsed.optString("version", "").trim().isEmpty()) {
                            JSObject ret = new JSObject();
                            ret.put("ok", true);
                            ret.put("sourceUrl", candidateUrl);
                            ret.put("rawJson", body);
                            call.resolve(ret);
                            return;
                        }
                    }
                } catch (Exception ignored) {
                    // 当前线路超时或不可达时静默尝试下一条国内线路
                } finally {
                    if (conn != null) {
                        conn.disconnect();
                    }
                }
            }

            JSObject ret = new JSObject();
            ret.put("ok", false);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        JSArray urlsArr = call.getArray("urls");
        final List<String> urls = extractUrls(urlsArr);
        final String rawVersion = call.getString("version", "latest");
        final String safeVersion = rawVersion.replaceAll("[^a-zA-Z0-9._-]", "_");

        if (urls.isEmpty()) {
            call.reject("未提供可用的安装包下载地址");
            return;
        }

        executor.execute(() -> {
            Context ctx = getContext();
            File updateDir = new File(ctx.getCacheDir(), "apk_updates");
            if (!updateDir.exists() && !updateDir.mkdirs()) {
                call.reject("无法创建更新缓存目录");
                return;
            }

            File targetApk = new File(updateDir, "MdNotes-" + safeVersion + ".apk");

            if (isValidTargetApk(ctx, targetApk)) {
                cleanOldApks(updateDir, targetApk);
                emitProgress(100, targetApk.length(), targetApk.length(), 0);
                proceedToInstall(ctx, targetApk, call);
                return;
            }

            cleanOldApks(updateDir, null);

            String lastError = "所有下载通道均暂时繁忙，请稍后再试";
            for (int i = 0; i < urls.size(); i++) {
                String candidateUrl = urls.get(i);
                File tempFile = new File(updateDir, "downloading-" + safeVersion + "-" + i + ".tmp");
                HttpURLConnection conn = null;

                try {
                    emitProgress(1, 0, 0, i);
                    conn = openFollowingRedirects(candidateUrl, 8500, 45000);
                    int status = conn.getResponseCode();
                    if (status < 200 || status >= 300) {
                        lastError = "下载通道响应异常 (" + status + ")";
                        continue;
                    }

                    long totalBytes = conn.getContentLengthLong();
                    long downloaded = 0L;
                    long lastEmitTime = 0L;

                    try (
                        InputStream in = new BufferedInputStream(conn.getInputStream(), 32 * 1024);
                        FileOutputStream out = new FileOutputStream(tempFile)
                    ) {
                        byte[] buffer = new byte[16 * 1024];
                        int read;
                        while ((read = in.read(buffer)) != -1) {
                            out.write(buffer, 0, read);
                            downloaded += read;

                            long now = System.currentTimeMillis();
                            if (now - lastEmitTime >= 110) {
                                lastEmitTime = now;
                                int pct = totalBytes > 0
                                    ? (int) Math.min(99, Math.max(1, (downloaded * 100L) / totalBytes))
                                    : (int) Math.min(95, Math.max(2, (downloaded * 100L) / (50L * 1024L * 1024L)));
                                emitProgress(pct, downloaded, totalBytes > 0 ? totalBytes : 0L, i);
                            }
                        }
                        out.flush();
                    }

                    if (!isValidTargetApk(ctx, tempFile)) {
                        //noinspection ResultOfMethodCallIgnored
                        tempFile.delete();
                        lastError = "安装包校验未通过，正在尝试备用通道";
                        continue;
                    }

                    if (targetApk.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        targetApk.delete();
                    }
                    if (!tempFile.renameTo(targetApk)) {
                        copyFile(tempFile, targetApk);
                        //noinspection ResultOfMethodCallIgnored
                        tempFile.delete();
                    }

                    emitProgress(100, targetApk.length(), targetApk.length(), i);
                    proceedToInstall(ctx, targetApk, call);
                    return;
                } catch (Exception ex) {
                    //noinspection ResultOfMethodCallIgnored
                    tempFile.delete();
                    lastError = ex.getMessage() != null ? ex.getMessage() : "网络连接中断";
                } finally {
                    if (conn != null) {
                        conn.disconnect();
                    }
                }
            }

            call.reject(lastError);
        });
    }

    @PluginMethod
    public void installPendingApk(PluginCall call) {
        Context ctx = getContext();
        File apk = pendingInstallApk;
        if (apk == null || !isValidTargetApk(ctx, apk)) {
            call.reject("暂无已就绪的安装包，请重新点击更新");
            return;
        }
        proceedToInstall(ctx, apk, call);
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || url.trim().isEmpty()) {
            call.reject("链接为空");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url.trim()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("无法唤起浏览器: " + ex.getMessage());
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (waitingForInstallPermission && pendingInstallApk != null) {
            Context ctx = getContext();
            if (canRequestPackageInstalls(ctx) && isValidTargetApk(ctx, pendingInstallApk)) {
                waitingForInstallPermission = false;
                File apk = pendingInstallApk;
                pendingInstallApk = null;
                try {
                    launchPackageInstaller(ctx, apk);
                    JSObject ev = new JSObject();
                    ev.put("status", "installing");
                    notifyListeners("installStateChange", ev);
                } catch (Exception ignored) {
                    // 用户可手动再次点击继续安装
                }
            }
        }
    }

    private void proceedToInstall(Context ctx, File apkFile, PluginCall call) {
        pendingInstallApk = apkFile;
        if (!canRequestPackageInstalls(ctx)) {
            waitingForInstallPermission = true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                try {
                    Intent permIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + ctx.getPackageName())
                    );
                    permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(permIntent);
                } catch (Exception ignored) {
                    try {
                        Intent fallback = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
                        fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        ctx.startActivity(fallback);
                    } catch (Exception ignored2) {
                        // 忽略
                    }
                }
            }
            JSObject ret = new JSObject();
            ret.put("status", "need_permission");
            call.resolve(ret);
            return;
        }

        try {
            waitingForInstallPermission = false;
            launchPackageInstaller(ctx, apkFile);
            JSObject ret = new JSObject();
            ret.put("status", "installing");
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("调起系统安装器失败: " + ex.getMessage());
        }
    }

    private void launchPackageInstaller(Context ctx, File apkFile) {
        Uri apkUri = FileProvider.getUriForFile(
            ctx,
            ctx.getPackageName() + ".fileprovider",
            apkFile
        );
        Intent installIntent = new Intent(Intent.ACTION_VIEW);
        installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
        installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        ctx.startActivity(installIntent);
    }

    private boolean canRequestPackageInstalls(Context ctx) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return ctx.getPackageManager().canRequestPackageInstalls();
        }
        return true;
    }

    private boolean isValidTargetApk(Context ctx, File file) {
        if (file == null || !file.exists() || file.length() < 1_000_000L) {
            return false;
        }
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] header = new byte[4];
            if (fis.read(header) != 4) return false;
            if (header[0] != 0x50 || header[1] != 0x4B || header[2] != 0x03 || header[3] != 0x04) {
                return false;
            }
        } catch (IOException ex) {
            return false;
        }

        try {
            PackageManager pm = ctx.getPackageManager();
            PackageInfo archiveInfo;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                archiveInfo = pm.getPackageArchiveInfo(
                    file.getAbsolutePath(),
                    PackageManager.PackageInfoFlags.of(0)
                );
            } else {
                archiveInfo = pm.getPackageArchiveInfo(file.getAbsolutePath(), 0);
            }
            return archiveInfo != null && ctx.getPackageName().equals(archiveInfo.packageName);
        } catch (Exception ex) {
            return false;
        }
    }

    private void cleanOldApks(File dir, File keepFile) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (keepFile != null && f.getAbsolutePath().equals(keepFile.getAbsolutePath())) {
                continue;
            }
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
    }

    private void copyFile(File src, File dst) throws IOException {
        try (
            FileInputStream in = new FileInputStream(src);
            FileOutputStream out = new FileOutputStream(dst)
        ) {
            byte[] buf = new byte[16 * 1024];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
            out.flush();
        }
    }

    private void emitProgress(int percent, long downloadedBytes, long totalBytes, int mirrorIndex) {
        JSObject data = new JSObject();
        data.put("percent", percent);
        data.put("downloadedBytes", downloadedBytes);
        data.put("totalBytes", totalBytes);
        data.put("mirrorIndex", mirrorIndex);
        notifyListeners("downloadProgress", data);
    }

    private HttpURLConnection openFollowingRedirects(
        String startUrl,
        int connectTimeoutMs,
        int readTimeoutMs
    ) throws IOException {
        String currentUrl = startUrl;
        for (int hop = 0; hop < 6; hop++) {
            URL url = new URL(currentUrl);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(connectTimeoutMs);
            conn.setReadTimeout(readTimeoutMs);
            conn.setUseCaches(false);
            conn.setRequestProperty("User-Agent", "MdNotes-Android/1.0");
            conn.setRequestProperty("Accept", "*/*");
            conn.setRequestProperty("Cache-Control", "no-cache");

            int code = conn.getResponseCode();
            if (
                code == HttpURLConnection.HTTP_MOVED_PERM ||
                code == HttpURLConnection.HTTP_MOVED_TEMP ||
                code == HttpURLConnection.HTTP_SEE_OTHER ||
                code == 307 ||
                code == 308
            ) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || location.trim().isEmpty()) {
                    throw new IOException("重定向目标为空");
                }
                URL next = new URL(url, location.trim());
                currentUrl = next.toString();
                continue;
            }
            return conn;
        }
        throw new IOException("重定向次数过多");
    }

    private String readTextStream(InputStream in, int maxBytes) throws IOException {
        try (
            BufferedInputStream bis = new BufferedInputStream(in);
            ByteArrayOutputStream bos = new ByteArrayOutputStream()
        ) {
            byte[] buf = new byte[4096];
            int total = 0;
            int n;
            while ((n = bis.read(buf)) != -1) {
                total += n;
                if (total > maxBytes) {
                    throw new IOException("响应内容超出预期大小");
                }
                bos.write(buf, 0, n);
            }
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private List<String> extractUrls(JSArray arr) {
        List<String> list = new ArrayList<>();
        if (arr == null) return list;
        for (int i = 0; i < arr.length(); i++) {
            try {
                String val = arr.getString(i);
                if (val != null && val.startsWith("http")) {
                    list.add(val.trim());
                }
            } catch (JSONException ignored) {
                // 跳过无效项
            }
        }
        return list;
    }
}
