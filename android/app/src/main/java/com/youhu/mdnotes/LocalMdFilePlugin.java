package com.youhu.mdnotes;

import android.Manifest;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Parcelable;
import android.provider.Settings;
import android.util.Base64;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(name = "LocalMdFile")
public class LocalMdFilePlugin extends Plugin {

    public static final String ROOT_FOLDER_NAME = "MarkdownNotes";
    public static final String META_FILE_NAME = ".mdnotes_meta.json";
    public static final String HISTORY_DIR_NAME = ".mdnotes_history";
    private static final String MIGRATED_MARKER = ".migrated_to_public";
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private static volatile LocalMdFilePlugin activeInstance = null;
    private static volatile JSObject pendingIncoming = null;

    public static void deliverIncomingFile(JSObject payload) {
        pendingIncoming = payload;
        LocalMdFilePlugin inst = activeInstance;
        if (inst != null) {
            inst.notifyListeners("incomingFile", payload);
        }
    }

    @Override
    public void load() {
        super.load();
        activeInstance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    @PluginMethod
    public void consumePendingIncomingFile(PluginCall call) {
        JSObject file = pendingIncoming;
        pendingIncoming = null;
        JSObject ret = new JSObject();
        if (file != null) {
            ret.put("hasPending", true);
            ret.put("file", file);
        } else {
            ret.put("hasPending", false);
        }
        call.resolve(ret);
    }

    public static boolean hasFullStoragePermission(Context ctx) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return Environment.isExternalStorageManager();
        }
        return ContextCompat.checkSelfPermission(ctx, Manifest.permission.WRITE_EXTERNAL_STORAGE)
            == PackageManager.PERMISSION_GRANTED;
    }

    public static File getNotesRootDir(Context ctx) {
        File dir;
        if (hasFullStoragePermission(ctx)) {
            dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS), ROOT_FOLDER_NAME);
        } else {
            File base = ctx.getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS);
            if (base == null) base = ctx.getFilesDir();
            dir = new File(base, ROOT_FOLDER_NAME);
        }
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    public static String getDisplayRootPath(Context ctx) {
        if (hasFullStoragePermission(ctx)) {
            return "Documents/" + ROOT_FOLDER_NAME + "/";
        }
        return getNotesRootDir(ctx).getAbsolutePath() + "/";
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        notifyListeners("appLifecyclePause", new JSObject());
    }

    @Override
    protected void handleOnStop() {
        super.handleOnStop();
        notifyListeners("appLifecyclePause", new JSObject());
    }

    @PluginMethod
    public void checkStoragePermission(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        ret.put("granted", hasFullStoragePermission(ctx));
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        ret.put("rootPath", getDisplayRootPath(ctx));
        call.resolve(ret);
    }

    @PluginMethod
    public void requestStoragePermission(PluginCall call) {
        Context ctx = getContext();
        if (hasFullStoragePermission(ctx)) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Intent intent;
                try {
                    intent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + ctx.getPackageName()));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(intent);
                } catch (Exception ex) {
                    intent = new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(intent);
                }
            } else {
                Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            }
            JSObject ret = new JSObject();
            ret.put("granted", false);
            ret.put("openedSettings", true);
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("打开权限设置失败: " + ex.getMessage());
        }
    }

    @PluginMethod
    public void loadAllFromDisk(PluginCall call) {
        executor.execute(() -> {
            try {
                Context ctx = getContext();
                boolean granted = hasFullStoragePermission(ctx);
                File root = getNotesRootDir(ctx);
                int migratedFromPrivateCount = 0;
                if (granted) {
                    migratedFromPrivateCount = migrateLegacyPrivateDirToPublic(ctx, root);
                }

                JSArray folders = new JSArray();
                JSArray notes = new JSArray();

                scanNormalTree(root, "", folders, notes);
                scanSpecialZone(new File(root, ".private"), "private", notes);
                scanSpecialZone(new File(root, ".trash"), "trash", notes);

                File metaFile = new File(root, META_FILE_NAME);
                String metaJson = metaFile.exists() ? readTextFile(metaFile) : "";

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("granted", granted);
                ret.put("rootPath", getDisplayRootPath(ctx));
                ret.put("folders", folders);
                ret.put("notes", notes);
                ret.put("metaJson", metaJson);
                ret.put("migratedFromPrivateCount", migratedFromPrivateCount);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("读取本地笔记失败: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void writeNoteFile(PluginCall call) {
        final String relPath = call.getString("relPath", "");
        final String content = call.getString("content", "");
        if (relPath == null || relPath.trim().isEmpty()) {
            call.reject("relPath 不能为空");
            return;
        }
        executor.execute(() -> {
            try {
                File target = resolveSafeChild(getNotesRootDir(getContext()), relPath);
                writeTextFile(target, content != null ? content : "");
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("absPath", target.getAbsolutePath());
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("写入文件失败: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void deleteFile(PluginCall call) {
        final String relPath = call.getString("relPath", "");
        executor.execute(() -> {
            try {
                File target = resolveSafeChild(getNotesRootDir(getContext()), relPath);
                if (target.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    target.delete();
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("删除文件失败: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void moveFile(PluginCall call) {
        final String oldRel = call.getString("oldRelPath", "");
        final String newRel = call.getString("newRelPath", "");
        executor.execute(() -> {
            try {
                File root = getNotesRootDir(getContext());
                File src = resolveSafeChild(root, oldRel);
                File dst = resolveSafeChild(root, newRel);
                File parent = dst.getParentFile();
                if (parent != null && !parent.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    parent.mkdirs();
                }
                if (src.exists() && !src.getAbsolutePath().equals(dst.getAbsolutePath())) {
                    if (!src.renameTo(dst)) {
                        copyFile(src, dst);
                        //noinspection ResultOfMethodCallIgnored
                        src.delete();
                    }
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("移动文件失败: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void createDir(PluginCall call) {
        final String relPath = call.getString("relPath", "");
        executor.execute(() -> {
            try {
                File dir = resolveSafeChild(getNotesRootDir(getContext()), relPath);
                if (!dir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    dir.mkdirs();
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("创建目录失败: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void moveDir(PluginCall call) {
        final String oldRel = call.getString("oldRelPath", "");
        final String newRel = call.getString("newRelPath", "");
        executor.execute(() -> {
            try {
                File root = getNotesRootDir(getContext());
                File src = resolveSafeChild(root, oldRel);
                File dst = resolveSafeChild(root, newRel);
                File parent = dst.getParentFile();
                if (parent != null && !parent.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    parent.mkdirs();
                }
                if (src.exists() && !src.getAbsolutePath().equals(dst.getAbsolutePath())) {
                    if (!src.renameTo(dst)) {
                        copyDirectory(src, dst);
                        deleteRecursive(src);
                    }
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("移动目录失败: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void deleteDir(PluginCall call) {
        final String relPath = call.getString("relPath", "");
        executor.execute(() -> {
            try {
                File target = resolveSafeChild(getNotesRootDir(getContext()), relPath);
                if (target.exists()) {
                    deleteRecursive(target);
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("删除目录失败: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void writeMeta(PluginCall call) {
        final String metaJson = call.getString("metaJson", "{}");
        executor.execute(() -> {
            try {
                File metaFile = new File(getNotesRootDir(getContext()), META_FILE_NAME);
                writeTextFile(metaFile, metaJson != null ? metaJson : "{}");
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("写入元数据失败: " + ex.getMessage());
            }
        });
    }

    private String sanitizeHistoryKey(String raw) {
        if (raw == null) return "";
        return raw.replaceAll("[^a-zA-Z0-9_-]", "");
    }

    @PluginMethod
    public void saveHistorySnapshot(PluginCall call) {
        final String safeKey = sanitizeHistoryKey(call.getString("noteKey", ""));
        final String title = call.getString("title", "");
        final String content = call.getString("content", "");
        final long savedAt = call.getLong("savedAt", System.currentTimeMillis());
        final int maxKeep = Math.max(1, call.getInt("maxKeep", 5));
        if (safeKey.isEmpty()) {
            call.reject("noteKey 不能为空");
            return;
        }
        executor.execute(() -> {
            try {
                File histRoot = new File(getNotesRootDir(getContext()), HISTORY_DIR_NAME);
                File noteHistDir = resolveSafeChild(histRoot, safeKey);
                if (!noteHistDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    noteHistDir.mkdirs();
                }
                String snapId = String.valueOf(savedAt);
                JSONObject obj = new JSONObject();
                obj.put("id", snapId);
                obj.put("savedAt", savedAt);
                obj.put("title", title != null ? title : "");
                obj.put("content", content != null ? content : "");
                File outFile = new File(noteHistDir, snapId + ".json");
                writeTextFile(outFile, obj.toString());

                File[] files = noteHistDir.listFiles((d, name) -> name.endsWith(".json"));
                int count = 0;
                if (files != null) {
                    Arrays.sort(files, (a, b) -> b.getName().compareTo(a.getName()));
                    for (int i = maxKeep; i < files.length; i++) {
                        //noinspection ResultOfMethodCallIgnored
                        files[i].delete();
                    }
                    count = Math.min(files.length, maxKeep);
                }

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("count", count);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("保存历史快照失败: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void listHistorySnapshots(PluginCall call) {
        final String safeKey = sanitizeHistoryKey(call.getString("noteKey", ""));
        if (safeKey.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("snapshots", new JSArray());
            call.resolve(ret);
            return;
        }
        executor.execute(() -> {
            try {
                File histRoot = new File(getNotesRootDir(getContext()), HISTORY_DIR_NAME);
                File noteHistDir = resolveSafeChild(histRoot, safeKey);
                JSArray arr = new JSArray();
                if (noteHistDir.exists() && noteHistDir.isDirectory()) {
                    File[] files = noteHistDir.listFiles((d, name) -> name.endsWith(".json"));
                    if (files != null) {
                        Arrays.sort(files, (a, b) -> b.getName().compareTo(a.getName()));
                        for (File f : files) {
                            try {
                                String raw = readTextFile(f);
                                JSONObject obj = new JSONObject(raw);
                                JSObject item = new JSObject();
                                item.put("id", obj.optString("id", f.getName().replaceFirst("\\.json$", "")));
                                item.put("savedAt", obj.optLong("savedAt", f.lastModified()));
                                item.put("title", obj.optString("title", ""));
                                item.put("content", obj.optString("content", ""));
                                arr.put(item);
                            } catch (Exception ignored) {}
                        }
                    }
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("snapshots", arr);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("读取历史快照失败: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void deleteHistoryForNote(PluginCall call) {
        final String safeKey = sanitizeHistoryKey(call.getString("noteKey", ""));
        executor.execute(() -> {
            try {
                if (!safeKey.isEmpty()) {
                    File histRoot = new File(getNotesRootDir(getContext()), HISTORY_DIR_NAME);
                    File noteHistDir = resolveSafeChild(histRoot, safeKey);
                    if (noteHistDir.exists()) {
                        deleteRecursive(noteHistDir);
                    }
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("清理历史快照失败: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void listDirectory(PluginCall call) {
        final String rel = call.getString("path", "");
        executor.execute(() -> {
            try {
                Context ctx = getContext();
                File extRoot = Environment.getExternalStorageDirectory();
                File notesRoot = getNotesRootDir(ctx);
                String notesCanon = notesRoot.getCanonicalPath();
                File target = (rel == null || rel.trim().isEmpty()) ? extRoot : resolveSafeChild(extRoot, rel);

                JSArray folders = new JSArray();
                JSArray files = new JSArray();

                File[] children = target.listFiles();
                if (children != null) {
                    Arrays.sort(children, Comparator.comparing(f -> f.getName().toLowerCase()));
                    for (File f : children) {
                        String name = f.getName();
                        if (name.startsWith(".")) continue;
                        String canon = f.getCanonicalPath();
                        if (canon.equals(notesCanon) || canon.startsWith(notesCanon + File.separator)) continue;
                        String childRel = (rel == null || rel.trim().isEmpty()) ? name : rel + "/" + name;
                        if (f.isDirectory()) {
                            JSObject obj = new JSObject();
                            obj.put("name", name);
                            obj.put("path", childRel);
                            obj.put("fileCount", countMdQuick(f, notesCanon, 0));
                            folders.put(obj);
                        } else if (f.isFile() && isMarkdownFile(name)) {
                            JSObject obj = new JSObject();
                            obj.put("id", canon);
                            obj.put("filename", name);
                            obj.put("sourceDir", (rel == null || rel.isEmpty()) ? "" : rel + "/");
                            obj.put("absPath", canon);
                            obj.put("sizeBytes", f.length());
                            obj.put("updatedAt", f.lastModified());
                            files.put(obj);
                        }
                    }
                }

                JSObject ret = new JSObject();
                ret.put("path", rel != null ? rel : "");
                ret.put("folders", folders);
                ret.put("files", files);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("读取目录失败: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void scanExternal(PluginCall call) {
        final JSArray scopesArr = call.getArray("scopes");
        executor.execute(() -> {
            try {
                Context ctx = getContext();
                File extRoot = Environment.getExternalStorageDirectory();
                String notesCanon = getNotesRootDir(ctx).getCanonicalPath();
                List<String> scopes = new ArrayList<>();
                if (scopesArr != null) {
                    for (int i = 0; i < scopesArr.length(); i++) {
                        try {
                            String s = scopesArr.getString(i);
                            if (s != null && !s.trim().isEmpty()) scopes.add(s.trim());
                        } catch (JSONException ignored) {}
                    }
                }
                if (scopes.isEmpty()) {
                    scopes.add("Download/");
                    scopes.add("Documents/");
                }

                JSArray found = new JSArray();
                int[] cap = new int[]{0};
                for (String sc : scopes) {
                    String clean = sc.replaceAll("^/+|/+$", "");
                    File dir = resolveSafeChild(extRoot, clean);
                    if (dir.exists() && dir.isDirectory()) {
                        scanExternalRecursive(dir, clean, notesCanon, 0, found, cap);
                    }
                }
                JSObject ret = new JSObject();
                ret.put("files", found);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("扫描外部 .md 失败: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void moveExternalFiles(PluginCall call) {
        final JSArray pathsArr = call.getArray("absPaths");
        final String targetFolder = call.getString("targetFolderPath", "");
        executor.execute(() -> {
            try {
                File root = getNotesRootDir(getContext());
                File destDir = (targetFolder == null || targetFolder.trim().isEmpty())
                    ? root
                    : resolveSafeChild(root, targetFolder);
                if (!destDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    destDir.mkdirs();
                }

                JSArray imported = new JSArray();
                if (pathsArr != null) {
                    for (int i = 0; i < pathsArr.length(); i++) {
                        String abs = null;
                        try { abs = pathsArr.getString(i); } catch (JSONException ignored) {}
                        if (abs == null || abs.trim().isEmpty()) continue;
                        File src = new File(abs);
                        if (!src.exists() || !src.isFile()) continue;

                        String origName = src.getName();
                        String uniqueName = makeUniqueFileName(destDir, origName);
                        File dst = new File(destDir, uniqueName);
                        String content = readTextFile(src);

                        if (!src.renameTo(dst)) {
                            copyFile(src, dst);
                            //noinspection ResultOfMethodCallIgnored
                            src.delete();
                        }

                        JSObject obj = new JSObject();
                        obj.put("filename", uniqueName);
                        obj.put("title", uniqueName.replaceFirst("(?i)\\.(md|markdown|txt)$", ""));
                        obj.put("content", content);
                        obj.put("folderPath", targetFolder != null ? targetFolder : "");
                        obj.put("updatedAt", dst.lastModified());
                        imported.put(obj);
                    }
                }

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("imported", imported);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("移动导入失败: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void moveExternalFolder(PluginCall call) {
        final String rawSource = call.getString("sourceRelPath", "");
        final String rawTarget = call.getString("targetFolderPath", "");
        final boolean keepRootDir = call.getBoolean("keepRootDir", false);
        executor.execute(() -> {
            try {
                String cleanSrc = (rawSource == null ? "" : rawSource.trim())
                    .replace('\\', '/')
                    .replaceAll("^/+|/+$", "");
                if (cleanSrc.isEmpty()) {
                    call.reject("请选择具体的外部文件夹，不支持整盘根目录");
                    return;
                }
                String cleanTarget = (rawTarget == null ? "" : rawTarget.trim())
                    .replace('\\', '/')
                    .replaceAll("^/+|/+$", "");

                Context ctx = getContext();
                File extRoot = Environment.getExternalStorageDirectory();
                File notesRoot = getNotesRootDir(ctx);
                String notesCanon = notesRoot.getCanonicalPath();
                File srcRoot = resolveSafeChild(extRoot, cleanSrc);
                String srcCanon = srcRoot.getCanonicalPath();

                if (srcCanon.equals(notesCanon) || srcCanon.startsWith(notesCanon + File.separator)) {
                    call.reject("不能导入应用自身的笔记目录");
                    return;
                }

                if (!srcRoot.exists() || !srcRoot.isDirectory()) {
                    JSObject missingRet = new JSObject();
                    missingRet.put("ok", true);
                    missingRet.put("missing", true);
                    missingRet.put("movedCount", 0);
                    missingRet.put("imported", new JSArray());
                    missingRet.put("folders", new JSArray());
                    missingRet.put("deletedSourceRoot", false);
                    missingRet.put("keptNonMdCount", 0);
                    missingRet.put("sourceRelPath", cleanSrc);
                    missingRet.put("rootGroupPath", "");
                    call.resolve(missingRet);
                    return;
                }

                String srcName = srcRoot.getName();
                String baseGroupPath = cleanTarget.isEmpty() ? srcName : cleanTarget + "/" + srcName;

                JSArray imported = new JSArray();
                LinkedHashSet<String> createdFolders = new LinkedHashSet<>();
                Set<String> visitedCanon = new HashSet<>();
                int[] cap = new int[]{0};
                int[] keptNonMd = new int[]{0};

                int totalMoved = moveExternalFolderRecursive(
                    srcRoot,
                    "",
                    baseGroupPath,
                    extRoot,
                    notesRoot,
                    notesCanon,
                    0,
                    cap,
                    visitedCanon,
                    createdFolders,
                    imported,
                    keptNonMd
                );

                boolean deletedSourceRoot = false;
                if (!keepRootDir && totalMoved > 0 && !isProtectedExternalDir(srcRoot, extRoot, notesRoot)) {
                    File[] remain = srcRoot.listFiles();
                    if (remain != null && remain.length == 0) {
                        deletedSourceRoot = srcRoot.delete();
                    }
                }

                JSArray foldersArr = new JSArray();
                for (String fp : createdFolders) {
                    foldersArr.put(fp);
                }

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("missing", false);
                ret.put("movedCount", totalMoved);
                ret.put("imported", imported);
                ret.put("folders", foldersArr);
                ret.put("deletedSourceRoot", deletedSourceRoot);
                ret.put("keptNonMdCount", keptNonMd[0]);
                ret.put("sourceRelPath", cleanSrc);
                ret.put("rootGroupPath", baseGroupPath);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("整夹移入失败: " + ex.getMessage());
            }
        });
    }

    private boolean isProtectedExternalDir(File dir, File extRoot, File notesRoot) {
        try {
            String dirCanon = dir.getCanonicalPath();
            String extCanon = extRoot.getCanonicalPath();
            String notesCanon = notesRoot.getCanonicalPath();
            if (dirCanon.equals(extCanon)) return true;
            if (notesCanon.equals(dirCanon) || notesCanon.startsWith(dirCanon + File.separator)) return true;
            File parent = dir.getParentFile();
            if (parent != null && parent.getCanonicalPath().equals(extCanon)) {
                String lower = dir.getName().toLowerCase();
                switch (lower) {
                    case "download":
                    case "downloads":
                    case "documents":
                    case "dcim":
                    case "pictures":
                    case "music":
                    case "movies":
                    case "alarms":
                    case "notifications":
                    case "ringtones":
                    case "podcasts":
                    case "audiobooks":
                    case "android":
                    case "recordings":
                        return true;
                    default:
                        return false;
                }
            }
        } catch (IOException ignored) {
            return true;
        }
        return false;
    }

    private int moveExternalFolderRecursive(
        File curDir,
        String subRel,
        String baseGroupPath,
        File extRoot,
        File notesRoot,
        String notesCanon,
        int depth,
        int[] cap,
        Set<String> visitedCanon,
        LinkedHashSet<String> createdFolders,
        JSArray imported,
        int[] keptNonMd
    ) throws IOException {
        if (depth > 10 || cap[0] >= 500) return 0;
        String curCanon = curDir.getCanonicalPath();
        if (curCanon.equals(notesCanon) || curCanon.startsWith(notesCanon + File.separator)) return 0;
        if (!visitedCanon.add(curCanon)) return 0;

        File[] children = curDir.listFiles();
        if (children == null) return 0;
        Arrays.sort(children, Comparator.comparing(f -> f.getName().toLowerCase()));

        int moved = 0;
        for (File child : children) {
            if (cap[0] >= 500) break;
            String name = child.getName();
            if (name.startsWith(".")) continue;

            if (child.isDirectory()) {
                String nextSub = subRel.isEmpty() ? name : subRel + "/" + name;
                int childMoved = moveExternalFolderRecursive(
                    child,
                    nextSub,
                    baseGroupPath,
                    extRoot,
                    notesRoot,
                    notesCanon,
                    depth + 1,
                    cap,
                    visitedCanon,
                    createdFolders,
                    imported,
                    keptNonMd
                );
                moved += childMoved;
                if (childMoved > 0 && !isProtectedExternalDir(child, extRoot, notesRoot)) {
                    File[] remain = child.listFiles();
                    if (remain != null && remain.length == 0) {
                        //noinspection ResultOfMethodCallIgnored
                        child.delete();
                    }
                }
            } else if (child.isFile() && isMarkdownFile(name)) {
                String noteFolderPath = subRel.isEmpty() ? baseGroupPath : baseGroupPath + "/" + subRel;
                File destDir = resolveSafeChild(notesRoot, noteFolderPath);
                if (!destDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    destDir.mkdirs();
                }

                String[] parts = noteFolderPath.split("/");
                StringBuilder acc = new StringBuilder();
                for (String part : parts) {
                    if (part.isEmpty()) continue;
                    if (acc.length() > 0) acc.append("/");
                    acc.append(part);
                    createdFolders.add(acc.toString());
                }

                String uniqueName = makeUniqueFileName(destDir, name);
                File dst = new File(destDir, uniqueName);
                String content = readTextFile(child);
                if (!child.renameTo(dst)) {
                    copyFile(child, dst);
                    //noinspection ResultOfMethodCallIgnored
                    child.delete();
                }

                JSObject obj = new JSObject();
                obj.put("filename", uniqueName);
                obj.put("title", uniqueName.replaceFirst("(?i)\\.(md|markdown|txt)$", ""));
                obj.put("content", content);
                obj.put("folderPath", noteFolderPath);
                obj.put("updatedAt", dst.lastModified());
                imported.put(obj);

                moved++;
                cap[0]++;
            } else if (child.isFile()) {
                keptNonMd[0]++;
            }
        }
        return moved;
    }

    @PluginMethod
    public void shareFiles(PluginCall call) {
        final JSArray filesArr = call.getArray("files");
        final String title = call.getString("title", "分享便签");
        if (filesArr == null || filesArr.length() == 0) {
            call.reject("没有可分享的文件");
            return;
        }
        executor.execute(() -> {
            try {
                Context ctx = getContext();
                File shareDir = new File(ctx.getCacheDir(), "shared_exports");
                if (!shareDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    shareDir.mkdirs();
                } else {
                    File[] old = shareDir.listFiles();
                    if (old != null) {
                        for (File f : old) {
                            //noinspection ResultOfMethodCallIgnored
                            f.delete();
                        }
                    }
                }

                ArrayList<Uri> uris = new ArrayList<>();
                String commonMime = null;
                java.util.HashSet<String> usedNames = new java.util.HashSet<>();

                for (int i = 0; i < filesArr.length(); i++) {
                    JSONObject item = filesArr.getJSONObject(i);
                    String rawName = item.optString("name", "note_" + (i + 1) + ".md");
                    String safeName = uniqueShareCacheName(rawName.replaceAll("[/\\\\:*?\"<>|]", "_"), usedNames);
                    String mime = normalizeShareMime(item.optString("mimeType", "application/octet-stream"), safeName);
                    String base64 = item.optString("base64", "");

                    byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                    if (bytes == null || bytes.length == 0) {
                        throw new IOException("分享文件内容为空: " + safeName);
                    }
                    File outFile = new File(shareDir, safeName);
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        fos.write(bytes);
                        fos.flush();
                    }
                    Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", outFile);
                    uris.add(uri);
                    if (commonMime == null) commonMime = mime;
                    else if (!commonMime.equals(mime)) commonMime = "*/*";
                }

                final String finalMime = commonMime != null ? commonMime : "*/*";
                Intent intent = buildSendIntent(finalMime, uris, null);
                grantShareUriPermissions(ctx, uris);
                startShareChooser(ctx, intent, title, uris, null);

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("count", uris.size());
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("唤起系统分享失败: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void shareText(PluginCall call) {
        final String text = call.getString("text", "");
        final String title = call.getString("title", "分享便签");
        if (text == null || text.trim().isEmpty()) {
            call.reject("没有可分享的文本");
            return;
        }
        executor.execute(() -> {
            try {
                Context ctx = getContext();
                Intent intent = buildSendIntent("text/plain", null, text);
                startShareChooser(ctx, intent, title, null, text);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("唤起系统分享失败: " + ex.getMessage());
            }
        });
    }

    private String uniqueShareCacheName(String rawName, java.util.HashSet<String> used) {
        String name = (rawName == null || rawName.trim().isEmpty()) ? "note.md" : rawName.trim();
        String lower = name.toLowerCase();
        if (!used.contains(lower)) {
            used.add(lower);
            return name;
        }
        int dot = name.lastIndexOf('.');
        String base = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        int i = 1;
        String next;
        do {
            next = base + "(" + i + ")" + ext;
            i++;
        } while (used.contains(next.toLowerCase()));
        used.add(next.toLowerCase());
        return next;
    }

    private String normalizeShareMime(String mime, String fileName) {
        String clean = mime == null ? "" : mime.split(";")[0].trim().toLowerCase();
        String lowerName = fileName == null ? "" : fileName.toLowerCase();
        if (lowerName.endsWith(".md") || "text/markdown".equals(clean) || "text/x-markdown".equals(clean)) {
            return "text/plain";
        }
        if (lowerName.endsWith(".png")) return "image/png";
        if (clean.isEmpty()) return "application/octet-stream";
        return clean;
    }

    private Intent buildSendIntent(String mime, ArrayList<Uri> uris, String text) {
        Intent intent;
        if (uris != null && uris.size() > 1) {
            intent = new Intent(Intent.ACTION_SEND_MULTIPLE);
            intent.setType(mime);
            intent.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
        } else {
            intent = new Intent(Intent.ACTION_SEND);
            intent.setType(mime);
            if (uris != null && uris.size() == 1) {
                intent.putExtra(Intent.EXTRA_STREAM, uris.get(0));
            }
        }
        if (text != null) intent.putExtra(Intent.EXTRA_TEXT, text);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        if (uris != null && !uris.isEmpty()) {
            ClipData clip = ClipData.newUri(getContext().getContentResolver(), "mdnotes-share", uris.get(0));
            for (int i = 1; i < uris.size(); i++) {
                clip.addItem(new ClipData.Item(uris.get(i)));
            }
            intent.setClipData(clip);
        }
        return intent;
    }

    private void grantShareUriPermissions(Context ctx, ArrayList<Uri> uris) {
        if (uris == null) return;
        String[] pkgs = new String[] { "com.tencent.mm", "com.tencent.wework" };
        for (Uri uri : uris) {
            for (String pkg : pkgs) {
                try {
                    ctx.grantUriPermission(pkg, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } catch (Exception ignored) {
                }
            }
        }
    }

    private boolean isPackageInstalled(Context ctx, String pkg) {
        try {
            ctx.getPackageManager().getPackageInfo(pkg, 0);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private Intent resolvePinnedAppIntent(Context ctx, String pkg, Intent baseIntent, ArrayList<Uri> uris, String text) {
        if (!isPackageInstalled(ctx, pkg)) return null;
        String[] mimeTries = mimeFallbacks(baseIntent.getType());
        for (String mime : mimeTries) {
            Intent probe = buildSendIntent(mime, uris, text);
            probe.setPackage(pkg);
            List<ResolveInfo> hits = ctx.getPackageManager().queryIntentActivities(probe, PackageManager.MATCH_DEFAULT_ONLY);
            if (hits != null && !hits.isEmpty()) {
                ResolveInfo ri = hits.get(0);
                Intent pinned = buildSendIntent(mime, uris, text);
                pinned.setClassName(ri.activityInfo.packageName, ri.activityInfo.name);
                pinned.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                return pinned;
            }
        }
        // 多文件时也把全部 URI 交给目标应用，避免只发出第一张却让用户以为已经全部发出
        Intent fallback = buildSendIntent(mimeTries[mimeTries.length - 1], uris, text);
        fallback.setPackage(pkg);
        fallback.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        return fallback;
    }

    private String[] mimeFallbacks(String mime) {
        String clean = mime == null ? "*/*" : mime;
        if (clean.startsWith("image/")) {
            return new String[] { clean, "image/*", "*/*" };
        }
        if ("text/plain".equals(clean)) {
            return new String[] { "text/plain", "*/*" };
        }
        if (clean.contains("wordprocessingml") || clean.contains("msword")) {
            return new String[] { clean, "application/octet-stream", "*/*", "application/*" };
        }
        return new String[] { clean, "application/octet-stream", "*/*", "text/plain" };
    }

    private void startShareChooser(Context ctx, Intent intent, String title, ArrayList<Uri> uris, String text) {
        ArrayList<Intent> initial = new ArrayList<>();
        Intent wechat = resolvePinnedAppIntent(ctx, "com.tencent.mm", intent, uris, text);
        if (wechat != null) initial.add(wechat);
        Intent wecom = resolvePinnedAppIntent(ctx, "com.tencent.wework", intent, uris, text);
        if (wecom != null) initial.add(wecom);

        Intent chooser = Intent.createChooser(intent, title);
        if (!initial.isEmpty()) {
            chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, initial.toArray(new Parcelable[0]));
        }
        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        ctx.startActivity(chooser);
    }

    private int migrateLegacyPrivateDirToPublic(Context ctx, File publicRoot) {
        try {
            File privateBase = ctx.getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS);
            if (privateBase == null) privateBase = ctx.getFilesDir();
            File privateRoot = new File(privateBase, ROOT_FOLDER_NAME);
            if (!privateRoot.exists() || !privateRoot.isDirectory()) return 0;
            if (privateRoot.getCanonicalPath().equals(publicRoot.getCanonicalPath())) return 0;
            File marker = new File(privateRoot, MIGRATED_MARKER);
            if (marker.exists()) return 0;

            int migrated = 0;
            migrated += mergeDirMdFiles(privateRoot, publicRoot, true);
            migrated += mergeDirMdFiles(new File(privateRoot, ".private"), new File(publicRoot, ".private"), false);
            migrated += mergeDirMdFiles(new File(privateRoot, ".trash"), new File(publicRoot, ".trash"), false);

            File privMeta = new File(privateRoot, META_FILE_NAME);
            File pubMeta = new File(publicRoot, META_FILE_NAME);
            if (privMeta.exists() && privMeta.isFile() && !pubMeta.exists()) {
                copyFile(privMeta, pubMeta);
            }

            writeTextFile(marker, "migrated=" + migrated + "\ntime=" + System.currentTimeMillis() + "\n");
            return migrated;
        } catch (Exception ignored) {
            return 0;
        }
    }

    private int mergeDirMdFiles(File srcDir, File dstDir, boolean includeSubdirs) throws IOException {
        if (!srcDir.exists() || !srcDir.isDirectory()) return 0;
        File[] children = srcDir.listFiles();
        if (children == null) return 0;
        int copied = 0;
        for (File f : children) {
            String name = f.getName();
            if (name.startsWith(".")) continue;
            if (f.isDirectory()) {
                if (includeSubdirs) {
                    copied += mergeDirMdFiles(f, new File(dstDir, name), true);
                }
            } else if (f.isFile() && isMarkdownFile(name)) {
                if (!dstDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    dstDir.mkdirs();
                }
                File sameName = new File(dstDir, name);
                if (sameName.exists()) {
                    String srcText = readTextFile(f);
                    String dstText = readTextFile(sameName);
                    if (srcText.equals(dstText)) {
                        continue;
                    }
                    String unique = makeUniqueFileName(dstDir, name);
                    copyFile(f, new File(dstDir, unique));
                } else {
                    copyFile(f, sameName);
                }
                copied++;
            }
        }
        return copied;
    }

    private void scanNormalTree(File dir, String relPrefix, JSArray folders, JSArray notes) throws IOException {
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File f : children) {
            String name = f.getName();
            if (name.startsWith(".")) continue;
            String rel = relPrefix.isEmpty() ? name : relPrefix + "/" + name;
            if (f.isDirectory()) {
                JSObject fo = new JSObject();
                fo.put("path", rel);
                fo.put("createdAt", f.lastModified());
                folders.put(fo);
                scanNormalTree(f, rel, folders, notes);
            } else if (f.isFile() && isMarkdownFile(name)) {
                notes.put(buildNoteJson(f, relPrefix, "normal"));
            }
        }
    }

    private void scanSpecialZone(File zoneDir, String zone, JSArray notes) throws IOException {
        if (!zoneDir.exists() || !zoneDir.isDirectory()) return;
        File[] children = zoneDir.listFiles();
        if (children == null) return;
        for (File f : children) {
            if (f.isFile() && isMarkdownFile(f.getName())) {
                notes.put(buildNoteJson(f, "", zone));
            }
        }
    }

    private JSObject buildNoteJson(File f, String folderPath, String zone) throws IOException {
        String filename = f.getName();
        String title = filename.replaceFirst("(?i)\\.(md|markdown|txt)$", "");
        JSObject obj = new JSObject();
        obj.put("id", zone + ":" + (folderPath.isEmpty() ? filename : folderPath + "/" + filename));
        obj.put("folderPath", folderPath);
        obj.put("title", title);
        obj.put("filename", filename);
        obj.put("content", readTextFile(f));
        obj.put("createdAt", f.lastModified());
        obj.put("updatedAt", f.lastModified());
        obj.put("zone", zone);
        return obj;
    }

    private void scanExternalRecursive(File dir, String rel, String notesCanon, int depth, JSArray out, int[] cap) throws IOException {
        if (depth > 4 || cap[0] >= 300) return;
        String canon = dir.getCanonicalPath();
        if (canon.equals(notesCanon) || canon.startsWith(notesCanon + File.separator)) return;
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File f : children) {
            if (cap[0] >= 300) return;
            String name = f.getName();
            if (name.startsWith(".")) continue;
            if (f.isDirectory()) {
                scanExternalRecursive(f, rel + "/" + name, notesCanon, depth + 1, out, cap);
            } else if (f.isFile() && isMarkdownFile(name)) {
                JSObject obj = new JSObject();
                obj.put("id", f.getCanonicalPath());
                obj.put("filename", name);
                obj.put("sourceDir", rel + "/");
                obj.put("absPath", f.getCanonicalPath());
                obj.put("sizeBytes", f.length());
                obj.put("updatedAt", f.lastModified());
                out.put(obj);
                cap[0]++;
            }
        }
    }

    private int countMdQuick(File dir, String notesCanon, int depth) {
        if (depth > 8) return 0;
        try {
            String canon = dir.getCanonicalPath();
            if (canon.equals(notesCanon) || canon.startsWith(notesCanon + File.separator)) return 0;
        } catch (IOException ignored) {
            return 0;
        }
        File[] children = dir.listFiles();
        if (children == null) return 0;
        int total = 0;
        for (File f : children) {
            if (f.getName().startsWith(".")) continue;
            if (f.isDirectory()) total += countMdQuick(f, notesCanon, depth + 1);
            else if (f.isFile() && isMarkdownFile(f.getName())) total++;
        }
        return total;
    }

    private boolean isMarkdownFile(String name) {
        String lower = name.toLowerCase();
        return lower.endsWith(".md") || lower.endsWith(".markdown");
    }

    private File resolveSafeChild(File base, String rel) throws IOException {
        File candidate = new File(base, rel.replaceFirst("^/+", ""));
        String baseCanon = base.getCanonicalPath();
        String candCanon = candidate.getCanonicalPath();
        if (!candCanon.equals(baseCanon) && !candCanon.startsWith(baseCanon + File.separator)) {
            throw new IOException("非法路径");
        }
        return candidate;
    }

    private String makeUniqueFileName(File dir, String origName) {
        File f = new File(dir, origName);
        if (!f.exists()) return origName;
        String ext = origName.toLowerCase().endsWith(".markdown") ? ".markdown" : ".md";
        String base = origName.replaceFirst("(?i)\\.(md|markdown)$", "");
        int i = 1;
        while (new File(dir, base + "(" + i + ")" + ext).exists()) {
            i++;
        }
        return base + "(" + i + ")" + ext;
    }

    private String readTextFile(File f) throws IOException {
        try (FileInputStream fis = new FileInputStream(f); ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = fis.read(buf)) != -1) {
                bos.write(buf, 0, n);
            }
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private void writeTextFile(File f, String content) throws IOException {
        File parent = f.getParentFile();
        if (parent != null && !parent.exists()) {
            //noinspection ResultOfMethodCallIgnored
            parent.mkdirs();
        }
        try (FileOutputStream fos = new FileOutputStream(f)) {
            fos.write(content.getBytes(StandardCharsets.UTF_8));
            fos.flush();
        }
    }

    private void copyFile(File src, File dst) throws IOException {
        try (FileInputStream in = new FileInputStream(src); FileOutputStream out = new FileOutputStream(dst)) {
            byte[] buf = new byte[16 * 1024];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            out.flush();
        }
    }

    private void copyDirectory(File src, File dst) throws IOException {
        if (!dst.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dst.mkdirs();
        }
        File[] children = src.listFiles();
        if (children == null) return;
        for (File f : children) {
            File target = new File(dst, f.getName());
            if (f.isDirectory()) copyDirectory(f, target);
            else copyFile(f, target);
        }
    }

    private void deleteRecursive(File target) {
        if (target.isDirectory()) {
            File[] children = target.listFiles();
            if (children != null) {
                for (File f : children) deleteRecursive(f);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        target.delete();
    }
}
