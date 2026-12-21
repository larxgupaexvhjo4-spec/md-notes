package com.youhu.mdnotes;

import android.util.Xml;
import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.xmlpull.v1.XmlPullParser;

/**
 * 全离线零外部依赖文档转 Markdown 工具类
 * 支持 .docx（标题/加粗/斜体/删除线/列表/表格）、.html/.htm、.rtf、.txt（UTF-8/GB18030）与旧版 .doc 尽力提取纯文本。
 */
public final class DocToMarkdownConverter {

    private DocToMarkdownConverter() {}

    public static String stripExtension(String filename) {
        if (filename == null) return "未命名";
        String clean = filename.trim().replaceFirst("(?i)\\.(docx|doc|rtf|html|htm|md|markdown|txt)$", "");
        return clean.isEmpty() ? "未命名" : clean;
    }

    public static boolean isDocxZip(File file) {
        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(file)))) {
            ZipEntry entry;
            int guard = 0;
            while ((entry = zis.getNextEntry()) != null && guard < 200) {
                if ("word/document.xml".equalsIgnoreCase(entry.getName())) {
                    return true;
                }
                zis.closeEntry();
                guard++;
            }
        } catch (Exception ignored) {}
        return false;
    }

    public static String readTextSmart(File file) throws Exception {
        byte[] bytes = readAllBytes(file, 8 * 1024 * 1024);
        if (bytes.length >= 3
            && (bytes[0] & 0xFF) == 0xEF
            && (bytes[1] & 0xFF) == 0xBB
            && (bytes[2] & 0xFF) == 0xBF) {
            return new String(bytes, 3, bytes.length - 3, StandardCharsets.UTF_8);
        }
        try {
            CharsetDecoder decoder = StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT);
            return decoder.decode(ByteBuffer.wrap(bytes)).toString();
        } catch (CharacterCodingException ex) {
            try {
                return new String(bytes, Charset.forName("GB18030"));
            } catch (Exception ignored) {
                return new String(bytes, StandardCharsets.UTF_8);
            }
        }
    }

    public static String convertDocxToMarkdown(File file) throws Exception {
        byte[] docXml = null;
        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(file)))) {
            ZipEntry entry;
            byte[] buf = new byte[16 * 1024];
            while ((entry = zis.getNextEntry()) != null) {
                if ("word/document.xml".equalsIgnoreCase(entry.getName())) {
                    ByteArrayOutputStream bos = new ByteArrayOutputStream();
                    int n;
                    while ((n = zis.read(buf)) != -1) {
                        bos.write(buf, 0, n);
                    }
                    docXml = bos.toByteArray();
                    break;
                }
                zis.closeEntry();
            }
        }
        if (docXml == null || docXml.length == 0) {
            throw new IllegalStateException("未找到 word/document.xml 内容");
        }

        XmlPullParser parser = Xml.newPullParser();
        parser.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, true);
        parser.setInput(new ByteArrayInputStream(docXml), "UTF-8");

        StringBuilder out = new StringBuilder();
        int tableDepth = 0;
        boolean inCell = false;
        boolean inPara = false;
        boolean inRun = false;
        boolean inText = false;
        boolean isListPara = false;
        int headingLevel = 0;

        boolean inRunProps = false;
        boolean runBold = false;
        boolean runItalic = false;
        boolean runStrike = false;

        StringBuilder paraBuf = new StringBuilder();
        StringBuilder runBuf = new StringBuilder();
        StringBuilder cellBuf = new StringBuilder();
        List<List<String>> tableRows = new ArrayList<>();
        List<String> currentRow = null;

        int event = parser.getEventType();
        while (event != XmlPullParser.END_DOCUMENT) {
            String name = parser.getName();
            if (name == null) name = "";

            if (event == XmlPullParser.START_TAG) {
                if ("tbl".equals(name)) {
                    if (tableDepth == 0) {
                        tableRows = new ArrayList<>();
                    }
                    tableDepth++;
                } else if ("tr".equals(name) && tableDepth == 1) {
                    currentRow = new ArrayList<>();
                } else if ("tc".equals(name) && tableDepth == 1) {
                    inCell = true;
                    cellBuf.setLength(0);
                } else if ("p".equals(name)) {
                    inPara = true;
                    headingLevel = 0;
                    isListPara = false;
                    paraBuf.setLength(0);
                } else if ("pStyle".equals(name) && inPara && tableDepth == 0) {
                    String val = getAttrVal(parser, "val");
                    headingLevel = parseHeadingLevel(val);
                } else if ("numPr".equals(name) && inPara && tableDepth == 0) {
                    isListPara = true;
                } else if ("r".equals(name)) {
                    inRun = true;
                    runBold = false;
                    runItalic = false;
                    runStrike = false;
                    runBuf.setLength(0);
                } else if ("rPr".equals(name) && inRun) {
                    inRunProps = true;
                } else if (inRunProps && ("b".equals(name) || "bCs".equals(name))) {
                    String val = getAttrVal(parser, "val");
                    if (!"0".equals(val) && !"false".equalsIgnoreCase(val)) runBold = true;
                } else if (inRunProps && ("i".equals(name) || "iCs".equals(name))) {
                    String val = getAttrVal(parser, "val");
                    if (!"0".equals(val) && !"false".equalsIgnoreCase(val)) runItalic = true;
                } else if (inRunProps && "strike".equals(name)) {
                    String val = getAttrVal(parser, "val");
                    if (!"0".equals(val) && !"false".equalsIgnoreCase(val)) runStrike = true;
                } else if ("t".equals(name) && inRun) {
                    inText = true;
                } else if ("tab".equals(name) && inRun) {
                    runBuf.append("    ");
                } else if ("br".equals(name) && inRun) {
                    runBuf.append(tableDepth > 0 ? " " : "\n");
                }
            } else if (event == XmlPullParser.TEXT) {
                if (inText) {
                    String txt = parser.getText();
                    if (txt != null) runBuf.append(txt);
                }
            } else if (event == XmlPullParser.END_TAG) {
                if ("t".equals(name)) {
                    inText = false;
                } else if ("rPr".equals(name)) {
                    inRunProps = false;
                } else if ("r".equals(name) && inRun) {
                    inRun = false;
                    String seg = runBuf.toString();
                    if (!seg.isEmpty()) {
                        if (tableDepth == 0 && !seg.trim().isEmpty()) {
                            String trimmedLead = seg.replaceAll("^\\s+", "");
                            String lead = seg.substring(0, seg.length() - trimmedLead.length());
                            String core = trimmedLead.replaceAll("\\s+$", "");
                            String trail = trimmedLead.substring(core.length());
                            if (runStrike) core = "~~" + core + "~~";
                            if (runBold && runItalic) core = "***" + core + "***";
                            else if (runBold) core = "**" + core + "**";
                            else if (runItalic) core = "*" + core + "*";
                            paraBuf.append(lead).append(core).append(trail);
                        } else {
                            paraBuf.append(seg);
                        }
                    }
                } else if ("p".equals(name) && inPara) {
                    inPara = false;
                    String line = paraBuf.toString().trim();
                    if (tableDepth > 0 && inCell) {
                        if (!line.isEmpty()) {
                            if (cellBuf.length() > 0) cellBuf.append(" ");
                            cellBuf.append(line.replace("|", "\\|").replace("\n", " "));
                        }
                    } else if (!line.isEmpty()) {
                        if (headingLevel > 0) {
                            StringBuilder h = new StringBuilder();
                            for (int i = 0; i < headingLevel; i++) h.append('#');
                            out.append(h).append(' ').append(line).append("\n\n");
                        } else if (isListPara) {
                            out.append("- ").append(line).append("\n");
                        } else {
                            out.append(line).append("\n\n");
                        }
                    } else if (tableDepth == 0) {
                        out.append("\n");
                    }
                } else if ("tc".equals(name) && tableDepth == 1 && inCell) {
                    inCell = false;
                    if (currentRow != null) {
                        currentRow.add(cellBuf.toString().trim());
                    }
                } else if ("tr".equals(name) && tableDepth == 1) {
                    if (currentRow != null && !currentRow.isEmpty()) {
                        tableRows.add(currentRow);
                    }
                    currentRow = null;
                } else if ("tbl".equals(name)) {
                    tableDepth = Math.max(0, tableDepth - 1);
                    if (tableDepth == 0 && !tableRows.isEmpty()) {
                        appendMarkdownTable(out, tableRows);
                        out.append("\n");
                    }
                }
            }
            event = parser.next();
        }

        return normalizeBlankLines(out.toString());
    }

    public static String convertHtmlToMarkdown(String html) {
        if (html == null) return "";
        String s = html;
        s = s.replaceAll("(?is)<script[^>]*>.*?</script>", "");
        s = s.replaceAll("(?is)<style[^>]*>.*?</style>", "");
        s = s.replaceAll("(?is)<h1[^>]*>(.*?)</h1>", "\n# $1\n\n");
        s = s.replaceAll("(?is)<h2[^>]*>(.*?)</h2>", "\n## $1\n\n");
        s = s.replaceAll("(?is)<h3[^>]*>(.*?)</h3>", "\n### $1\n\n");
        s = s.replaceAll("(?is)<h4[^>]*>(.*?)</h4>", "\n#### $1\n\n");
        s = s.replaceAll("(?is)<(strong|b)[^>]*>(.*?)</\\1>", "**$2**");
        s = s.replaceAll("(?is)<(em|i)[^>]*>(.*?)</\\1>", "*$2*");
        s = s.replaceAll("(?is)<li[^>]*>(.*?)</li>", "- $1\n");
        s = s.replaceAll("(?i)<br\\s*/?>", "\n");
        s = s.replaceAll("(?i)</(p|div|tr)>", "\n\n");
        s = s.replaceAll("(?is)<[^>]+>", "");
        s = decodeHtmlEntities(s);
        return normalizeBlankLines(s);
    }

    public static String convertRtfToMarkdown(File file) throws Exception {
        byte[] bytes = readAllBytes(file, 6 * 1024 * 1024);
        String raw = new String(bytes, StandardCharsets.ISO_8859_1);
        StringBuilder out = new StringBuilder();
        int len = raw.length();
        int depth = 0;
        int skipDepth = -1;
        ByteArrayOutputStream hexBuf = new ByteArrayOutputStream();
        Charset gbk = Charset.forName("GB18030");

        for (int i = 0; i < len; i++) {
            char ch = raw.charAt(i);
            if (ch == '{') {
                flushHexBytes(out, hexBuf, gbk);
                depth++;
                if (skipDepth == -1 && i + 1 < len) {
                    String peek = raw.substring(i + 1, Math.min(len, i + 20)).toLowerCase(Locale.US);
                    if (peek.startsWith("\\*") || peek.startsWith("\\fonttbl") || peek.startsWith("\\colortbl")
                        || peek.startsWith("\\stylesheet") || peek.startsWith("\\info") || peek.startsWith("\\pict")) {
                        skipDepth = depth;
                    }
                }
            } else if (ch == '}') {
                flushHexBytes(out, hexBuf, gbk);
                if (skipDepth == depth) skipDepth = -1;
                depth = Math.max(0, depth - 1);
            } else if (skipDepth != -1) {
                continue;
            } else if (ch == '\\' && i + 1 < len) {
                char next = raw.charAt(i + 1);
                if (next == '\'' && i + 3 < len) {
                    String hex = raw.substring(i + 2, i + 4);
                    try {
                        hexBuf.write(Integer.parseInt(hex, 16));
                        i += 3;
                        continue;
                    } catch (NumberFormatException ignored) {}
                }
                flushHexBytes(out, hexBuf, gbk);
                if (next == '\\' || next == '{' || next == '}') {
                    out.append(next);
                    i++;
                } else if (next == '\n' || next == '\r') {
                    out.append('\n');
                    i++;
                } else {
                    int j = i + 1;
                    while (j < len && Character.isLetter(raw.charAt(j))) j++;
                    String word = raw.substring(i + 1, j);
                    int k = j;
                    if (k < len && (raw.charAt(k) == '-' || Character.isDigit(raw.charAt(k)))) {
                        k++;
                        while (k < len && Character.isDigit(raw.charAt(k))) k++;
                    }
                    String numStr = raw.substring(j, k);
                    if (k < len && raw.charAt(k) == ' ') k++;
                    i = k - 1;

                    if ("par".equals(word) || "line".equals(word)) {
                        out.append('\n');
                    } else if ("tab".equals(word)) {
                        out.append("    ");
                    } else if ("u".equals(word) && !numStr.isEmpty()) {
                        try {
                            int code = Integer.parseInt(numStr);
                            if (code < 0) code += 65536;
                            out.append((char) code);
                            if (i + 1 < len && raw.charAt(i + 1) == '?') i++;
                        } catch (NumberFormatException ignored) {}
                    }
                }
            } else if (ch != '\r' && ch != '\n') {
                flushHexBytes(out, hexBuf, gbk);
                out.append(ch);
            }
        }
        flushHexBytes(out, hexBuf, gbk);
        return normalizeBlankLines(out.toString());
    }

    /**
     * 旧版二进制 .doc（OLE2）尽力提取可读 UTF-16LE 文本段落（无外部 POI 依赖）。
     */
    public static String tryExtractLegacyDocText(File file) {
        try {
            byte[] bytes = readAllBytes(file, 4 * 1024 * 1024);
            StringBuilder best = new StringBuilder();
            StringBuilder cur = new StringBuilder();
            int len = bytes.length - 1;

            for (int i = 0; i < len; i += 2) {
                int lo = bytes[i] & 0xFF;
                int hi = bytes[i + 1] & 0xFF;
                char c = (char) ((hi << 8) | lo);
                if (c == '\r' || c == '\n') {
                    cur.append('\n');
                } else if (isReadableDocChar(c)) {
                    cur.append(c);
                } else {
                    if (cur.length() >= 12) {
                        String seg = cleanDocSegment(cur.toString());
                        if (seg.length() >= 8) {
                            best.append(seg).append("\n\n");
                        }
                    }
                    cur.setLength(0);
                }
            }
            if (cur.length() >= 12) {
                String seg = cleanDocSegment(cur.toString());
                if (seg.length() >= 8) best.append(seg);
            }

            String res = normalizeBlankLines(best.toString());
            // 简单过滤掉只有 ASCII 类名/系统元数据、不含实质中文或句子的内容
            Matcher m = Pattern.compile("[\\u4e00-\\u9fff]|[A-Za-z]{3,}\\s+[A-Za-z]{3,}").matcher(res);
            int hits = 0;
            while (m.find() && hits < 4) hits++;
            return hits >= 2 ? res : "";
        } catch (Exception ignored) {
            return "";
        }
    }

    private static boolean isReadableDocChar(char c) {
        if (c >= 0x4E00 && c <= 0x9FFF) return true; // 中日韩统一表意文字
        if (c >= 0x3000 && c <= 0x303F) return true; // 中文标点
        if (c >= 0xFF00 && c <= 0xFFEF) return true; // 全角字符
        if (c >= 0x20 && c <= 0x7E) return true;     // 可见 ASCII
        if (c == '\t') return true;
        return false;
    }

    private static String cleanDocSegment(String raw) {
        String s = raw.replaceAll("(?m)^\\s*(Times New Roman|Arial|Calibri|Normal|Heading\\s*\\d*|Microsoft Word.*|Root Entry|WordDocument)\\s*$", "");
        s = s.replaceAll("[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F]", "");
        return s.trim();
    }

    private static void flushHexBytes(StringBuilder out, ByteArrayOutputStream hexBuf, Charset charset) {
        if (hexBuf.size() == 0) return;
        out.append(new String(hexBuf.toByteArray(), charset));
        hexBuf.reset();
    }

    private static void appendMarkdownTable(StringBuilder out, List<List<String>> rows) {
        int cols = 0;
        for (List<String> r : rows) cols = Math.max(cols, r.size());
        if (cols == 0) return;
        for (int rIdx = 0; rIdx < rows.size(); rIdx++) {
            List<String> r = rows.get(rIdx);
            out.append('|');
            for (int c = 0; c < cols; c++) {
                String val = c < r.size() ? r.get(c) : "";
                out.append(' ').append(val).append(" |");
            }
            out.append('\n');
            if (rIdx == 0) {
                out.append('|');
                for (int c = 0; c < cols; c++) out.append(" --- |");
                out.append('\n');
            }
        }
    }

    private static String getAttrVal(XmlPullParser parser, String targetName) {
        int count = parser.getAttributeCount();
        for (int i = 0; i < count; i++) {
            if (targetName.equals(parser.getAttributeName(i))) {
                return parser.getAttributeValue(i);
            }
        }
        return null;
    }

    private static int parseHeadingLevel(String styleVal) {
        if (styleVal == null) return 0;
        String lower = styleVal.trim().toLowerCase(Locale.US);
        if ("title".equals(lower)) return 1;
        if ("subtitle".equals(lower)) return 2;
        Matcher m = Pattern.compile("^(?:heading|标题)\\s*([1-6])$").matcher(lower);
        if (m.find()) {
            try { return Integer.parseInt(m.group(1)); } catch (NumberFormatException ignored) {}
        }
        if (lower.matches("^[1-6]$")) {
            return Integer.parseInt(lower);
        }
        return 0;
    }

    private static String decodeHtmlEntities(String s) {
        return s.replace("&nbsp;", " ")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&apos;", "'")
            .replace("&amp;", "&");
    }

    private static String normalizeBlankLines(String s) {
        return s.replace("\r\n", "\n")
            .replace('\r', '\n')
            .replaceAll("\n{3,}", "\n\n")
            .trim();
    }

    private static byte[] readAllBytes(File f, int maxBytes) throws Exception {
        try (FileInputStream fis = new FileInputStream(f); ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int total = 0;
            int n;
            while ((n = fis.read(buf)) != -1) {
                total += n;
                if (total > maxBytes) throw new IllegalStateException("文件过大");
                bos.write(buf, 0, n);
            }
            return bos.toByteArray();
        }
    }
}
