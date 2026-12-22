package com.youhu.mdnotes;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

@CapacitorPlugin(name = "MigrationPack")
public class MigrationPackPlugin extends Plugin {

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile String pendingImportMode = "overwrite";

    @PluginMethod
    public void exportAndSharePack(PluginCall call) {
        executor.execute(() -> {
            try {
                Context ctx = getContext();
                File root = LocalMdFilePlugin.getNotesRootDir(ctx);
                File shareDir = new File(ctx.getCacheDir(), "shared_exports");
                if (!shareDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    shareDir.mkdirs();
                }

                String dateStr = new SimpleDateFormat("yyyyMMdd", Locale.US).format(new Date());
                String packName = "md笔记全量备份_" + dateStr + ".mdpack";
                File packFile = new File(shareDir, packName);

                int[] count = new int[]{0};
                try (ZipOutputStream zos = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(packFile)))) {
                    zipDirectoryRecursive(root, root, zos, count);
                    zos.flush();
                }

                Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", packFile);
                Intent intent = new Intent(Intent.ACTION_SEND);
                intent.setType("application/octet-stream");
                intent.putExtra(Intent.EXTRA_STREAM, uri);
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                Intent chooser = Intent.createChooser(intent, "分享 .mdpack 全量备份包到微信");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                ctx.startActivity(chooser);

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("filename", packName);
                ret.put("fileCount", count[0]);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("打包导出失败: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void pickAndImportPack(PluginCall call) {
        pendingImportMode = call.getString("mode", "overwrite");
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        startActivityForResult(call, intent, "onPackPicked");
    }

    @PluginMethod
    public void importPackFromCachePath(PluginCall call) {
        final String cachePath = call.getString("cachePath", "");
        final String mode = call.getString("mode", "overwrite");
        if (cachePath == null || cachePath.trim().isEmpty()) {
            call.reject("迁移包路径为空");
            return;
        }
        executor.execute(() -> {
            File cacheFile = new File(cachePath);
            try {
                Context ctx = getContext();
                String cacheRootCanon = ctx.getCacheDir().getCanonicalPath();
                String fileCanon = cacheFile.getCanonicalPath();
                if (!fileCanon.startsWith(cacheRootCanon + File.separator)) {
                    call.reject("非法缓存路径");
                    return;
                }
                if (!cacheFile.exists() || !cacheFile.isFile()) {
                    call.reject("临时迁移包已过期，请重新从微信打开");
                    return;
                }
                int restored;
                try (InputStream is = new FileInputStream(cacheFile)) {
                    restored = extractZipStream(is, mode);
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("mode", mode);
                ret.put("fileCount", restored);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("导入恢复失败: " + ex.getMessage());
            } finally {
                if (cacheFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    cacheFile.delete();
                }
            }
        });
    }

    @ActivityCallback
    private void onPackPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }
        final Uri uri = result.getData().getData();
        final String mode = pendingImportMode;

        executor.execute(() -> {
            try {
                Context ctx = getContext();
                int restored;
                try (InputStream is = ctx.getContentResolver().openInputStream(uri)) {
                    if (is == null) throw new IOException("无法读取所选迁移包");
                    restored = extractZipStream(is, mode);
                }

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("mode", mode);
                ret.put("fileCount", restored);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("导入恢复失败: " + ex.getMessage());
            }
        });
    }

    private int extractZipStream(InputStream is, String mode) throws IOException {
        Context ctx = getContext();
        File root = LocalMdFilePlugin.getNotesRootDir(ctx);
        String rootCanon = root.getCanonicalPath();

        if ("overwrite".equals(mode)) {
            clearDirectoryChildren(root);
        }

        int restored = 0;
        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(is))) {
            ZipEntry entry;
            byte[] buf = new byte[16 * 1024];
            while ((entry = zis.getNextEntry()) != null) {
                String name = entry.getName();
                if (name == null || name.isEmpty() || name.contains("..")) {
                    zis.closeEntry();
                    continue;
                }
                File outFile = new File(root, name);
                String outCanon = outFile.getCanonicalPath();
                if (!outCanon.startsWith(rootCanon + File.separator) && !outCanon.equals(rootCanon)) {
                    zis.closeEntry();
                    continue;
                }
                if (entry.isDirectory()) {
                    if (!outFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        outFile.mkdirs();
                    }
                } else {
                    File parent = outFile.getParentFile();
                    if (parent != null && !parent.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        parent.mkdirs();
                    }
                    if ("merge".equals(mode) && outFile.exists() && name.toLowerCase().endsWith(".md")) {
                        outFile = resolveCollision(outFile);
                    }
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        int n;
                        while ((n = zis.read(buf)) != -1) {
                            fos.write(buf, 0, n);
                        }
                        fos.flush();
                    }
                    restored++;
                }
                zis.closeEntry();
            }
        }
        return restored;
    }

    private void zipDirectoryRecursive(File root, File current, ZipOutputStream zos, int[] count) throws IOException {
        File[] children = current.listFiles();
        if (children == null) return;
        String rootPath = root.getAbsolutePath();
        byte[] buf = new byte[16 * 1024];

        for (File f : children) {
            if (".mdnotes_history".equals(f.getName())) continue;
            String rel = f.getAbsolutePath().substring(rootPath.length()).replace(File.separatorChar, '/');
            if (rel.startsWith("/")) rel = rel.substring(1);
            if (rel.isEmpty()) continue;

            if (f.isDirectory()) {
                ZipEntry dirEntry = new ZipEntry(rel + "/");
                zos.putNextEntry(dirEntry);
                zos.closeEntry();
                zipDirectoryRecursive(root, f, zos, count);
            } else if (f.isFile()) {
                ZipEntry fileEntry = new ZipEntry(rel);
                zos.putNextEntry(fileEntry);
                try (FileInputStream fis = new FileInputStream(f)) {
                    int n;
                    while ((n = fis.read(buf)) != -1) {
                        zos.write(buf, 0, n);
                    }
                }
                zos.closeEntry();
                count[0]++;
            }
        }
    }

    private void clearDirectoryChildren(File dir) {
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File f : children) {
            if (f.isDirectory()) clearDirectoryChildren(f);
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
    }

    private File resolveCollision(File file) {
        File parent = file.getParentFile();
        String name = file.getName();
        String base = name.replaceFirst("(?i)\\.md$", "");
        int i = 1;
        File cand = new File(parent, base + "(" + i + ").md");
        while (cand.exists()) {
            i++;
            cand = new File(parent, base + "(" + i + ").md");
        }
        return cand;
    }
}
