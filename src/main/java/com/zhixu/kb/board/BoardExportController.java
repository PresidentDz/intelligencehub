package com.zhixu.kb.board;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.page.PagePermissionService;
import com.zhixu.kb.space.SpaceAccess.Role;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import javax.imageio.ImageIO;
import java.awt.BasicStroke;
import java.awt.Color;
import java.awt.Font;
import java.awt.FontMetrics;
import java.awt.Graphics2D;
import java.awt.GraphicsEnvironment;
import java.awt.RenderingHints;
import java.awt.Shape;
import java.awt.geom.Ellipse2D;
import java.awt.geom.Line2D;
import java.awt.geom.Path2D;
import java.awt.geom.Rectangle2D;
import java.awt.geom.RoundRectangle2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * The PNG of a board for the page export (PRD §6.6, EXT-1).
 *
 * <p>A page export is built from the stored HTML, which only has a board placeholder. The
 * client asks here for the drawing of that board and puts it in place of the placeholder. An
 * empty board answers 404: the client shows 「［画板］」 and the rest of the export goes on.
 * Export permission comes from the page's export setting; the board must belong to the route's
 * page.
 */
@RestController
@RequestMapping("/api")
public class BoardExportController {
    /** The longest side of the drawing: a very large board is scaled down, not refused. */
    private static final int MAX_SIDE = 4096;
    private static final int PAD = 24;
    /** The group frame, the same as `GROUP_FRAME` of the canvas (boardModel.ts). */
    private static final Color GROUP_FILL = new Color(51, 112, 255, 20);
    private static final Color GROUP_STROKE = new Color(0x5B8DEF);
    /**
     * The section visual constants (PRD board-section-and-exit-view §5.1, F-15). They mirror
     * `web/src/board/boardSection.ts` one for one, so the front-end PNG/PDF and this export draw
     * the same frame; a unit check compares the two sets of constants.
     */
    static final int SECTION_CORNER_RADIUS = 4;
    static final int SECTION_BORDER_WIDTH = 1;
    static final int SECTION_CAPSULE_HEIGHT = 24;
    static final int SECTION_CAPSULE_FONT_SIZE = 12;
    static final int SECTION_CAPSULE_PADDING_X = 8;
    static final int SECTION_CAPSULE_RADIUS = 4;
    static final int SECTION_CAPSULE_GAP = 4;
    static final int SECTION_CAPSULE_MAX_WIDTH = 320;
    static final String SECTION_DEFAULT_FILL = "#f3f5fc";
    static final String SECTION_DEFAULT_ACCENT = "#3370ff";
    static final String SECTION_NO_FILL_BORDER = "#8f959e";
    static final String SECTION_NO_FILL_CAPSULE = "#646a73";
    /** The eight fill / accent pairs of PRD §5.1, in panel order. */
    static final String[][] SECTION_COLORS = {
            {"#ffffff", "#8f959e"},
            {"#f5f6f7", "#8f959e"},
            {"#f5f1fd", "#7b61ff"},
            {"#f3f5fc", "#3370ff"},
            {"#f1f9f2", "#2ea121"},
            {"#fffcf2", "#de7802"},
            {"#fff6ee", "#f54a00"},
            {"#fff3f0", "#f54a45"},
    };
    private static final int SECTION_CAPSULE_MIN_WIDTH = 24;
    private static final int SECTION_DASH = 4;
    private static final int SECTION_DASH_GAP = 3;
    /**
     * The canvas stack (boardModel.ts BOARD_FONT_FAMILY) is a CSS fallback list, which AWT
     * cannot express: the browser draws Latin with the system UI font (SF on macOS) and CJK
     * with PingFang SC. Arial is the closest Latin match for that stack and Java falls back to
     * the installed CJK font for CJK glyphs (D-E5-2). AWT's fallback CJK glyphs ignore
     * `Font.ITALIC` for Arial (D-V7-1), so italic text is drawn with the upright face and a
     * synthetic oblique shear (`drawTextLine`); PingFang SC stays in the list as a fallback
     * for machines without Arial.
     */
    private static final String TEXT_FONT = pickTextFont();
    /** Chrome's synthetic oblique for an italic `BOARD_FONT_FAMILY` stack (measured 0.25). */
    private static final double SYNTHETIC_ITALIC_SHEAR = 0.25;

    private static String pickTextFont() {
        String[] preferred = {"Arial", "Helvetica Neue", "PingFang SC", "Hiragino Sans GB",
                "Noto Sans CJK SC", "Microsoft YaHei", "WenQuanYi Micro Hei", "Heiti SC"};
        try {
            Set<String> names = new HashSet<>(Arrays.asList(
                    GraphicsEnvironment.getLocalGraphicsEnvironment().getAvailableFontFamilyNames()));
            for (String family : preferred) {
                if (names.contains(family)) return family;
            }
        } catch (Throwable ignored) {
            // Headless or restricted environments fall back to the logical family.
        }
        return Font.SANS_SERIF;
    }

    private final BoardService boards;
    private final PagePermissionService permissions;

    public BoardExportController(BoardService boards, PagePermissionService permissions) {
        this.boards = boards;
        this.permissions = permissions;
    }

    @GetMapping("/pages/{pageId}/boards/{boardId}/export.png")
    ResponseEntity<byte[]> png(@PathVariable int pageId, @PathVariable int boardId, User user) throws IOException {
        permissions.requireExport(pageId, user);
        BoardService.BoardRef ref = boards.require(boardId, user, Role.reader);
        if (ref.pageId() != pageId) throw ApiException.notFound("画板不存在");
        List<Map<String, Object>> nodes = boards.nodes(boardId);
        byte[] png = render(nodes);
        if (png == null) throw ApiException.notFound("画板还是空的");
        permissions.recordBoardExport(pageId, boardId, user);
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, "private, max-age=60")
                .contentType(MediaType.IMAGE_PNG)
                .body(png);
    }

    /** Draws every object on a white canvas; null when there is nothing to draw. */
    static byte[] render(List<Map<String, Object>> nodes) throws IOException {
        Map<Integer, Map<String, Object>> byId = new LinkedHashMap<>();
        double minX = Double.MAX_VALUE, minY = Double.MAX_VALUE;
        double maxX = -Double.MAX_VALUE, maxY = -Double.MAX_VALUE;
        List<Map<String, Object>> visible = new ArrayList<>();
        List<Map<String, Object>> groups = new ArrayList<>();
        for (Map<String, Object> node : nodes) {
            byId.put((int) num(node.get("id")), node);
            if ("group".equals(node.get("type"))) {
                groups.add(node);
                continue;
            }
            visible.add(node);
        }
        for (Map<String, Object> node : visible) {
            double[] bounds = nodeVisualBounds(node, byId);
            minX = Math.min(minX, bounds[0]);
            minY = Math.min(minY, bounds[1]);
            maxX = Math.max(maxX, bounds[2]);
            maxY = Math.max(maxY, bounds[3]);
        }
        if (visible.isEmpty() || (!(maxX > minX) && !(maxY > minY))) return null;
        double scale = Math.min(2.0, Math.min((double) MAX_SIDE / Math.max(1, maxX - minX + 2 * PAD),
                (double) MAX_SIDE / Math.max(1, maxY - minY + 2 * PAD)));
        int width = (int) Math.ceil((maxX - minX + 2 * PAD) * scale);
        int height = (int) Math.ceil((maxY - minY + 2 * PAD) * scale);
        BufferedImage image = new BufferedImage(Math.max(1, width), Math.max(1, height), BufferedImage.TYPE_INT_RGB);
        Graphics2D g = image.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
            g.setColor(Color.WHITE);
            g.fillRect(0, 0, image.getWidth(), image.getHeight());
            g.scale(scale, scale);
            g.translate(PAD - minX, PAD - minY);
            if (visible.stream().anyMatch(node -> "section".equals(node.get("type")))) {
                // With sections the order follows the canvas (F-4/F-13/F-15): a section frame is
                // drawn among the top-level objects and its descendants right after it, so a
                // child is always above its section background while a higher top-level object
                // can still sit above the section.
                for (Map<String, Object> node : exportOrder(nodes)) {
                    String type = String.valueOf(node.get("type"));
                    if ("group".equals(type)) drawGroupFrame(g, node, byId);
                    else if ("section".equals(type)) drawSection(g, node);
                    else draw(g, node, byId);
                }
            } else {
                // A group's frame is its bottom, under every object (PRD F-10).
                for (Map<String, Object> group : groups) drawGroupFrame(g, group, byId);
                for (Map<String, Object> node : visible) draw(g, node, byId);
            }
            // The dots on connector ends without a cap sit in the top layer, like the canvas.
            for (Map<String, Object> node : visible) {
                if ("connector".equals(node.get("type"))) drawConnectorEndDots(g, node, byId);
            }
        } finally {
            g.dispose();
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(image, "png", out);
        return out.toByteArray();
    }

    /**
     * The draw order with sections, mirroring `BoardStage` / `exportDrawOrder` of BoardExport.ts:
     * objects by zIndex (ties by row id), then each container's children right after it.
     */
    private static List<Map<String, Object>> exportOrder(List<Map<String, Object>> nodes) {
        List<Map<String, Object>> ordered = new ArrayList<>(nodes);
        ordered.sort(Comparator
                .comparingDouble((Map<String, Object> node) -> num(node.get("zIndex")))
                .thenComparingInt(node -> (int) num(node.get("id"))));
        Set<Integer> used = new HashSet<>();
        List<Map<String, Object>> out = new ArrayList<>(ordered.size());
        for (Map<String, Object> node : ordered) {
            if (node.get("parentId") == null) visitOrder(node, ordered, used, out);
        }
        for (Map<String, Object> node : ordered) {
            if (!used.contains((int) num(node.get("id")))) visitOrder(node, ordered, used, out);
        }
        return out;
    }

    private static void visitOrder(Map<String, Object> node, List<Map<String, Object>> ordered,
                                   Set<Integer> used, List<Map<String, Object>> out) {
        int id = (int) num(node.get("id"));
        if (!used.add(id)) return;
        out.add(node);
        String type = String.valueOf(node.get("type"));
        if (!"section".equals(type) && !"group".equals(type)) return;
        for (Map<String, Object> child : ordered) {
            if (child == node || !(child.get("parentId") instanceof Number link)) continue;
            int parentId = link.intValue();
            if (parentId == id || parentId == -id) visitOrder(child, ordered, used, out);
        }
    }

    // -----------------------------------------------------------------------------------
    // Sections (PRD board-section-and-exit-view F-4/F-15, §5.1): the same frame as the canvas
    // and `BoardExport.ts`
    // -----------------------------------------------------------------------------------

    /** Draws a section frame: background + border (with the fill opacity), then the opaque capsule. */
    private static void drawSection(Graphics2D g, Map<String, Object> node) {
        Map<?, ?> data = node.get("data") instanceof Map<?, ?> dm ? dm : Map.of();
        double x = num(node.get("x")), y = num(node.get("y"));
        double w = Math.max(1, num(node.get("width"))), h = Math.max(1, num(node.get("height")));
        String title = sectionTitle(data);
        String fill = sectionFillColor(data);
        double opacity = sectionFillOpacity(data);
        boolean noFill = fill == null;
        String accent = noFill ? SECTION_NO_FILL_CAPSULE : sectionAccent(fill);
        String borderColor = noFill ? SECTION_NO_FILL_BORDER : accent;
        String capsuleBg = noFill ? SECTION_NO_FILL_CAPSULE : accent;
        Shape rect = new RoundRectangle2D.Double(x, y, w, h,
                2 * SECTION_CORNER_RADIUS, 2 * SECTION_CORNER_RADIUS);
        if (!noFill) {
            Color fillColor = color(fill, null);
            if (fillColor != null) {
                g.setColor(alpha(fillColor, opacity));
                g.fill(rect);
            }
        }
        Color border = color(borderColor, null);
        if (border != null) {
            g.setColor(alpha(border, opacity));
            if (noFill) {
                g.setStroke(new BasicStroke(SECTION_BORDER_WIDTH, BasicStroke.CAP_BUTT,
                        BasicStroke.JOIN_MITER, 10f, new float[]{SECTION_DASH, SECTION_DASH_GAP}, 0f));
            } else {
                g.setStroke(new BasicStroke(SECTION_BORDER_WIDTH, BasicStroke.CAP_BUTT,
                        BasicStroke.JOIN_MITER));
            }
            g.draw(rect);
        }
        if (title.isEmpty()) return;
        double capsuleWidth = sectionCapsuleWidth(title);
        double capsuleX = x;
        double capsuleY = y - SECTION_CAPSULE_GAP - SECTION_CAPSULE_HEIGHT;
        Shape capsule = new RoundRectangle2D.Double(capsuleX, capsuleY, capsuleWidth,
                SECTION_CAPSULE_HEIGHT, 2 * SECTION_CAPSULE_RADIUS, 2 * SECTION_CAPSULE_RADIUS);
        g.setColor(color(capsuleBg, new Color(0x646A73)));
        g.fill(capsule);
        Font font = new Font(TEXT_FONT, Font.PLAIN, SECTION_CAPSULE_FONT_SIZE);
        g.setFont(font);
        FontMetrics metrics = g.getFontMetrics();
        double maxTextWidth = Math.max(1, capsuleWidth - SECTION_CAPSULE_PADDING_X * 2);
        String shown = ellipsizeText(title, metrics, maxTextWidth);
        if (shown.isEmpty()) return;
        g.setColor(Color.WHITE);
        // Vertically centred in the 24px capsule, like Konva's verticalAlign: 'middle'.
        double baseline = capsuleY + (SECTION_CAPSULE_HEIGHT - metrics.getAscent() - metrics.getDescent()) / 2.0
                + metrics.getAscent();
        g.drawString(shown, (float) (capsuleX + SECTION_CAPSULE_PADDING_X), (float) baseline);
    }

    private static String sectionTitle(Map<?, ?> data) {
        Object raw = data.get("title");
        return raw instanceof String text ? text : "";
    }

    /** The fill colour of a section; `null` means 无填充 (same rules as `sectionFillColor`). */
    private static String sectionFillColor(Map<?, ?> data) {
        if (!data.containsKey("fillColor")) return SECTION_DEFAULT_FILL;
        Object raw = data.get("fillColor");
        if (raw == null) return null;
        if (raw instanceof String text) return text.isBlank() ? null : text;
        return SECTION_DEFAULT_FILL;
    }

    /** The opacity (0..1) of the background and border; the capsule stays opaque. */
    private static double sectionFillOpacity(Map<?, ?> data) {
        if (!data.containsKey("fillOpacity")) return 1;
        Object raw = data.get("fillOpacity");
        if (raw == null) return 1;
        double value;
        if (raw instanceof Number n) value = n.doubleValue();
        else if (raw instanceof Boolean b) value = b ? 1 : 0;
        else if (raw instanceof String text) {
            try {
                value = Double.parseDouble(text.trim());
            } catch (NumberFormatException e) {
                return 1;
            }
        } else {
            value = 1;
        }
        if (!Double.isFinite(value)) return 1;
        return Math.max(0, Math.min(1, value));
    }

    private static String sectionAccent(String fill) {
        if (fill == null) return SECTION_DEFAULT_ACCENT;
        String lower = fill.toLowerCase(Locale.ROOT);
        for (String[] pair : SECTION_COLORS) {
            if (pair[0].equals(lower)) return pair[1];
        }
        return SECTION_DEFAULT_ACCENT;
    }

    /** The rough single-line width of a section title (12 px), mirroring `estimateSectionTitleWidth`. */
    private static double estimateSectionTitleWidth(String title) {
        if (title == null || title.isEmpty()) return 0;
        double width = 0;
        for (int index = 0; index < title.length(); ) {
            int code = title.codePointAt(index);
            width += code > 0x2e80 ? SECTION_CAPSULE_FONT_SIZE : SECTION_CAPSULE_FONT_SIZE * 0.56;
            index += Character.charCount(code);
        }
        return Math.ceil(width);
    }

    private static double sectionCapsuleWidth(String title) {
        double textWidth = Math.min(SECTION_CAPSULE_MAX_WIDTH - SECTION_CAPSULE_PADDING_X * 2,
                Math.max(0, estimateSectionTitleWidth(title)));
        boolean visible = title != null && !title.isEmpty();
        return Math.min(SECTION_CAPSULE_MAX_WIDTH,
                Math.max(SECTION_CAPSULE_PADDING_X * 2 + textWidth, visible ? SECTION_CAPSULE_MIN_WIDTH : 0));
    }

    /** Cuts a title to the capsule width and ends it with "…", like Konva's `ellipsis: true`. */
    private static String ellipsizeText(String text, FontMetrics metrics, double maxWidth) {
        if (metrics.stringWidth(text) <= maxWidth) return text;
        String ellipsis = "…";
        double ellipsisWidth = metrics.stringWidth(ellipsis);
        if (ellipsisWidth > maxWidth) return "";
        StringBuilder out = new StringBuilder();
        double width = 0;
        for (int index = 0; index < text.length(); ) {
            int code = text.codePointAt(index);
            String glyph = new String(Character.toChars(code));
            double glyphWidth = metrics.stringWidth(glyph);
            if (width + glyphWidth + ellipsisWidth > maxWidth) break;
            out.append(glyph);
            width += glyphWidth;
            index += Character.charCount(code);
        }
        return out.append(ellipsis).toString();
    }

    /**
     * Draws one line of text; an italic line is sheared around its baseline so CJK fallback
     * glyphs (which AWT never slants for the Arial face) and Latin glyphs both lean like the
     * canvas (D-V7-1). The shear preserves the advance widths of the upright face, so the
     * Latin width parity of D-E5-2 is kept.
     */
    private static void drawTextLine(Graphics2D g, String line, double tx, double baseline, boolean italic) {
        if (!italic) {
            g.drawString(line, (float) tx, (float) baseline);
            return;
        }
        java.awt.geom.AffineTransform saved = g.getTransform();
        g.translate(tx, baseline);
        g.transform(new java.awt.geom.AffineTransform(1, 0, -SYNTHETIC_ITALIC_SHEAR, 1, 0, 0));
        g.drawString(line, 0f, 0f);
        g.setTransform(saved);
    }

    private static void draw(Graphics2D g, Map<String, Object> node, Map<Integer, Map<String, Object>> byId) {
        Map<?, ?> style = node.get("style") instanceof Map<?, ?> s ? s : Map.of();
        Map<?, ?> nodeData = node.get("data") instanceof Map<?, ?> dm ? dm : Map.of();
        double flipX = Math.signum(num(nodeData.get("scaleX")) == 0 ? 1 : num(nodeData.get("scaleX")));
        double flipY = Math.signum(num(nodeData.get("scaleY")) == 0 ? 1 : num(nodeData.get("scaleY")));
        double opacity = style.get("opacity") instanceof Number n ? Math.max(0, Math.min(1, n.doubleValue())) : 1;
        String nodeType = String.valueOf(node.get("type"));
        Object rawFill = style.get("fill");
        Color fill;
        if (rawFill instanceof String fillText && isNoColor(fillText)) {
            fill = null;
        } else if (rawFill == null && "table".equals(nodeType)) {
            fill = new Color(0xFFFFFF);
        } else {
            fill = color(rawFill, "shape".equals(nodeType) || "sticky".equals(nodeType)
                    ? ("sticky".equals(nodeType) ? new Color(0xFFF3BF) : new Color(0xFFFFFF)) : null);
        }
        String borderStyle = borderStyleOf(style);
        Color stroke = "none".equals(borderStyle) ? null : color(style.get("stroke"), null);
        Color fillColor = fill == null ? null : alpha(fill, opacity);
        Color strokeColor = stroke == null ? null : alpha(stroke, opacity);
        double strokeWidth = style.get("strokeWidth") instanceof Number n ? n.doubleValue() : 2;
        double x = num(node.get("x")), y = num(node.get("y"));
        double w = num(node.get("width")), h = num(node.get("height"));
        String type = String.valueOf(node.get("type"));
        String subtype = String.valueOf(node.get("subtype"));
        if ("connector".equals(type)) {
            drawConnector(g, node, byId, stroke == null ? Color.GRAY : stroke);
            return;
        }
        if ("line".equals(subtype)) {
            // A drawn line is drawn between the two ends it stores: the same ends the canvas
            // draws it from, so the export looks like the board.
            double[][] ends = lineEnds(node, x, y, w, h);
            // The frame of a line turns around its centre, like every other object.
            double rotation = num(node.get("rotation"));
            double cx = x + w / 2;
            double cy = y + h / 2;
            if (flipX < 0 || flipY < 0) {
                for (double[] end : ends) {
                    if (flipX < 0) end[0] = 2 * cx - end[0];
                    if (flipY < 0) end[1] = 2 * cy - end[1];
                }
            }
            if (rotation != 0) {
                double rad = Math.toRadians(rotation);
                for (double[] end : ends) {
                    double dx = end[0] - cx;
                    double dy = end[1] - cy;
                    end[0] = cx + dx * Math.cos(rad) - dy * Math.sin(rad);
                    end[1] = cy + dx * Math.sin(rad) + dy * Math.cos(rad);
                }
            }
            if (strokeColor != null) {
                g.setColor(strokeColor);
                g.setStroke(borderStroke(strokeWidth, borderStyle));
                g.draw(new Line2D.Double(ends[0][0], ends[0][1], ends[1][0], ends[1][1]));
            }
            return;
        }
        double rotation = num(node.get("rotation"));
        java.awt.geom.AffineTransform saved = null;
        if (rotation != 0 || flipX < 0 || flipY < 0) {
            saved = g.getTransform();
            double cx = x + w / 2;
            double cy = y + h / 2;
            g.translate(cx, cy);
            if (rotation != 0) g.rotate(Math.toRadians(rotation));
            if (flipX < 0 || flipY < 0) g.scale(flipX < 0 ? -1 : 1, flipY < 0 ? -1 : 1);
            g.translate(-cx, -cy);
        }
        if ("freehand".equals(subtype)) {
            drawFreehand(g, style, nodeData, x, y);
            if (saved != null) g.setTransform(saved);
            return;
        }
        if ("table".equals(type)) {
            drawTable(g, style, nodeData, opacity, fillColor, x, y, w, h);
            if (saved != null) g.setTransform(saved);
            return;
        }
        List<Path2D.Double> details = new ArrayList<>();
        // The note shadow (the same rgba(31,35,41,0.16), offsetY 2 as the canvas and the
        // front-end export): drawn under the note box, slightly offset downwards.
        if ("sticky".equals(type)) {
            int alpha = (int) Math.round(255 * 0.16 * opacity);
            if (alpha > 0) {
                g.setColor(new Color(31, 35, 41, alpha));
                g.fill(new RoundRectangle2D.Double(x, y + 2, w, h, 6, 6));
            }
        }
        java.awt.Shape shape = shapeFor(subtype, type, x, y, w, h, details);
        if (fillColor != null) {
            g.setColor(fillColor);
            g.fill(shape);
        }
        if (strokeColor != null) {
            g.setColor(strokeColor);
            g.setStroke(borderStroke(strokeWidth, borderStyle));
            g.draw(shape);
            for (Path2D.Double detail : details) g.draw(detail);
        }
        String text = node.get("text") == null ? "" : String.valueOf(node.get("text"));
        if (!text.isBlank()) {
            boolean inBox = "shape".equals(type) || "sticky".equals(type);
            double size;
            if (style.get("fontSize") instanceof Number n && n.doubleValue() > 0) size = n.doubleValue();
            else if ("sticky".equals(type)) size = stickyAutoFontSize(w, h);
            else size = 14;
            boolean bold = Boolean.TRUE.equals(style.get("bold"));
            boolean italic = Boolean.TRUE.equals(style.get("italic"));
            boolean underline = Boolean.TRUE.equals(style.get("underline"));
            boolean strike = Boolean.TRUE.equals(style.get("strikethrough")) || Boolean.TRUE.equals(style.get("strike"));
            double textColorOpacity = style.get("textColorOpacity") instanceof Number n && n.doubleValue() > 0
                    ? Math.max(0, Math.min(1, n.doubleValue())) : 1;
            Color textColor = alpha(color(style.get("color"), "text".equals(type) ? Color.BLACK : new Color(0x333333)),
                    opacity * textColorOpacity);
            double pad = "shape".equals(type) ? ("line".equals(subtype) ? 0 : 10) : ("sticky".equals(type) ? 10 : 0);
            Object rawBackground = style.get("textBackground");
            if (!isNoColor(rawBackground)) {
                Color background = color(rawBackground, null);
                if (background != null) {
                    g.setColor(alpha(background, opacity));
                    if (inBox) {
                        g.fill(new RoundRectangle2D.Double(x + pad, y + pad, Math.max(1, w - pad * 2),
                                Math.max(1, h - pad * 2), 4, 4));
                    } else {
                        g.fill(new RoundRectangle2D.Double(x, y, Math.max(1, w), Math.max(1, h), 4, 4));
                    }
                }
            }
            g.setColor(textColor);
            // Italic is a synthetic oblique shear around the baseline (D-V7-1): Arial's CJK
            // fallback glyphs ignore Font.ITALIC in AWT.
            int fontStyle = bold ? Font.BOLD : Font.PLAIN;
            Font font = new Font(TEXT_FONT, fontStyle, Math.max(1, (int) Math.round(size)));
            g.setFont(font);
            FontMetrics m = g.getFontMetrics();
            double maxWidth = Math.max(10, w - pad * 2);
            List<String> lines = wrapText(text, m, maxWidth);
            double lineHeight = size * 1.5;
            double total = lineHeight * lines.size();
            // Only shapes centre their text vertically; notes start at the top padding, like
            // the canvas (BoardStage textConfig, D-V7-2).
            double top = "shape".equals(type) ? y + pad + Math.max(0, (h - pad * 2 - total) / 2) : y + pad;
            String align = style.get("textAlign") instanceof String a
                    && ("left".equals(a) || "right".equals(a) || "center".equals(a)) ? a : "center";
            for (int index = 0; index < lines.size(); index++) {
                String line = lines.get(index);
                double width = m.stringWidth(line);
                double tx = "left".equals(align) ? x + pad
                        : "right".equals(align) ? x + w - pad - width
                        : x + (w - width) / 2;
                double baseline = top + index * lineHeight + (lineHeight - m.getHeight()) / 2 + m.getAscent();
                drawTextLine(g, line, tx, baseline, italic);
                if (underline || strike) {
                    // Same offsets/thickness as Konva's canvas text decoration (fontSize/4, fontSize/15).
                    double thick = Math.max(1, size / 15);
                    double offset = Math.round(size / 4);
                    g.setColor(textColor);
                    if (underline) g.fill(new Rectangle2D.Double(tx, baseline + offset - thick / 2, width, thick));
                    if (strike) g.fill(new Rectangle2D.Double(tx, baseline - offset - thick / 2, width, thick));
                }
            }
        }
        if (saved != null) g.setTransform(saved);
    }

    // -----------------------------------------------------------------------------------
    // Freehand strokes (PRD F-59/F-65): the same points / width / opacity as boardBrush.ts
    // -----------------------------------------------------------------------------------

    /**
     * Draws a brush or highlighter stroke. The points are stored in the object's own frame
     * (offsets from x/y); the caller has already applied the rotation and flips around the
     * box centre, so the stroke is drawn at x + px, y + py with round caps and joins. A
     * highlighter is twice as wide and semi-transparent (0.35), so what lies below shows
     * through, exactly like the canvas and the front-end PNG.
     */
    private static void drawFreehand(Graphics2D g, Map<?, ?> style, Map<?, ?> data, double x, double y) {
        boolean highlighter = "highlighter".equals(data.get("mode"));
        double userWidth = style.get("strokeWidth") instanceof Number n && n.doubleValue() > 0
                ? Math.max(1, Math.min(16, n.doubleValue())) : 2;
        double visualWidth = highlighter ? userWidth * 2 : userWidth;
        double opacity = style.get("opacity") instanceof Number n
                ? Math.max(0, Math.min(1, n.doubleValue())) : (highlighter ? 0.35 : 1);
        Color base = color(style.get("stroke"), null);
        if (base == null) base = highlighter ? new Color(0xFFE928) : new Color(0xF54A45);
        Color paint = alpha(base, opacity);
        List<double[]> points = freehandPoints(data.get("points"));
        if (points.isEmpty()) return;
        g.setColor(paint);
        if (points.size() == 1) {
            double radius = Math.max(0.5, visualWidth / 2);
            double[] point = points.get(0);
            g.fill(new Ellipse2D.Double(x + point[0] - radius, y + point[1] - radius, radius * 2, radius * 2));
            return;
        }
        Path2D.Double path = new Path2D.Double();
        for (int index = 0; index < points.size(); index++) {
            double[] point = points.get(index);
            double px = x + point[0];
            double py = y + point[1];
            if (index == 0) path.moveTo(px, py); else path.lineTo(px, py);
        }
        g.setStroke(new BasicStroke((float) Math.max(1, visualWidth), BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
        g.draw(path);
    }

    /** The stored points as [x, y] pairs; tolerates both {x,y} objects and [x,y] arrays. */
    private static List<double[]> freehandPoints(Object raw) {
        List<double[]> points = new ArrayList<>();
        if (!(raw instanceof List<?> list)) return points;
        for (Object entry : list) {
            double px, py;
            if (entry instanceof Map<?, ?> map) {
                px = num(map.get("x"));
                py = num(map.get("y"));
            } else if (entry instanceof List<?> pair && pair.size() >= 2) {
                px = num(pair.get(0));
                py = num(pair.get(1));
            } else {
                continue;
            }
            if (Double.isFinite(px) && Double.isFinite(py)) points.add(new double[]{px, py});
        }
        return points;
    }

    // -----------------------------------------------------------------------------------
    // Tables (PRD F-52..F-57): the same grid / merge / fill / text rules as boardTable.ts
    // -----------------------------------------------------------------------------------

    private static final double TABLE_CELL_PADDING = 8;
    private static final double TABLE_LINE_HEIGHT = 1.5;
    private static final double TABLE_DEFAULT_FONT_SIZE = 14;
    private static final int TABLE_DEFAULT_COLOR = 0x1F2329;
    private static final int TABLE_DEFAULT_STROKE = 0xDEE0E3;

    private static void drawTable(Graphics2D g, Map<?, ?> style, Map<?, ?> data, double opacity,
                                  Color tableFill, double x, double y, double w, double h) {
        int cols = tableSide(data.get("cols"), 3);
        int rows = tableSide(data.get("rows"), 4);
        double[] colW = tableWeights(data.get("colWidths"), cols);
        double[] rowH = tableWeights(data.get("rowHeights"), rows);
        double[] edgeX = new double[cols + 1];
        double[] edgeY = new double[rows + 1];
        for (int c = 0; c < cols; c++) edgeX[c + 1] = edgeX[c] + w * colW[c];
        for (int r = 0; r < rows; r++) edgeY[r + 1] = edgeY[r] + h * rowH[r];
        edgeX[cols] = w;
        edgeY[rows] = h;
        double baseW = positive(data.get("baseWidth")) != null ? positive(data.get("baseWidth")) : w;
        double baseH = positive(data.get("baseHeight")) != null ? positive(data.get("baseHeight")) : h;
        double ratio = Math.min(w / (baseW > 0 ? baseW : w), h / (baseH > 0 ? baseH : h));
        double textScale = Double.isFinite(ratio) && ratio > 0 ? Math.max(0.1, Math.min(10, ratio)) : 1;

        // Merges (validated / clipped, no overlaps).
        List<int[]> merges = parseTableMerges(data.get("merges"), cols, rows);
        int[] owner = new int[cols * rows];
        Arrays.fill(owner, -1);
        for (int index = 0; index < merges.size(); index++) {
            int[] m = merges.get(index);
            for (int r = m[0]; r < m[0] + m[2]; r++) {
                for (int c = m[1]; c < m[1] + m[3]; c++) {
                    if (r >= 0 && r < rows && c >= 0 && c < cols) owner[r * cols + c] = index;
                }
            }
        }
        // Per-cell style overrides (legacy `fills` then `cellStyles`).
        Map<String, Map<String, Object>> overrides = new LinkedHashMap<>();
        collectTableStyles(data.get("fills"), overrides, true);
        collectTableStyles(data.get("cellStyles"), overrides, false);

        // 1. Whole-table background.
        if (tableFill != null) {
            g.setColor(tableFill);
            g.fill(new Rectangle2D.Double(x, y, w, h));
        }
        // 2. Cell fills and text backgrounds.
        for (int r = 0; r < rows; r++) {
            for (int c = 0; c < cols; c++) {
                int mergeIndex = owner[r * cols + c];
                if (mergeIndex >= 0) {
                    int[] m = merges.get(mergeIndex);
                    if (m[0] != r || m[1] != c) continue;
                }
                double bx1 = edgeX[c], bx2 = edgeX[c + 1], by1 = edgeY[r], by2 = edgeY[r + 1];
                if (mergeIndex >= 0) {
                    int[] m = merges.get(mergeIndex);
                    bx1 = edgeX[m[1]];
                    bx2 = edgeX[Math.min(cols, m[1] + m[3])];
                    by1 = edgeY[m[0]];
                    by2 = edgeY[Math.min(rows, m[0] + m[2])];
                }
                Map<String, Object> override = overrides.getOrDefault(r + ":" + c, Map.of());
                Object cellFill = resolveValue(override, style, "fill");
                if (cellFill != null && !isNoColor(cellFill)) {
                    Color cellColor = color(cellFill, null);
                    if (cellColor != null) {
                        g.setColor(alpha(cellColor, opacity));
                        g.fill(new Rectangle2D.Double(x + bx1, y + by1, Math.max(0, bx2 - bx1), Math.max(0, by2 - by1)));
                    }
                }
                Object background = resolveValue(override, style, "textBackground");
                if (!isNoColor(background)) {
                    Color bgColor = color(background, null);
                    if (bgColor != null) {
                        g.setColor(alpha(bgColor, opacity));
                        g.fill(new Rectangle2D.Double(x + bx1, y + by1, Math.max(0, bx2 - bx1), Math.max(0, by2 - by1)));
                    }
                }
            }
        }
        // 3. Grid lines (skipping edges inside a merged cell).
        boolean gridVisible = true;
        Color gridColor = new Color(TABLE_DEFAULT_STROKE);
        float gridWidth = 1f;
        String gridDash = "solid";
        Object rawStrokeStyle = style.get("strokeStyle");
        if ("none".equals(rawStrokeStyle)) {
            gridVisible = false;
        } else if (style.containsKey("stroke") && isNoColor(style.get("stroke"))) {
            gridVisible = false;
        } else {
            Color custom = color(style.get("stroke"), null);
            if (custom != null) gridColor = custom;
            Double width = positive(style.get("strokeWidth"));
            if (width != null) gridWidth = width.floatValue();
            if ("dashed".equals(rawStrokeStyle) || "dotted".equals(rawStrokeStyle)) gridDash = String.valueOf(rawStrokeStyle);
        }
        if (gridVisible) {
            g.setColor(alpha(gridColor, opacity));
            g.setStroke(tableStroke(gridWidth, gridDash));
            for (int r = 0; r <= rows; r++) {
                double gy = y + (r == 0 ? 0 : edgeY[r]);
                for (int c = 0; c < cols; c++) {
                    int above = r > 0 ? owner[(r - 1) * cols + c] : -1;
                    int below = r < rows ? owner[r * cols + c] : -1;
                    if (above >= 0 && above == below) continue;
                    g.draw(new Line2D.Double(x + edgeX[c], gy, x + edgeX[c + 1], gy));
                }
            }
            for (int c = 0; c <= cols; c++) {
                double gx = x + (c == 0 ? 0 : edgeX[c]);
                for (int r = 0; r < rows; r++) {
                    int left = c > 0 ? owner[r * cols + c - 1] : -1;
                    int right = c < cols ? owner[r * cols + c] : -1;
                    if (left >= 0 && left == right) continue;
                    g.draw(new Line2D.Double(gx, y + edgeY[r], gx, y + edgeY[r + 1]));
                }
            }
        }
        // 4. Cell text: wrapped, vertically centred, scaled with the table.
        for (int r = 0; r < rows; r++) {
            for (int c = 0; c < cols; c++) {
                int mergeIndex = owner[r * cols + c];
                if (mergeIndex >= 0) {
                    int[] m = merges.get(mergeIndex);
                    if (m[0] != r || m[1] != c) continue;
                }
                String text = tableCellText(data, r, c);
                if (text == null || text.isEmpty()) continue;
                double bx1 = edgeX[c], bx2 = edgeX[c + 1], by1 = edgeY[r], by2 = edgeY[r + 1];
                if (mergeIndex >= 0) {
                    int[] m = merges.get(mergeIndex);
                    bx1 = edgeX[m[1]];
                    bx2 = edgeX[Math.min(cols, m[1] + m[3])];
                    by1 = edgeY[m[0]];
                    by2 = edgeY[Math.min(rows, m[0] + m[2])];
                }
                Map<String, Object> override = overrides.getOrDefault(r + ":" + c, Map.of());
                Double sizeBase = positive(resolveValue(override, style, "fontSize"));
                double fontSize = (sizeBase != null ? sizeBase : TABLE_DEFAULT_FONT_SIZE) * textScale;
                boolean bold = truthy(resolveValue(override, style, "bold"));
                boolean italic = truthy(resolveValue(override, style, "italic"));
                boolean underline = truthy(resolveValue(override, style, "underline"));
                Object strikeRaw = override.containsKey("strikethrough") ? override.get("strikethrough") : style.get("strikethrough");
                boolean strike = truthy(strikeRaw) || truthy(resolveValue(override, style, "strike"));
                Double textOpacityBase = positive(resolveValue(override, style, "textColorOpacity"));
                double textOpacity = Math.max(0, Math.min(1, textOpacityBase != null ? textOpacityBase : 1));
                Color baseColor = color(resolveValue(override, style, "color"), new Color(TABLE_DEFAULT_COLOR));
                if (baseColor == null) baseColor = new Color(TABLE_DEFAULT_COLOR);
                String align = "left";
                Object alignRaw = resolveValue(override, style, "textAlign");
                if ("left".equals(alignRaw) || "center".equals(alignRaw) || "right".equals(alignRaw)) align = String.valueOf(alignRaw);
                double pad = TABLE_CELL_PADDING * textScale;
                // Same synthetic italic shear as the general text (D-V7-1).
                int fontStyle = bold ? Font.BOLD : Font.PLAIN;
                Font font = new Font(TEXT_FONT, fontStyle, Math.max(1, (int) Math.round(fontSize)));
                g.setFont(font);
                FontMetrics m = g.getFontMetrics();
                double maxWidth = Math.max(10, (bx2 - bx1) - pad * 2);
                List<String> lines = wrapText(text, m, maxWidth);
                double lineHeight = fontSize * TABLE_LINE_HEIGHT;
                double total = lineHeight * lines.size();
                double top = y + by1 + pad + Math.max(0, ((by2 - by1) - pad * 2 - total) / 2);
                Color textColor = alpha(baseColor, opacity * textOpacity);
                g.setColor(textColor);
                for (int index = 0; index < lines.size(); index++) {
                    String line = lines.get(index);
                    double width = m.stringWidth(line);
                    double tx = "left".equals(align) ? x + bx1 + pad
                            : "right".equals(align) ? x + bx2 - pad - width
                            : x + bx1 + ((bx2 - bx1) - width) / 2;
                    double baseline = top + index * lineHeight + (lineHeight - m.getHeight()) / 2 + m.getAscent();
                    drawTextLine(g, line, tx, baseline, italic);
                    if (underline || strike) {
                        // Same offsets/thickness as Konva's canvas text decoration.
                        double thick = Math.max(1, fontSize / 15);
                        double offset = Math.round(fontSize / 4);
                        g.setColor(textColor);
                        if (underline) g.fill(new Rectangle2D.Double(tx, baseline + offset - thick / 2, width, thick));
                        if (strike) g.fill(new Rectangle2D.Double(tx, baseline - offset - thick / 2, width, thick));
                    }
                }
            }
        }
    }

    private static int tableSide(Object raw, int fallback) {
        int value = fallback;
        if (raw instanceof Number n) value = (int) Math.round(n.doubleValue());
        else if (raw != null) {
            try {
                value = (int) Math.round(Double.parseDouble(String.valueOf(raw).trim()));
            } catch (NumberFormatException ignored) {
                // keep the fallback
            }
        }
        return Math.max(1, Math.min(100, value));
    }

    private static double[] tableWeights(Object raw, int count) {
        double[] values = new double[count];
        List<?> list = raw instanceof List<?> l ? l : List.of();
        for (int index = 0; index < count; index++) {
            Object value = index < list.size() ? list.get(index) : null;
            Double positive = positive(value);
            values[index] = positive != null ? positive : 1;
        }
        double sum = 0;
        for (double value : values) sum += value;
        if (!(sum > 0)) return values;
        double[] result = new double[count];
        for (int index = 0; index < count; index++) result[index] = values[index] / sum;
        return result;
    }

    private static Double positive(Object raw) {
        if (raw instanceof Number n) return n.doubleValue() > 0 && Double.isFinite(n.doubleValue()) ? n.doubleValue() : null;
        if (raw instanceof String s) {
            try {
                double value = Double.parseDouble(s.trim());
                return value > 0 && Double.isFinite(value) ? value : null;
            } catch (NumberFormatException e) {
                return null;
            }
        }
        return null;
    }

    private static boolean truthy(Object raw) {
        return Boolean.TRUE.equals(raw) || "true".equals(raw);
    }

    private static Object resolveValue(Map<String, Object> override, Map<?, ?> base, String key) {
        if (override.containsKey(key)) return override.get(key);
        return base.get(key);
    }

    private static String tableCellText(Map<?, ?> data, int r, int c) {
        Object cells = data.get("cells");
        if (cells instanceof Map<?, ?> map) {
            Object value = map.get(r + ":" + c);
            if (value == null) value = map.get(r + "," + c);
            return value == null ? null : String.valueOf(value);
        }
        if (cells instanceof List<?> rows) {
            if (r >= rows.size()) return null;
            Object row = rows.get(r);
            if (!(row instanceof List<?> list) || c >= list.size()) return null;
            Object value = list.get(c);
            return value == null ? null : String.valueOf(value);
        }
        return null;
    }

    private static List<int[]> parseTableMerges(Object raw, int cols, int rows) {
        List<int[]> merges = new ArrayList<>();
        if (!(raw instanceof List<?> list)) return merges;
        Set<Integer> covered = new HashSet<>();
        for (Object entry : list) {
            int r = -1, c = -1, rowSpan = 1, colSpan = 1;
            if (entry instanceof List<?> values && values.size() >= 4) {
                r = (int) Math.floor(num(values.get(0)));
                c = (int) Math.floor(num(values.get(1)));
                rowSpan = (int) Math.floor(num(values.get(2)));
                colSpan = (int) Math.floor(num(values.get(3)));
            } else if (entry instanceof Map<?, ?> values) {
                r = (int) Math.floor(num(values.get("r")));
                c = (int) Math.floor(num(values.get("c")));
                rowSpan = (int) Math.floor(num(values.get("rowSpan")));
                colSpan = (int) Math.floor(num(values.get("colSpan")));
            } else continue;
            if (r < 0 || c < 0 || r >= rows || c >= cols || rowSpan < 1 || colSpan < 1) continue;
            rowSpan = Math.min(rowSpan, rows - r);
            colSpan = Math.min(colSpan, cols - c);
            if (rowSpan * colSpan <= 1) continue;
            boolean overlaps = false;
            for (int rr = r; rr < r + rowSpan && !overlaps; rr++) {
                for (int cc = c; cc < c + colSpan; cc++) {
                    if (covered.contains(rr * cols + cc)) { overlaps = true; break; }
                }
            }
            if (overlaps) continue;
            for (int rr = r; rr < r + rowSpan; rr++) {
                for (int cc = c; cc < c + colSpan; cc++) covered.add(rr * cols + cc);
            }
            merges.add(new int[]{r, c, rowSpan, colSpan});
        }
        return merges;
    }

    private static void collectTableStyles(Object raw, Map<String, Map<String, Object>> overrides, boolean fills) {
        if (!(raw instanceof Map<?, ?> map)) return;
        for (Map.Entry<?, ?> entry : map.entrySet()) {
            int[] key = parseTableCellKey(String.valueOf(entry.getKey()));
            if (key == null) continue;
            String canonical = key[0] + ":" + key[1];
            Map<String, Object> target = overrides.computeIfAbsent(canonical, k -> new LinkedHashMap<>());
            if (fills) {
                if (entry.getValue() instanceof String text && !text.isEmpty()) target.put("fill", text);
            } else if (entry.getValue() instanceof Map<?, ?> value) {
                for (Map.Entry<?, ?> item : value.entrySet()) target.put(String.valueOf(item.getKey()), item.getValue());
            }
        }
    }

    private static int[] parseTableCellKey(String raw) {
        String clean = raw == null ? "" : raw.trim();
        String[] parts = clean.split("[:,]");
        if (parts.length != 2) return null;
        try {
            return new int[]{Integer.parseInt(parts[0].trim()), Integer.parseInt(parts[1].trim())};
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static java.awt.Stroke tableStroke(float width, String style) {
        float lineWidth = Math.max(1f, width);
        if ("dashed".equals(style)) {
            return new BasicStroke(lineWidth, BasicStroke.CAP_BUTT, BasicStroke.JOIN_ROUND, 10f, new float[]{8f, 6f}, 0f);
        }
        if ("dotted".equals(style)) {
            return new BasicStroke(lineWidth, BasicStroke.CAP_BUTT, BasicStroke.JOIN_ROUND, 10f, new float[]{2f, 4f}, 0f);
        }
        return new BasicStroke(lineWidth, BasicStroke.CAP_BUTT, BasicStroke.JOIN_ROUND);
    }

    /** The outline of a non-line shape; style-fill/stroke is drawn by `draw`. */
    private static java.awt.Shape shapeFor(String subtype, String type, double x, double y, double w, double h,
                                           List<Path2D.Double> details) {
        switch (subtype) {
            case "ellipse", "circle":
                return new Ellipse2D.Double(x, y, w, h);
            case "roundRect": {
                double r = Math.min(12, Math.min(w, h) / 2);
                return new RoundRectangle2D.Double(x, y, w, h, 2 * r, 2 * r);
            }
            case "roundRectFull": {
                double r = Math.min(w, h) / 2;
                return new RoundRectangle2D.Double(x, y, w, h, 2 * r, 2 * r);
            }
            case "rect":
                return new Rectangle2D.Double(x, y, w, h);
            case "cylinder": {
                double rx = w / 2, cx = w / 2;
                double ry = Math.max(1, Math.min(h / 2, h * 0.16));
                double topY = Math.min(ry, h / 2);
                double bottomY = Math.max(h - ry, h / 2);
                int segments = 20;
                Path2D.Double outline = new Path2D.Double();
                for (int i = 0; i <= segments; i++) {
                    double angle = Math.PI + (i / (double) segments) * Math.PI;
                    double px = x + cx + rx * Math.cos(angle), py = y + topY + ry * Math.sin(angle);
                    if (i == 0) outline.moveTo(px, py); else outline.lineTo(px, py);
                }
                for (int i = 0; i <= segments; i++) {
                    double angle = (i / (double) segments) * Math.PI;
                    outline.lineTo(x + cx + rx * Math.cos(angle), y + bottomY + ry * Math.sin(angle));
                }
                outline.closePath();
                Path2D.Double detail = new Path2D.Double();
                for (int i = 0; i <= segments; i++) {
                    double angle = Math.PI - (i / (double) segments) * Math.PI;
                    double px = x + cx + rx * Math.cos(angle), py = y + topY + ry * Math.sin(angle);
                    if (i == 0) detail.moveTo(px, py); else detail.lineTo(px, py);
                }
                details.add(detail);
                return outline;
            }
            default: {
                if ("sticky".equals(type) || "note".equals(subtype)) {
                    return new RoundRectangle2D.Double(x, y, w, h, 6, 6);
                }
                double[][] normalized = normalizedOutline(subtype);
                if (normalized == null) return new Rectangle2D.Double(x, y, w, h);
                Path2D.Double path = new Path2D.Double();
                for (int i = 0; i < normalized.length; i++) {
                    double px = x + normalized[i][0] * w, py = y + normalized[i][1] * h;
                    if (i == 0) path.moveTo(px, py); else path.lineTo(px, py);
                }
                path.closePath();
                return path;
            }
        }
    }

    /** The smooth, normalized outline of a shape (the same control points as `shapes.ts`). */
    private static double[][] normalizedOutline(String subtype) {
        switch (subtype) {
            case "diamond":
                return new double[][]{{0.5, 0}, {1, 0.5}, {0.5, 1}, {0, 0.5}};
            case "parallelogram":
                return new double[][]{{0.2, 0}, {1, 0}, {0.8, 1}, {0, 1}};
            case "trapezoid":
                return new double[][]{{0.2, 0}, {0.8, 0}, {1, 1}, {0, 1}};
            case "step":
                return new double[][]{{0.16, 0}, {0.75, 0}, {1, 0.5}, {0.75, 1}, {0.16, 1}, {0.30, 0.5}};
            case "predefinedProcess":
                return new double[][]{{0, 0}, {0.75, 0}, {1, 0.5}, {0.75, 1}, {0, 1}};
            case "rightTriangle":
                return new double[][]{{0, 0}, {1, 1}, {0, 1}};
            case "triangle":
                return new double[][]{{0.5, 0}, {1, 1}, {0, 1}};
            case "star":
                return starControl();
            case "hexagon":
                return new double[][]{{0.25, 0}, {0.75, 0}, {1, 0.5}, {0.75, 1}, {0.25, 1}, {0, 0.5}};
            case "pentagon":
                return new double[][]{{0.5, 0}, {1, 0.36}, {0.84, 1}, {0.16, 1}, {0, 0.36}};
            case "octagon":
                return new double[][]{{0.3, 0}, {0.7, 0}, {1, 0.3}, {1, 0.7}, {0.7, 1}, {0.3, 1}, {0, 0.7}, {0, 0.3}};
            case "arrowLeft":
                return new double[][]{{1, 0.3}, {0.38, 0.3}, {0.38, 0}, {0, 0.5}, {0.38, 1}, {0.38, 0.7}, {1, 0.7}};
            case "arrowRight":
                return new double[][]{{0, 0.3}, {0.62, 0.3}, {0.62, 0}, {1, 0.5}, {0.62, 1}, {0.62, 0.7}, {0, 0.7}};
            case "arrowDouble":
                return new double[][]{{0, 0.5}, {0.35, 0}, {0.35, 0.3}, {0.65, 0.3}, {0.65, 0}, {1, 0.5}, {0.65, 1}, {0.65, 0.7}, {0.35, 0.7}, {0.35, 1}};
            case "cross":
                return new double[][]{{0.35, 0}, {0.65, 0}, {0.65, 0.35}, {1, 0.35}, {1, 0.65}, {0.65, 0.65}, {0.65, 1}, {0.35, 1}, {0.35, 0.65}, {0, 0.65}, {0, 0.35}, {0.35, 0.35}};
            case "callout":
                return chaikin(new double[][]{{0.50, 0.05}, {0.85, 0.10}, {0.98, 0.34}, {0.88, 0.62}, {0.66, 0.74}, {0.40, 0.72}, {0.24, 0.84}, {0.10, 0.95}, {0.16, 0.72}, {0.04, 0.52}, {0.04, 0.30}, {0.18, 0.12}}, 2);
            case "calloutRect":
                return new double[][]{{0.06, 0.06}, {0.94, 0.06}, {0.94, 0.68}, {0.40, 0.68}, {0.28, 0.94}, {0.18, 0.68}, {0.06, 0.68}};
            case "cloud":
                return chaikin(new double[][]{{0.12, 0.70}, {0.04, 0.58}, {0.08, 0.44}, {0.20, 0.40}, {0.18, 0.28}, {0.28, 0.16}, {0.42, 0.18}, {0.48, 0.06}, {0.64, 0.06}, {0.74, 0.16}, {0.86, 0.16}, {0.95, 0.28}, {0.92, 0.42}, {0.99, 0.54}, {0.94, 0.68}, {0.82, 0.72}, {0.72, 0.84}, {0.56, 0.88}, {0.42, 0.82}, {0.26, 0.86}, {0.14, 0.80}}, 2);
            case "braceLeft":
                return chaikin(new double[][]{{0.82, 0.04}, {0.62, 0.06}, {0.46, 0.16}, {0.46, 0.34}, {0.40, 0.44}, {0.14, 0.50}, {0.40, 0.56}, {0.46, 0.66}, {0.46, 0.84}, {0.62, 0.94}, {0.82, 0.96}, {0.72, 0.84}, {0.66, 0.74}, {0.66, 0.60}, {0.60, 0.53}, {0.42, 0.50}, {0.60, 0.47}, {0.66, 0.40}, {0.66, 0.26}, {0.72, 0.16}}, 2);
            case "braceRight":
                return chaikin(new double[][]{{0.18, 0.04}, {0.38, 0.06}, {0.54, 0.16}, {0.54, 0.34}, {0.60, 0.44}, {0.86, 0.50}, {0.60, 0.56}, {0.54, 0.66}, {0.54, 0.84}, {0.38, 0.94}, {0.18, 0.96}, {0.28, 0.84}, {0.34, 0.74}, {0.34, 0.60}, {0.40, 0.53}, {0.58, 0.50}, {0.40, 0.47}, {0.34, 0.40}, {0.34, 0.26}, {0.28, 0.16}}, 2);
            default:
                return null;
        }
    }

    private static double[][] starControl() {
        double[][] raw = new double[10][2];
        for (int i = 0; i < 10; i++) {
            double radius = i % 2 == 0 ? 1 : 0.382;
            double angle = Math.toRadians(-90 + i * 36);
            raw[i][0] = Math.cos(angle) * radius;
            raw[i][1] = Math.sin(angle) * radius;
        }
        double minX = Double.MAX_VALUE, maxX = -Double.MAX_VALUE, minY = Double.MAX_VALUE, maxY = -Double.MAX_VALUE;
        for (double[] p : raw) {
            minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
            minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
        }
        double w = maxX - minX == 0 ? 1 : maxX - minX, h = maxY - minY == 0 ? 1 : maxY - minY;
        for (double[] p : raw) {
            p[0] = (p[0] - minX) / w;
            p[1] = (p[1] - minY) / h;
        }
        return raw;
    }

    private static double[][] chaikin(double[][] points, int iterations) {
        double[][] current = points;
        for (int round = 0; round < iterations; round++) {
            double[][] next = new double[current.length * 2][2];
            int at = 0;
            for (int i = 0; i < current.length; i++) {
                double[] a = current[i];
                double[] b = current[(i + 1) % current.length];
                next[at][0] = 0.75 * a[0] + 0.25 * b[0];
                next[at][1] = 0.75 * a[1] + 0.25 * b[1];
                at++;
                next[at][0] = 0.25 * a[0] + 0.75 * b[0];
                next[at][1] = 0.25 * a[1] + 0.75 * b[1];
                at++;
            }
            current = next;
        }
        return current;
    }

    private static List<String> wrapText(String text, FontMetrics metrics, double maxWidth) {
        List<String> lines = new ArrayList<>();
        for (String paragraph : text.split("\n", -1)) {
            if (paragraph.isEmpty()) {
                lines.add("");
                continue;
            }
            StringBuilder line = new StringBuilder();
            for (int offset = 0; offset < paragraph.length(); ) {
                int cp = paragraph.codePointAt(offset);
                String ch = new String(Character.toChars(cp));
                offset += Character.charCount(cp);
                String candidate = line + ch;
                if (line.length() > 0 && metrics.stringWidth(candidate) > maxWidth) {
                    lines.add(line.toString());
                    line.setLength(0);
                }
                line.append(ch);
            }
            lines.add(line.toString());
        }
        return lines;
    }

    /** The rotation-aware box of one member (mirrors `nodeBounds` of boardModel.ts). */
    private static double[] memberBounds(Map<String, Object> node) {
        double x = num(node.get("x")), y = num(node.get("y"));
        double w = num(node.get("width")), h = num(node.get("height"));
        double rotation = num(node.get("rotation"));
        if (rotation != 0) {
            double rad = rotation * Math.PI / 180.0;
            double cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad));
            double bw = w * cos + h * sin;
            double bh = w * sin + h * cos;
            double bx = x + w / 2 - bw / 2;
            double by = y + h / 2 - bh / 2;
            return new double[]{bx, by, bx + bw, by + bh};
        }
        return new double[]{x, y, x + w, y + h};
    }

    /**
     * The box of a group's members (its stored box is only a snapshot), or its own box.
     * A connector member counts by its routed path box, using the same obstacles as the
     * canvas / front-end `groupContentBounds` (E12 D2) so group frames agree on all ends.
     */
    private static void drawGroupFrame(Graphics2D g, Map<String, Object> group, Map<Integer, Map<String, Object>> byId) {
        double minX = Double.MAX_VALUE, minY = Double.MAX_VALUE;
        double maxX = -Double.MAX_VALUE, maxY = -Double.MAX_VALUE;
        int members = 0;
        for (Map<String, Object> member : byId.values()) {
            if (!group.get("id").equals(member.get("parentId"))) continue;
            if (group.get("id").equals(member.get("id"))) continue;
            double[] box;
            if ("connector".equals(member.get("type"))) {
                double[][] path = connectorPathPoints(member, byId);
                box = path.length > 0 ? pathBox(path) : memberBounds(member);
            } else {
                box = memberBounds(member);
            }
            minX = Math.min(minX, box[0]);
            minY = Math.min(minY, box[1]);
            maxX = Math.max(maxX, box[2]);
            maxY = Math.max(maxY, box[3]);
            members++;
        }
        if (members == 0) {
            double[] box = memberBounds(group);
            minX = box[0]; minY = box[1]; maxX = box[2]; maxY = box[3];
        }
        Shape frame = new RoundRectangle2D.Double(minX, minY, Math.max(1, maxX - minX), Math.max(1, maxY - minY), 8, 8);
        g.setColor(GROUP_FILL);
        g.fill(frame);
        g.setColor(GROUP_STROKE);
        g.setStroke(new BasicStroke(1.5f, BasicStroke.CAP_BUTT, BasicStroke.JOIN_ROUND, 1f, new float[]{6f, 4f}, 0f));
        g.draw(frame);
    }

    private static java.awt.Shape polygon(double[] xs, double[] ys) {
        java.awt.geom.Path2D.Double path = new java.awt.geom.Path2D.Double();
        path.moveTo(xs[0], ys[0]);
        for (int i = 1; i < xs.length; i++) path.lineTo(xs[i], ys[i]);
        path.closePath();
        return path;
    }

    /** The visual bounds of a node; connectors include their route, caps and label. */
    private static double[] nodeVisualBounds(Map<String, Object> node, Map<Integer, Map<String, Object>> byId) {
        if ("connector".equals(node.get("type"))) {
            double[][] path = connectorPathPoints(node, byId);
            double[] box = pathBox(path);
            Map<?, ?> style = node.get("style") instanceof Map<?, ?> s ? s : Map.of();
            Map<?, ?> data = node.get("data") instanceof Map<?, ?> d ? d : Map.of();
            String[] caps = connectorCaps(style);
            if (!"none".equals(caps[0])) {
                double[] dir = unit(path[0][0] - path[1][0], path[0][1] - path[1][1]);
                for (CapPath part : capShape(caps[0], path[0], dir).paths) box = union(box, pointBox(part.points));
            }
            if (!"none".equals(caps[1])) {
                double[] last = path[path.length - 1], before = path[path.length - 2];
                double[] dir = unit(last[0] - before[0], last[1] - before[1]);
                for (CapPath part : capShape(caps[1], last, dir).paths) box = union(box, pointBox(part.points));
            }
            LabelLayout label = labelLayout(node, path);
            if (label != null) box = union(box, new double[]{label.x, label.y, label.x + label.width, label.y + label.height});
            box[0] -= 1; box[1] -= 1; box[2] += 1; box[3] += 1;
            return box;
        }
        double x = num(node.get("x")), y = num(node.get("y"));
        double w = num(node.get("width")), h = num(node.get("height"));
        double bx = x, by = y, bw = w, bh = h;
        double rotation = num(node.get("rotation"));
        if (rotation != 0) {
            // The canvas and the front-end export measure a rotated object by the
            // axis-aligned box around its rotated corners (nodeBounds).
            double rad = Math.toRadians(rotation);
            double cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad));
            bw = w * cos + h * sin;
            bh = w * sin + h * cos;
            bx = x + w / 2 - bw / 2;
            by = y + h / 2 - bh / 2;
        }
        double[] box = {Math.min(bx, bx + bw), Math.min(by, by + bh), Math.max(bx, bx + bw), Math.max(by, by + bh)};
        if ("section".equals(node.get("type"))) {
            // PRD F-15 / §5.2: a non-empty title capsule belongs to the export bounding box, so
            // the picture never cuts it off (mirrors `sectionVisualBox`).
            Map<?, ?> data = node.get("data") instanceof Map<?, ?> dm ? dm : Map.of();
            String title = sectionTitle(data);
            if (!title.isEmpty()) {
                double capsuleWidth = sectionCapsuleWidth(title);
                double capsuleY = y - SECTION_CAPSULE_GAP - SECTION_CAPSULE_HEIGHT;
                box = union(box, new double[]{x, capsuleY, x + capsuleWidth, capsuleY + SECTION_CAPSULE_HEIGHT});
            }
        }
        return box;
    }

    private static double[] union(double[] a, double[] b) {
        return new double[]{Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])};
    }

    private static double[] pointBox(double[][] points) {
        double minX = Double.MAX_VALUE, minY = Double.MAX_VALUE, maxX = -Double.MAX_VALUE, maxY = -Double.MAX_VALUE;
        for (double[] p : points) {
            minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
            minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
        }
        return new double[]{minX, minY, maxX, maxY};
    }

    private static double[] pathBox(double[][] points) {
        return pointBox(points);
    }

    /** A line between the ends of the objects its `data` names, else between its own box. */
    private static void drawConnector(Graphics2D g, Map<String, Object> node, Map<Integer, Map<String, Object>> byId, Color color) {
        Map<?, ?> style = node.get("style") instanceof Map<?, ?> s ? s : Map.of();
        double opacity = style.get("opacity") instanceof Number n ? Math.max(0, Math.min(1, n.doubleValue())) : 1;
        Color lineColor = alpha(color, opacity);
        double[][] path = connectorPathPoints(node, byId);
        double width = Math.max(1, style.get("strokeWidth") instanceof Number n ? n.doubleValue() : 2);
        String lineStyle = connectorLineStyle(style);
        float[] dash = "dashed".equals(lineStyle) ? new float[]{8f, 6f} : "dotted".equals(lineStyle) ? new float[]{2f, 4f} : null;
        java.awt.Stroke stroke = dash == null
                ? new BasicStroke((float) width, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND)
                : new BasicStroke((float) width, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND, 10f, dash, 0f);
        g.setColor(lineColor);
        g.setStroke(stroke);
        String[] caps = connectorCaps(style);
        CapShape fromCap = "none".equals(caps[0]) ? null
                : capShape(caps[0], path[0], unit(path[0][0] - path[1][0], path[0][1] - path[1][1]));
        CapShape toCap = "none".equals(caps[1]) ? null
                : capShape(caps[1], path[path.length - 1], unit(path[path.length - 1][0] - path[path.length - 2][0], path[path.length - 1][1] - path[path.length - 2][1]));
        double total = pathLength(path);
        double fromCut = fromCap == null ? 0 : fromCap.lineCut;
        double toCut = toCap == null ? 0 : toCap.lineCut;
        java.util.List<double[]> drawn = new java.util.ArrayList<>();
        if (fromCut + toCut >= total) {
            for (double[] point : path) drawn.add(point);
        } else {
            int first = 0, last = path.length - 1;
            if (fromCut > 0) {
                double[] cut = pointAtArc(path, fromCut);
                double[] base = new double[]{fromCap.tip[0] - fromCap.direction[0] * fromCut, fromCap.tip[1] - fromCap.direction[1] * fromCut};
                drawn.add(base);
                if (Math.hypot(base[0] - cut[0], base[1] - cut[1]) > 1e-6) drawn.add(new double[]{cut[0], cut[1]});
                first = (int) cut[2];
            }
            if (toCut > 0) last = (int) pointAtArc(path, total - toCut)[2];
            for (int index = first; index < last; index++) drawn.add(path[index]);
            if (toCut > 0) {
                double[] cut = pointAtArc(path, total - toCut);
                double[] base = new double[]{toCap.tip[0] - toCap.direction[0] * toCut, toCap.tip[1] - toCap.direction[1] * toCut};
                drawn.add(new double[]{cut[0], cut[1]});
                if (Math.hypot(cut[0] - base[0], cut[1] - base[1]) > 1e-6) drawn.add(base);
            } else {
                drawn.add(path[path.length - 1]);
            }
        }
        if (drawn.size() >= 2) {
            Path2D.Double line = new Path2D.Double();
            line.moveTo(drawn.get(0)[0], drawn.get(0)[1]);
            for (int index = 1; index < drawn.size(); index++) line.lineTo(drawn.get(index)[0], drawn.get(index)[1]);
            g.draw(line);
        }
        for (CapShape cap : new CapShape[]{fromCap, toCap}) {
            if (cap == null) continue;
            for (CapPath part : cap.paths) drawCapPath(g, part, lineColor, alpha(Color.WHITE, opacity), width);
        }
        LabelLayout label = labelLayout(node, path);
        if (label != null) drawLabel(g, label);
    }

    /**
     * The small white dots on connector ends without a cap (PRD F-35/F-65): the canvas draws
     * them after every object, so the server export does too. Radius 3.5 world units, like
     * the canvas at 100% zoom.
     */
    private static void drawConnectorEndDots(Graphics2D g, Map<String, Object> node, Map<Integer, Map<String, Object>> byId) {
        Map<?, ?> style = node.get("style") instanceof Map<?, ?> s ? s : Map.of();
        String[] caps = connectorCaps(style);
        if (!"none".equals(caps[0]) && !"none".equals(caps[1])) return;
        double[][] path = connectorPathPoints(node, byId);
        if (path.length < 2) return;
        double opacity = style.get("opacity") instanceof Number n ? Math.max(0, Math.min(1, n.doubleValue())) : 1;
        Color base = color(style.get("stroke"), Color.GRAY);
        Color lineColor = alpha(base, opacity);
        double width = Math.max(1, style.get("strokeWidth") instanceof Number n ? n.doubleValue() : 2);
        double radius = 3.5;
        for (int end = 0; end < 2; end++) {
            if (!"none".equals(caps[end])) continue;
            double[] point = end == 0 ? path[0] : path[path.length - 1];
            Ellipse2D.Double dot = new Ellipse2D.Double(point[0] - radius, point[1] - radius, radius * 2, radius * 2);
            g.setColor(Color.WHITE);
            g.fill(dot);
            g.setColor(lineColor);
            g.setStroke(new BasicStroke((float) width, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
            g.draw(dot);
        }
    }

    private static void drawCapPath(Graphics2D g, CapPath part, Color lineColor, Color white, double width) {
        Path2D.Double path = new Path2D.Double();
        path.moveTo(part.points[0][0], part.points[0][1]);
        for (int index = 1; index < part.points.length; index++) path.lineTo(part.points[index][0], part.points[index][1]);
        if (part.closed) path.closePath();
        if ("color".equals(part.fill)) {
            g.setColor(lineColor);
            g.fill(path);
        } else if ("white".equals(part.fill)) {
            g.setColor(white);
            g.fill(path);
        }
        if (part.stroke) {
            g.setColor(lineColor);
            g.setStroke(new BasicStroke((float) Math.max(1, width), BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
            g.draw(path);
        }
    }

    private static Color alpha(Color color, double opacity) {
        int a = (int) Math.round(color.getAlpha() * Math.max(0, Math.min(1, opacity)));
        return new Color(color.getRed(), color.getGreen(), color.getBlue(), a);
    }

    private static String connectorLineStyle(Map<?, ?> style) {
        Object value = style.get("lineStyle");
        if ("solid".equals(value) || "dashed".equals(value) || "dotted".equals(value)) return String.valueOf(value);
        return Boolean.TRUE.equals(style.get("dash")) ? "dashed" : "solid";
    }

    private static final java.util.Set<String> CAP_IDS = java.util.Set.of("none", "arrow", "filledArrow", "hollowTriangle", "diamond", "hollowCircle", "filledCircle");

    /** The start and end caps, reading the new keys and the legacy `arrow` field. */
    private static String[] connectorCaps(Map<?, ?> style) {
        String legacyStart = "both".equals(style.get("arrow")) ? "filledArrow" : "none";
        String legacyEnd = "none".equals(style.get("arrow")) ? "none" : "filledArrow";
        Object start = style.get("startCap");
        Object end = style.get("endCap");
        String s = start instanceof String && CAP_IDS.contains(start) ? String.valueOf(start) : legacyStart;
        String e = end instanceof String && CAP_IDS.contains(end) ? String.valueOf(end) : legacyEnd;
        return new String[]{s, e};
    }

    private static final class CapPath {
        double[][] points;
        boolean closed;
        String fill;
        boolean stroke;
        CapPath(double[][] points, boolean closed, String fill, boolean stroke) {
            this.points = points; this.closed = closed; this.fill = fill; this.stroke = stroke;
        }
    }

    private static final class CapShape {
        double[] tip;
        double[] direction;
        double lineCut;
        List<CapPath> paths = new ArrayList<>();
        CapShape(double[] tip, double[] direction, double lineCut) {
            this.tip = tip; this.direction = direction; this.lineCut = lineCut;
        }
    }

    private static final double CAP_OPEN_LENGTH = 10;
    private static final double CAP_OPEN_HALF_WIDTH = 4;
    private static final double CAP_DIAMOND_LENGTH = 12;
    private static final double CAP_DIAMOND_HALF_WIDTH = 4;
    private static final double CAP_CIRCLE_RADIUS = 4.5;
    private static final int CAP_CIRCLE_SEGMENTS = 20;

    private static CapShape capShape(String cap, double[] tip, double[] direction) {
        double ux = direction[0], uy = direction[1];
        double px = -uy, py = ux;
        if ("arrow".equals(cap)) {
            CapShape shape = new CapShape(tip, direction, 0);
            double[] arm1 = new double[]{tip[0] - ux * CAP_OPEN_LENGTH + px * CAP_OPEN_HALF_WIDTH, tip[1] - uy * CAP_OPEN_LENGTH + py * CAP_OPEN_HALF_WIDTH};
            double[] arm2 = new double[]{tip[0] - ux * CAP_OPEN_LENGTH - px * CAP_OPEN_HALF_WIDTH, tip[1] - uy * CAP_OPEN_LENGTH - py * CAP_OPEN_HALF_WIDTH};
            shape.paths.add(new CapPath(new double[][]{arm1, tip, arm2}, false, "none", true));
            return shape;
        }
        if ("filledArrow".equals(cap) || "hollowTriangle".equals(cap)) {
            CapShape shape = new CapShape(tip, direction, ARROW_LENGTH);
            double half = ARROW_WIDTH / 2;
            double[] a = new double[]{tip[0] - ux * ARROW_LENGTH + px * half, tip[1] - uy * ARROW_LENGTH + py * half};
            double[] b = new double[]{tip[0] - ux * ARROW_LENGTH - px * half, tip[1] - uy * ARROW_LENGTH - py * half};
            shape.paths.add(new CapPath(new double[][]{tip, a, b}, true, "filledArrow".equals(cap) ? "color" : "white", "hollowTriangle".equals(cap)));
            return shape;
        }
        if ("diamond".equals(cap)) {
            CapShape shape = new CapShape(tip, direction, CAP_DIAMOND_LENGTH);
            double[] a = new double[]{tip[0] - ux * CAP_DIAMOND_LENGTH / 2 + px * CAP_DIAMOND_HALF_WIDTH, tip[1] - uy * CAP_DIAMOND_LENGTH / 2 + py * CAP_DIAMOND_HALF_WIDTH};
            double[] b = new double[]{tip[0] - ux * CAP_DIAMOND_LENGTH, tip[1] - uy * CAP_DIAMOND_LENGTH};
            double[] c = new double[]{tip[0] - ux * CAP_DIAMOND_LENGTH / 2 - px * CAP_DIAMOND_HALF_WIDTH, tip[1] - uy * CAP_DIAMOND_LENGTH / 2 - py * CAP_DIAMOND_HALF_WIDTH};
            shape.paths.add(new CapPath(new double[][]{tip, a, b, c}, true, "color", false));
            return shape;
        }
        CapShape shape = new CapShape(tip, direction, CAP_CIRCLE_RADIUS);
        double[][] points = new double[CAP_CIRCLE_SEGMENTS][2];
        for (int index = 0; index < CAP_CIRCLE_SEGMENTS; index++) {
            double angle = index / (double) CAP_CIRCLE_SEGMENTS * Math.PI * 2;
            points[index] = new double[]{tip[0] + Math.cos(angle) * CAP_CIRCLE_RADIUS, tip[1] + Math.sin(angle) * CAP_CIRCLE_RADIUS};
        }
        boolean hollow = "hollowCircle".equals(cap);
        shape.paths.add(new CapPath(points, true, hollow ? "white" : "color", hollow));
        return shape;
    }

    private static final int BEZIER_STEPS = 32;

    private static double[][] connectorPathPoints(Map<String, Object> node, Map<Integer, Map<String, Object>> byId) {
        Map<?, ?> data = node.get("data") instanceof Map<?, ?> d ? d : Map.of();
        double x1, y1, x2, y2;
        double[] start = point(data.get("from"));
        double[] end = point(data.get("to"));
        if (start != null && end != null) {
            x1 = start[0]; y1 = start[1]; x2 = end[0]; y2 = end[1];
        } else {
            Map<String, Object> from = byId.get(edge(data.get("fromNodeId")));
            Map<String, Object> to = byId.get(edge(data.get("toNodeId")));
            if (from != null && to != null) {
                x1 = num(from.get("x")) + num(from.get("width")) / 2;
                y1 = num(from.get("y")) + num(from.get("height")) / 2;
                x2 = num(to.get("x")) + num(to.get("width")) / 2;
                y2 = num(to.get("y")) + num(to.get("height")) / 2;
            } else {
                x1 = num(node.get("x")); y1 = num(node.get("y"));
                x2 = x1 + num(node.get("width")); y2 = y1 + num(node.get("height"));
            }
        }
        Map<?, ?> style = node.get("style") instanceof Map<?, ?> s ? s : Map.of();
        String shape = style.get("lineShape") == null ? "straight" : String.valueOf(style.get("lineShape"));
        if ("elbow".equals(shape)) shape = "polyline";
        if ("straight".equals(shape)) return new double[][]{{x1, y1}, {x2, y2}};
        // PRD F-38: a connection attached at explicit ports routes from the port's outward
        // direction (the direction is stored on the row, so no target lookup is needed).
        double[] fromDir = portDirOf(data, "fromPortDir", "fromPort");
        double[] toDir = portDirOf(data, "toPortDir", "toPort");
        double[] bend = bendOf(x1, y1, x2, y2, style, data);
        double[][] base = (fromDir != null || toDir != null)
                ? portRoutePoints(shape, x1, y1, x2, y2, fromDir, toDir)
                : legacyRoutePoints(shape, x1, y1, x2, y2, bend);
        List<RouteObstacle> obstacles = routingObstacles(byId);
        if (obstacles.isEmpty()) return base;
        int fromId = linkId(data.get("fromNodeId"));
        int toId = linkId(data.get("toNodeId"));
        return routeAvoiding(shape, x1, y1, x2, y2, fromDir, toDir, bend, base, obstacles, fromId, toId);
    }

    /** The legacy bend route (no explicit ports): exact old behaviour for rightAngle / curve / polyline. */
    private static double[][] legacyRoutePoints(String shape, double x1, double y1, double x2, double y2, double[] bend) {
        if ("rightAngle".equals(shape)) {
            java.util.List<double[]> points = new ArrayList<>();
            points.add(new double[]{x1, y1});
            double dx = Math.abs(x2 - x1), dy = Math.abs(y2 - y1);
            double[][] mid = dx >= dy
                    ? new double[][]{{bend[0], y1}, {bend[0], y2}}
                    : new double[][]{{x1, bend[1]}, {x2, bend[1]}};
            for (double[] p : mid) {
                double[] last = points.get(points.size() - 1);
                if (Math.hypot(last[0] - p[0], last[1] - p[1]) > 1e-6) points.add(p);
            }
            double[] last = points.get(points.size() - 1);
            if (Math.hypot(last[0] - x2, last[1] - y2) > 1e-6) points.add(new double[]{x2, y2});
            return points.toArray(new double[0][]);
        }
        if ("curve".equals(shape)) {
            double[] c1, c2;
            if (Math.abs(x2 - x1) >= Math.abs(y2 - y1)) {
                c1 = new double[]{bend[0], y1}; c2 = new double[]{bend[0], y2};
            } else {
                c1 = new double[]{x1, bend[1]}; c2 = new double[]{x2, bend[1]};
            }
            double[][] points = new double[BEZIER_STEPS + 1][];
            for (int step = 0; step <= BEZIER_STEPS; step++) {
                double t = step / (double) BEZIER_STEPS, rest = 1 - t;
                points[step] = new double[]{
                        rest * rest * rest * x1 + 3 * rest * rest * t * c1[0] + 3 * rest * t * t * c2[0] + t * t * t * x2,
                        rest * rest * rest * y1 + 3 * rest * rest * t * c1[1] + 3 * rest * t * t * c2[1] + t * t * t * y2};
            }
            return points;
        }
        double[][] points = new double[CURVE_STEPS + 1][];
        for (int step = 0; step <= CURVE_STEPS; step++) {
            double t = step / (double) CURVE_STEPS, rest = 1 - t;
            points[step] = new double[]{
                    rest * rest * x1 + 2 * rest * t * bend[0] + t * t * x2,
                    rest * rest * y1 + 2 * rest * t * bend[1] + t * t * y2};
        }
        return points;
    }

    // ---- E12: deterministic obstacle-avoiding routing (mirrors web/src/board/boardRouting.ts) ----
    private static final double ROUTE_MARGIN = 12;
    private static final double ROUTE_STUB = 32;
    private static final double ROUTE_MIN_CLEARANCE = 8;
    private static final double ROUTE_TURN_PENALTY = 20;
    private static final double ROUTE_CURVE_RADIUS = 16;
    private static final double ROUTE_EPS = 1e-9;

    private static final class RouteRect {
        final double x, y, width, height;
        RouteRect(double x, double y, double width, double height) {
            this.x = x; this.y = y; this.width = width; this.height = height;
        }
    }

    private static final class RouteObstacle {
        final double x, y, width, height;
        final int id;
        /** Original unrotated box and rotation of the node (E12 D1b own-shape OBB). */
        final double ox, oy, ow, oh, rotation;
        RouteObstacle(double x, double y, double width, double height, int id,
                      double ox, double oy, double ow, double oh, double rotation) {
            this.x = x; this.y = y; this.width = width; this.height = height; this.id = id;
            this.ox = ox; this.oy = oy; this.ow = ow; this.oh = oh; this.rotation = rotation;
        }
    }

    private static RouteRect inflate(RouteObstacle obstacle, double margin) {
        return new RouteRect(obstacle.x - margin, obstacle.y - margin,
                obstacle.width + margin * 2, obstacle.height + margin * 2);
    }

    /** The obstacle boxes of the board: closed shapes, text, notes and tables (AABB, rotation included). */
    private static List<RouteObstacle> routingObstacles(Map<Integer, Map<String, Object>> byId) {
        List<RouteObstacle> out = new ArrayList<>();
        for (Map.Entry<Integer, Map<String, Object>> entry : byId.entrySet()) {
            Map<String, Object> node = entry.getValue();
            String type = String.valueOf(node.get("type"));
            String subtype = String.valueOf(node.get("subtype"));
            if ("connector".equals(type) || "group".equals(type)) continue;
            if ("shape".equals(type) && ("line".equals(subtype) || "freehand".equals(subtype))) continue;
            double x = num(node.get("x")), y = num(node.get("y"));
            double w = num(node.get("width")), h = num(node.get("height"));
            double rotation = num(node.get("rotation"));
            double bx = x, by = y, bw = w, bh = h;
            if (rotation != 0) {
                double rad = rotation * Math.PI / 180.0;
                double cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad));
                bw = w * cos + h * sin;
                bh = w * sin + h * cos;
                bx = x + w / 2 - bw / 2;
                by = y + h / 2 - bh / 2;
            }
            out.add(new RouteObstacle(bx, by, bw, bh, entry.getKey(), x, y, w, h, rotation));
        }
        return out;
    }

    private static int linkId(Object raw) {
        if (raw instanceof Number n) {
            double value = n.doubleValue();
            if (Double.isFinite(value) && value != 0) return (int) value;
        }
        return Integer.MIN_VALUE;
    }

    private static boolean containsInclusive(RouteObstacle obstacle, double x, double y) {
        return x >= obstacle.x - ROUTE_EPS && x <= obstacle.x + obstacle.width + ROUTE_EPS
                && y >= obstacle.y - ROUTE_EPS && y <= obstacle.y + obstacle.height + ROUTE_EPS;
    }

    private static int findOwnObstacle(List<RouteObstacle> obstacles, double x, double y, int id, double[] direction) {
        if (id != Integer.MIN_VALUE) {
            for (int index = 0; index < obstacles.size(); index++) {
                if (obstacles.get(index).id == id) return index;
            }
        }
        int best = -1;
        double bestArea = Double.POSITIVE_INFINITY;
        boolean bestBehind = false;
        for (int index = 0; index < obstacles.size(); index++) {
            RouteObstacle obstacle = obstacles.get(index);
            if (!containsInclusive(obstacle, x, y)) continue;
            double area = obstacle.width * obstacle.height;
            double cx = obstacle.x + obstacle.width / 2;
            double cy = obstacle.y + obstacle.height / 2;
            boolean behind = (cx - x) * direction[0] + (cy - y) * direction[1] <= ROUTE_EPS;
            boolean better = best < 0
                    || (behind && !bestBehind)
                    || (behind == bestBehind && (area < bestArea - 1e-9
                    || (Math.abs(area - bestArea) <= 1e-9 && (obstacle.x < obstacles.get(best).x
                    || (obstacle.x == obstacles.get(best).x && obstacle.y < obstacles.get(best).y)))));
            if (better) {
                best = index;
                bestArea = area;
                bestBehind = behind;
            }
        }
        return best;
    }

    private static boolean segmentIntersectsRectInterior(double[] a, double[] b, RouteRect rect) {
        double left = rect.x + ROUTE_EPS;
        double right = rect.x + rect.width - ROUTE_EPS;
        double top = rect.y + ROUTE_EPS;
        double bottom = rect.y + rect.height - ROUTE_EPS;
        if (right <= left || bottom <= top) return false;
        double dx = b[0] - a[0], dy = b[1] - a[1];
        double[] t = new double[]{0, 1};
        if (!clipSegment(t, -dx, a[0] - left)) return false;
        if (!clipSegment(t, dx, right - a[0])) return false;
        if (!clipSegment(t, -dy, a[1] - top)) return false;
        if (!clipSegment(t, dy, bottom - a[1])) return false;
        return t[1] - t[0] > 1e-12;
    }

    private static boolean clipSegment(double[] t, double p, double q) {
        if (Math.abs(p) < 1e-12) return q >= 0;
        double r = q / p;
        if (p < 0) {
            if (r > t[1]) return false;
            if (r > t[0]) t[0] = r;
        } else {
            if (r < t[0]) return false;
            if (r < t[1]) t[1] = r;
        }
        return true;
    }

    private static boolean pointInsideRectInterior(double x, double y, RouteRect rect) {
        return x > rect.x + ROUTE_EPS && x < rect.x + rect.width - ROUTE_EPS
                && y > rect.y + ROUTE_EPS && y < rect.y + rect.height - ROUTE_EPS;
    }

    private static final class RouteObb {
        final double cx, cy, halfWidth, halfHeight, cos, sin;
        RouteObb(double cx, double cy, double halfWidth, double halfHeight, double cos, double sin) {
            this.cx = cx; this.cy = cy; this.halfWidth = halfWidth; this.halfHeight = halfHeight;
            this.cos = cos; this.sin = sin;
        }
    }

    private static RouteObb obbOfObstacle(RouteObstacle obstacle) {
        double rad = obstacle.rotation * Math.PI / 180.0;
        return new RouteObb(obstacle.ox + obstacle.ow / 2, obstacle.oy + obstacle.oh / 2,
                obstacle.ow / 2, obstacle.oh / 2, Math.cos(rad), Math.sin(rad));
    }

    private static double[] toObbLocal(double[] point, RouteObb obb) {
        double dx = point[0] - obb.cx;
        double dy = point[1] - obb.cy;
        return new double[]{dx * obb.cos + dy * obb.sin, -dx * obb.sin + dy * obb.cos};
    }

    private static boolean pointInsideObbInterior(double[] point, RouteObb obb) {
        if (obb.halfWidth <= ROUTE_EPS || obb.halfHeight <= ROUTE_EPS) return false;
        double[] local = toObbLocal(point, obb);
        return local[0] > -obb.halfWidth + ROUTE_EPS && local[0] < obb.halfWidth - ROUTE_EPS
                && local[1] > -obb.halfHeight + ROUTE_EPS && local[1] < obb.halfHeight - ROUTE_EPS;
    }

    private static boolean segmentIntersectsObbInterior(double[] a, double[] b, RouteObb obb) {
        if (obb.halfWidth <= ROUTE_EPS || obb.halfHeight <= ROUTE_EPS) return false;
        double[] localA = toObbLocal(a, obb);
        double[] localB = toObbLocal(b, obb);
        return segmentIntersectsRectInterior(localA, localB,
                new RouteRect(-obb.halfWidth, -obb.halfHeight, obb.halfWidth * 2, obb.halfHeight * 2));
    }

    private static boolean pathClearOfOwnObbs(double[][] path, RouteObb ownFromObb, RouteObb ownToObb) {
        if ((ownFromObb == null && ownToObb == null) || path.length < 2) return true;
        int lastSegment = path.length - 2;
        int allowFromEnd = -1;
        if (ownFromObb != null) {
            int index = 0;
            while (index <= lastSegment && segmentIntersectsObbInterior(path[index], path[index + 1], ownFromObb)) index++;
            allowFromEnd = index - 1;
        }
        int allowToStart = lastSegment + 1;
        if (ownToObb != null) {
            int index = lastSegment;
            while (index >= 0 && segmentIntersectsObbInterior(path[index], path[index + 1], ownToObb)) index--;
            allowToStart = index + 1;
        }
        for (int index = 0; index < path.length - 1; index++) {
            double[] a = path[index], b = path[index + 1];
            if (ownFromObb != null && index > allowFromEnd && segmentIntersectsObbInterior(a, b, ownFromObb)) return false;
            if (ownToObb != null && index < allowToStart && segmentIntersectsObbInterior(a, b, ownToObb)) return false;
        }
        return true;
    }

    private static boolean pathClearOfBoxes(double[][] path, List<RouteRect> boxes, int ownFrom, int ownTo,
                                            RouteObb ownFromObb, RouteObb ownToObb) {
        if (path.length < 2) return true;
        int lastSegment = path.length - 2;
        int allowFromEnd = -1;
        if (ownFrom >= 0 && ownFrom < boxes.size()) {
            int index = 0;
            while (index <= lastSegment && segmentIntersectsRectInterior(path[index], path[index + 1], boxes.get(ownFrom))) index++;
            allowFromEnd = index - 1;
        }
        int allowToStart = lastSegment + 1;
        if (ownTo >= 0 && ownTo < boxes.size()) {
            int index = lastSegment;
            while (index >= 0 && segmentIntersectsRectInterior(path[index], path[index + 1], boxes.get(ownTo))) index--;
            allowToStart = index + 1;
        }
        for (int index = 0; index < path.length - 1; index++) {
            double[] a = path[index], b = path[index + 1];
            for (int k = 0; k < boxes.size(); k++) {
                if (k == ownFrom && index <= allowFromEnd) continue;
                if (k == ownTo && index >= allowToStart) continue;
                if (segmentIntersectsRectInterior(a, b, boxes.get(k))) return false;
            }
        }
        return pathClearOfOwnObbs(path, ownFromObb, ownToObb);
    }

    private static double rayExitDistance(double[] point, double[] direction, RouteRect rect) {
        double left = rect.x, right = rect.x + rect.width, top = rect.y, bottom = rect.y + rect.height;
        if (!(point[0] >= left - ROUTE_EPS && point[0] <= right + ROUTE_EPS
                && point[1] >= top - ROUTE_EPS && point[1] <= bottom + ROUTE_EPS)) return 0;
        double best = Double.POSITIVE_INFINITY;
        if (direction[0] > ROUTE_EPS) best = Math.min(best, (right - point[0]) / direction[0]);
        else if (direction[0] < -ROUTE_EPS) best = Math.min(best, (left - point[0]) / direction[0]);
        if (direction[1] > ROUTE_EPS) best = Math.min(best, (bottom - point[1]) / direction[1]);
        else if (direction[1] < -ROUTE_EPS) best = Math.min(best, (top - point[1]) / direction[1]);
        return best == Double.POSITIVE_INFINITY ? 0 : Math.max(0, best);
    }

    private static double stubLength(double[] point, double[] direction, RouteRect ownInflated) {
        if (ownInflated == null) return ROUTE_STUB;
        double exit = rayExitDistance(point, direction, ownInflated);
        return Math.max(ROUTE_STUB, Math.ceil(exit + 1e-6) + 1);
    }

    private static boolean stubClear(double[] a, double[] b, int ownIndex, List<RouteRect> inflated) {
        for (int index = 0; index < inflated.size(); index++) {
            if (index == ownIndex) continue;
            if (segmentIntersectsRectInterior(a, b, inflated.get(index))) return false;
        }
        return true;
    }

    private static boolean pointFree(double[] point, List<RouteRect> inflated) {
        for (RouteRect rect : inflated) {
            if (pointInsideRectInterior(point[0], point[1], rect)) return false;
        }
        return true;
    }

    private static double[] sortedUnique(List<Double> values) {
        java.util.Collections.sort(values);
        List<Double> out = new ArrayList<>();
        for (Double value : values) {
            if (out.isEmpty() || Math.abs(value - out.get(out.size() - 1)) > 1e-6) out.add(value);
        }
        double[] result = new double[out.size()];
        for (int index = 0; index < out.size(); index++) result[index] = out.get(index);
        return result;
    }

    private static int coordIndex(double[] values, double target) {
        int best = -1;
        double bestDistance = Double.POSITIVE_INFINITY;
        for (int index = 0; index < values.length; index++) {
            double distance = Math.abs(values[index] - target);
            if (distance <= 1e-6 && distance < bestDistance) {
                best = index;
                bestDistance = distance;
            }
        }
        return best;
    }

    private static int gridNeighbor(int node, int dir, int width, int height, boolean[] hOpen, boolean[] vOpen) {
        int i = node % width;
        int j = (node - i) / width;
        if (dir == 0) {
            if (i + 1 >= width || !hOpen[j * (width - 1) + i]) return -1;
            return node + 1;
        }
        if (dir == 2) {
            if (i <= 0 || !hOpen[j * (width - 1) + i - 1]) return -1;
            return node - 1;
        }
        if (dir == 1) {
            if (j + 1 >= height || !vOpen[j * width + i]) return -1;
            return node + width;
        }
        if (j <= 0 || !vOpen[(j - 1) * width + i]) return -1;
        return node - width;
    }

    private static double gridEdgeLength(int node, int dir, int width, double[] xs, double[] ys) {
        int i = node % width;
        int j = (node - i) / width;
        if (dir == 0) return xs[i + 1] - xs[i];
        if (dir == 2) return xs[i] - xs[i - 1];
        if (dir == 1) return ys[j + 1] - ys[j];
        return ys[j] - ys[j - 1];
    }

    private static final class RouteHeap {
        private int[] states = new int[64];
        private double[] costs = new double[64];
        private int size = 0;
        int poppedState;
        double poppedCost;

        private static boolean less(double costA, int stateA, double costB, int stateB) {
            return costA < costB || (costA == costB && stateA < stateB);
        }

        void push(int state, double cost) {
            if (size == states.length) {
                states = Arrays.copyOf(states, size * 2);
                costs = Arrays.copyOf(costs, size * 2);
            }
            int index = size++;
            states[index] = state;
            costs[index] = cost;
            while (index > 0) {
                int parent = (index - 1) >> 1;
                if (!less(costs[index], states[index], costs[parent], states[parent])) break;
                int ts = states[parent]; states[parent] = states[index]; states[index] = ts;
                double tc = costs[parent]; costs[parent] = costs[index]; costs[index] = tc;
                index = parent;
            }
        }

        boolean pop() {
            if (size == 0) return false;
            poppedState = states[0];
            poppedCost = costs[0];
            size -= 1;
            if (size > 0) {
                int lastState = states[size];
                double lastCost = costs[size];
                states[0] = lastState;
                costs[0] = lastCost;
                int index = 0;
                for (;;) {
                    int left = index * 2 + 1;
                    int right = left + 1;
                    int smallest = index;
                    if (left < size && less(costs[left], states[left], costs[smallest], states[smallest])) smallest = left;
                    if (right < size && less(costs[right], states[right], costs[smallest], states[smallest])) smallest = right;
                    if (smallest == index) break;
                    int ts = states[smallest]; states[smallest] = states[index]; states[index] = ts;
                    double tc = costs[smallest]; costs[smallest] = costs[index]; costs[index] = tc;
                    index = smallest;
                }
            }
            return true;
        }
    }

    private static List<double[]> gridRoute(double[] startPoint, double[] goalPoint, List<RouteRect> inflated,
                                            List<RouteObb> oriented) {
        List<Double> xsRaw = new ArrayList<>();
        List<Double> ysRaw = new ArrayList<>();
        xsRaw.add(startPoint[0]); xsRaw.add(goalPoint[0]);
        ysRaw.add(startPoint[1]); ysRaw.add(goalPoint[1]);
        for (RouteRect rect : inflated) {
            xsRaw.add(rect.x); xsRaw.add(rect.x + rect.width);
            ysRaw.add(rect.y); ysRaw.add(rect.y + rect.height);
        }
        for (RouteObb obb : oriented) {
            double hx = obb.halfWidth * Math.abs(obb.cos) + obb.halfHeight * Math.abs(obb.sin);
            double hy = obb.halfWidth * Math.abs(obb.sin) + obb.halfHeight * Math.abs(obb.cos);
            xsRaw.add(obb.cx - hx); xsRaw.add(obb.cx + hx);
            ysRaw.add(obb.cy - hy); ysRaw.add(obb.cy + hy);
        }
        double[] xs = sortedUnique(xsRaw);
        double[] ys = sortedUnique(ysRaw);
        int width = xs.length;
        int height = ys.length;
        if (width == 0 || height == 0) return null;
        int nodeCount = width * height;
        boolean[] free = new boolean[nodeCount];
        for (int j = 0; j < height; j++) {
            for (int i = 0; i < width; i++) {
                boolean blocked = false;
                for (RouteRect rect : inflated) {
                    if (pointInsideRectInterior(xs[i], ys[j], rect)) { blocked = true; break; }
                }
                if (!blocked) {
                    double[] point = new double[]{xs[i], ys[j]};
                    for (RouteObb obb : oriented) {
                        if (pointInsideObbInterior(point, obb)) { blocked = true; break; }
                    }
                }
                free[j * width + i] = !blocked;
            }
        }
        int hWidth = Math.max(0, width - 1);
        boolean[] hOpen = new boolean[height * hWidth];
        for (int j = 0; j < height; j++) {
            for (int i = 0; i < width - 1; i++) {
                if (!free[j * width + i] || !free[j * width + i + 1]) continue;
                double[] a = new double[]{xs[i], ys[j]};
                double[] b = new double[]{xs[i + 1], ys[j]};
                boolean open = true;
                for (RouteRect rect : inflated) {
                    if (segmentIntersectsRectInterior(a, b, rect)) { open = false; break; }
                }
                if (open) {
                    for (RouteObb obb : oriented) {
                        if (segmentIntersectsObbInterior(a, b, obb)) { open = false; break; }
                    }
                }
                hOpen[j * hWidth + i] = open;
            }
        }
        boolean[] vOpen = new boolean[Math.max(0, height - 1) * width];
        for (int j = 0; j < height - 1; j++) {
            for (int i = 0; i < width; i++) {
                if (!free[j * width + i] || !free[(j + 1) * width + i]) continue;
                double[] a = new double[]{xs[i], ys[j]};
                double[] b = new double[]{xs[i], ys[j + 1]};
                boolean open = true;
                for (RouteRect rect : inflated) {
                    if (segmentIntersectsRectInterior(a, b, rect)) { open = false; break; }
                }
                if (open) {
                    for (RouteObb obb : oriented) {
                        if (segmentIntersectsObbInterior(a, b, obb)) { open = false; break; }
                    }
                }
                vOpen[j * width + i] = open;
            }
        }
        int si = coordIndex(xs, startPoint[0]);
        int sj = coordIndex(ys, startPoint[1]);
        int gi = coordIndex(xs, goalPoint[0]);
        int gj = coordIndex(ys, goalPoint[1]);
        if (si < 0 || sj < 0 || gi < 0 || gj < 0) return null;
        int startNode = sj * width + si;
        int goalNode = gj * width + gi;
        if (!free[startNode] || !free[goalNode]) return null;
        List<double[]> single = new ArrayList<>();
        if (startNode == goalNode) {
            single.add(new double[]{xs[si], ys[sj]});
            return single;
        }
        int stateCount = nodeCount * 4;
        double[] dist = new double[stateCount];
        Arrays.fill(dist, Double.POSITIVE_INFINITY);
        int[] prev = new int[stateCount];
        Arrays.fill(prev, -1);
        RouteHeap heap = new RouteHeap();
        for (int dir = 0; dir < 4; dir++) {
            int next = gridNeighbor(startNode, dir, width, height, hOpen, vOpen);
            if (next < 0) continue;
            int state = next * 4 + dir;
            double cost = gridEdgeLength(startNode, dir, width, xs, ys);
            if (cost < dist[state] - ROUTE_EPS) {
                dist[state] = cost;
                prev[state] = -1;
                heap.push(state, cost);
            }
        }
        int goalState = -1;
        while (heap.pop()) {
            int state = heap.poppedState;
            double cost = heap.poppedCost;
            if (cost > dist[state] + 1e-9) continue;
            int node = state >> 2;
            int dir = state & 3;
            if (node == goalNode) { goalState = state; break; }
            for (int nextDir = 0; nextDir < 4; nextDir++) {
                if (nextDir == (dir + 2) % 4) continue;
                int next = gridNeighbor(node, nextDir, width, height, hOpen, vOpen);
                if (next < 0) continue;
                double turn = nextDir == dir ? 0 : ROUTE_TURN_PENALTY;
                double candidate = cost + gridEdgeLength(node, nextDir, width, xs, ys) + turn;
                int nextState = next * 4 + nextDir;
                if (candidate < dist[nextState] - ROUTE_EPS) {
                    dist[nextState] = candidate;
                    prev[nextState] = state;
                    heap.push(nextState, candidate);
                }
            }
        }
        if (goalState < 0) return null;
        List<Integer> nodes = new ArrayList<>();
        int current = goalState;
        while (current >= 0) {
            nodes.add(current >> 2);
            current = prev[current];
        }
        java.util.Collections.reverse(nodes);
        nodes.add(0, startNode);
        List<double[]> out = new ArrayList<>();
        for (int node : nodes) {
            int i = node % width;
            int j = (node - i) / width;
            out.add(new double[]{xs[i], ys[j]});
        }
        return out;
    }

    private static double[][] roundedSafe(List<double[]> base, double preferredRadius,
                                          List<RouteObstacle> obstacles, int ownFrom, int ownTo, double clearance,
                                          RouteObb ownFromObb, RouteObb ownToObb) {
        List<RouteRect> clearanceBoxes = new ArrayList<>();
        for (RouteObstacle obstacle : obstacles) clearanceBoxes.add(inflate(obstacle, clearance));
        double radius = preferredRadius;
        for (int attempt = 0; attempt < 10; attempt++) {
            if (radius < 1e-3) return copyPoints(base);
            List<double[]> rounded = roundPortCorners(base, radius);
            double[][] roundedArray = rounded.toArray(new double[0][]);
            if (pathClearOfBoxes(roundedArray, clearanceBoxes, ownFrom, ownTo, ownFromObb, ownToObb)) return roundedArray;
            radius /= 2;
        }
        return copyPoints(base);
    }

    private static double[][] copyPoints(List<double[]> points) {
        double[][] out = new double[points.size()][];
        for (int index = 0; index < points.size(); index++) {
            out[index] = new double[]{points.get(index)[0], points.get(index)[1]};
        }
        return out;
    }

    /** The normal attempt: fixed outward stub, all obstacles (own included) inflated by margin. */
    private static double[][] normalOrthogonalRoute(double[] fromPoint, double[] toPoint, double[] f, double[] t,
                                                    List<RouteObstacle> obstacles, int ownFrom, int ownTo, double margin) {
        List<RouteRect> inflated = new ArrayList<>();
        for (RouteObstacle obstacle : obstacles) inflated.add(inflate(obstacle, margin));
        double stubFromDist = stubLength(fromPoint, f, ownFrom >= 0 ? inflated.get(ownFrom) : null);
        double stubToDist = stubLength(toPoint, t, ownTo >= 0 ? inflated.get(ownTo) : null);
        double[] stubFrom = new double[]{fromPoint[0] + f[0] * stubFromDist, fromPoint[1] + f[1] * stubFromDist};
        double[] stubTo = new double[]{toPoint[0] + t[0] * stubToDist, toPoint[1] + t[1] * stubToDist};
        if (!stubClear(fromPoint, stubFrom, ownFrom, inflated)) return null;
        if (!stubClear(stubTo, toPoint, ownTo, inflated)) return null;
        if (!pointFree(stubFrom, inflated) || !pointFree(stubTo, inflated)) return null;
        List<double[]> grid = gridRoute(stubFrom, stubTo, inflated, new ArrayList<>());
        if (grid == null) return null;
        List<double[]> points = new ArrayList<>();
        points.add(new double[]{fromPoint[0], fromPoint[1]});
        addPoint(points, stubFrom);
        for (double[] point : grid) addPoint(points, point);
        addPoint(points, stubTo);
        addPoint(points, toPoint);
        return simplifyPortRoute(points).toArray(new double[0][]);
    }

    /**
     * How far a ray from `point` travels before entering the open interior of `rect`.
     * Returns -1 when the point lies strictly inside, Infinity when the ray never enters.
     */
    private static double rayBlockedDistance(double[] point, double[] direction, RouteRect rect) {
        double left = rect.x;
        double right = rect.x + rect.width;
        double top = rect.y;
        double bottom = rect.y + rect.height;
        if (right <= left || bottom <= top) return Double.POSITIVE_INFINITY;
        if (pointInsideRectInterior(point[0], point[1], rect)) return -1;
        double tMin = Double.NEGATIVE_INFINITY;
        double tMax = Double.POSITIVE_INFINITY;
        double dx = direction[0], dy = direction[1];
        if (Math.abs(dx) < 1e-12) {
            if (!(point[0] > left + ROUTE_EPS && point[0] < right - ROUTE_EPS)) return Double.POSITIVE_INFINITY;
        } else {
            double t1 = (left - point[0]) / dx;
            double t2 = (right - point[0]) / dx;
            if (t1 > t2) { double swap = t1; t1 = t2; t2 = swap; }
            if (t1 > tMin) tMin = t1;
            if (t2 < tMax) tMax = t2;
        }
        if (Math.abs(dy) < 1e-12) {
            if (!(point[1] > top + ROUTE_EPS && point[1] < bottom - ROUTE_EPS)) return Double.POSITIVE_INFINITY;
        } else {
            double t1 = (top - point[1]) / dy;
            double t2 = (bottom - point[1]) / dy;
            if (t1 > t2) { double swap = t1; t1 = t2; t2 = swap; }
            if (t1 > tMin) tMin = t1;
            if (t2 < tMax) tMax = t2;
        }
        if (tMin > tMax || tMax <= 0) return Double.POSITIVE_INFINITY;
        return Math.max(0, tMin);
    }

    private static double maxStubBeforeBlocks(double[] point, double[] direction, List<RouteRect> blocks) {
        double best = Double.POSITIVE_INFINITY;
        for (RouteRect block : blocks) {
            if (block == null) continue;
            double entry = rayBlockedDistance(point, direction, block);
            if (entry < 0) return -1;
            if (entry < best) best = entry;
        }
        return best;
    }

    private static boolean segmentClearOfBlocks(double[] a, double[] b, List<RouteRect> blocks) {
        for (RouteRect block : blocks) {
            if (block != null && segmentIntersectsRectInterior(a, b, block)) return false;
        }
        return true;
    }

    private static final class FlexibleRoute {
        final double[][] points;
        final double clearance;
        FlexibleRoute(double[][] points, double clearance) {
            this.points = points;
            this.clearance = clearance;
        }
    }

    /**
     * The flexible attempt (D1): start the grid at the port or at a stub shortened to stop
     * before a near-port obstacle; third-party obstacles are inflated by margin, the own
     * source/target blocks use their original boxes so the route can turn at the port.
     */
    private static FlexibleRoute flexibleOrthogonalRoute(double[] fromPoint, double[] toPoint, double[] f, double[] t,
                                                         List<RouteObstacle> obstacles, int ownFrom, int ownTo, double margin) {
        int count = obstacles.size();
        List<RouteRect> third = new ArrayList<>();
        for (int index = 0; index < count; index++) {
            if (index == ownFrom || index == ownTo) third.add(null);
            else third.add(inflate(obstacles.get(index), margin));
        }
        RouteObb ownFromObb = ownFrom >= 0 ? obbOfObstacle(obstacles.get(ownFrom)) : null;
        RouteObb ownToObb = ownTo >= 0 ? obbOfObstacle(obstacles.get(ownTo)) : null;
        List<RouteObb> ownObbs = new ArrayList<>();
        if (ownFromObb != null) ownObbs.add(ownFromObb);
        if (ownToObb != null && ownTo != ownFrom) ownObbs.add(ownToObb);
        double maxFrom = maxStubBeforeBlocks(fromPoint, f, third);
        double maxTo = maxStubBeforeBlocks(toPoint, t, third);
        if (maxFrom < 0 || maxTo < 0) return null;
        double exitFrom = ROUTE_STUB;
        if (ownFrom >= 0) {
            double exit = rayExitDistance(fromPoint, f, inflate(obstacles.get(ownFrom), margin));
            exitFrom = Math.max(ROUTE_STUB, Math.ceil(exit + 1e-6) + 1);
        }
        double exitTo = ROUTE_STUB;
        if (ownTo >= 0) {
            double exit = rayExitDistance(toPoint, t, inflate(obstacles.get(ownTo), margin));
            exitTo = Math.max(ROUTE_STUB, Math.ceil(exit + 1e-6) + 1);
        }
        double stubFromDist = Math.min(exitFrom, maxFrom);
        double stubToDist = Math.min(exitTo, maxTo);
        if (stubFromDist < 1e-6) stubFromDist = 0;
        if (stubToDist < 1e-6) stubToDist = 0;
        double[] stubFrom = new double[]{fromPoint[0] + f[0] * stubFromDist, fromPoint[1] + f[1] * stubFromDist};
        double[] stubTo = new double[]{toPoint[0] + t[0] * stubToDist, toPoint[1] + t[1] * stubToDist};
        if (!segmentClearOfBlocks(fromPoint, stubFrom, third)) return null;
        if (!segmentClearOfBlocks(stubTo, toPoint, third)) return null;
        if (ownFromObb != null && segmentIntersectsObbInterior(fromPoint, stubFrom, ownFromObb)) return null;
        if (ownToObb != null && segmentIntersectsObbInterior(stubTo, toPoint, ownToObb)) return null;
        List<RouteRect> blocked = new ArrayList<>();
        for (int index = 0; index < count; index++) {
            if (index == ownFrom || index == ownTo) continue;
            RouteRect inflated = third.get(index);
            if (inflated != null) blocked.add(inflated);
        }
        List<double[]> grid = gridRoute(stubFrom, stubTo, blocked, ownObbs);
        if (grid == null) return null;
        List<double[]> points = new ArrayList<>();
        points.add(new double[]{fromPoint[0], fromPoint[1]});
        for (double[] point : grid) addPoint(points, point);
        addPoint(points, toPoint);
        List<double[]> orthogonal = simplifyPortRoute(points);
        double[][] orthogonalArray = orthogonal.toArray(new double[0][]);
        if (!pathClearOfOwnObbs(orthogonalArray, ownFromObb, ownToObb)) return null;
        double clearance = Math.max(0, Math.min(ROUTE_MIN_CLEARANCE, margin));
        return new FlexibleRoute(orthogonalArray, clearance);
    }

    private static double[][] shapeAvoidingPath(String route, List<double[]> orthogonal, List<RouteObstacle> obstacles,
                                                int ownFrom, int ownTo, double clearance,
                                                RouteObb ownFromObb, RouteObb ownToObb) {
        if ("polyline".equals(route)) return roundedSafe(orthogonal, PORT_ROUND_RADIUS, obstacles, ownFrom, ownTo, clearance, ownFromObb, ownToObb);
        if ("curve".equals(route)) return roundedSafe(orthogonal, ROUTE_CURVE_RADIUS, obstacles, ownFrom, ownTo, clearance, ownFromObb, ownToObb);
        return orthogonal.toArray(new double[0][]);
    }

    private static final double CONNECTOR_ROUTE_STUB_DEFAULT = 32;
    private static final double[] ROUTE_FALLBACK_MARGINS = {12, 8, 4, 0};

    private static double[][] routeAvoiding(String route, double x1, double y1, double x2, double y2,
                                            double[] fromDir, double[] toDir, double[] bend, double[][] base,
                                            List<RouteObstacle> obstacles, int fromId, int toId) {
        if ("straight".equals(route) || obstacles.isEmpty()) return base;
        double chordLen = Math.hypot(x2 - x1, y2 - y1);
        if (chordLen < ROUTE_EPS) return base;
        double[] chord = chordLen > ROUTE_EPS
                ? new double[]{(x2 - x1) / chordLen, (y2 - y1) / chordLen}
                : new double[]{1, 0};
        double[] fNormal = normalizeDir(fromDir);
        double[] tNormal = normalizeDir(toDir);
        double[] f = fNormal != null ? fNormal : chord;
        double[] t = tNormal != null ? tNormal : chord;
        int ownFrom = findOwnObstacle(obstacles, x1, y1, fromId, f);
        int ownTo = findOwnObstacle(obstacles, x2, y2, toId, t);
        RouteObb ownFromObb = ownFrom >= 0 ? obbOfObstacle(obstacles.get(ownFrom)) : null;
        RouteObb ownToObb = ownTo >= 0 ? obbOfObstacle(obstacles.get(ownTo)) : null;
        List<RouteRect> inflated = new ArrayList<>();
        for (RouteObstacle obstacle : obstacles) inflated.add(inflate(obstacle, ROUTE_MARGIN));
        if (pathClearOfBoxes(base, inflated, ownFrom, ownTo, ownFromObb, ownToObb)) return base;
        double[] fromPoint = new double[]{x1, y1};
        double[] toPoint = new double[]{x2, y2};
        double[][] normal = normalOrthogonalRoute(fromPoint, toPoint, f, t, obstacles, ownFrom, ownTo, ROUTE_MARGIN);
        if (normal != null && pathClearOfOwnObbs(normal, ownFromObb, ownToObb)) {
            return shapeAvoidingPath(route, toList(normal), obstacles, ownFrom, ownTo, ROUTE_MIN_CLEARANCE, ownFromObb, ownToObb);
        }
        for (double margin : ROUTE_FALLBACK_MARGINS) {
            FlexibleRoute flexible = flexibleOrthogonalRoute(fromPoint, toPoint, f, t, obstacles, ownFrom, ownTo, margin);
            if (flexible != null) return shapeAvoidingPath(route, toList(flexible.points), obstacles, ownFrom, ownTo, flexible.clearance, ownFromObb, ownToObb);
        }
        return base;
    }

    private static List<double[]> toList(double[][] points) {
        List<double[]> out = new ArrayList<>();
        for (double[] point : points) out.add(point);
        return out;
    }

    private static void addPoint(List<double[]> points, double[] point) {
        double[] last = points.get(points.size() - 1);
        if (Math.hypot(last[0] - point[0], last[1] - point[1]) > 1e-6) {
            points.add(new double[]{point[0], point[1]});
        }
    }

    private static final double LABEL_LINE_HEIGHT = 1.4;
    private static final double LABEL_PADDING_X = 6;
    private static final double LABEL_PADDING_Y = 3;

    private static final class LabelLayout {
        String text;
        String[] lines;
        double[] midpoint;
        String color;
        double fontSize;
        boolean bold;
        String align;
        double lineHeight;
        double x, y, width, height;
    }

    private static double estimateTextWidth(String text, double fontSize, boolean bold) {
        double units = 0;
        for (int offset = 0; offset < text.length(); ) {
            int cp = text.codePointAt(offset);
            offset += Character.charCount(cp);
            if (cp == 32) units += 0.35;
            else if ((cp >= 0x2e80 && cp <= 0x9fff) || (cp >= 0xf900 && cp <= 0xfaff)
                    || (cp >= 0xff00 && cp <= 0xffef) || (cp >= 0x3000 && cp <= 0x303f)) units += 1;
            else if ((cp >= 48 && cp <= 57) || (cp >= 65 && cp <= 90) || (cp >= 97 && cp <= 122)) units += 0.62;
            else units += 0.5;
        }
        return units * fontSize * (bold ? 1.05 : 1);
    }

    private static LabelLayout labelLayout(Map<String, Object> node, double[][] path) {
        Map<?, ?> data = node.get("data") instanceof Map<?, ?> d ? d : Map.of();
        Object raw = data.get("label");
        String text = raw instanceof String value ? value : "";
        if (text.trim().isEmpty()) return null;
        Map<?, ?> style = node.get("style") instanceof Map<?, ?> s ? s : Map.of();
        LabelLayout layout = new LabelLayout();
        layout.text = text;
        layout.lines = text.split("\n", -1);
        double total = pathLength(path);
        double[] mid = pointAtArc(path, total / 2);
        layout.midpoint = new double[]{mid[0], mid[1]};
        layout.color = style.get("labelColor") instanceof String c && !c.isBlank() ? c : "#1f2329";
        layout.fontSize = style.get("labelFontSize") instanceof Number n && n.doubleValue() > 0 ? n.doubleValue() : 12;
        layout.bold = Boolean.TRUE.equals(style.get("labelBold"));
        Object align = style.get("labelAlign");
        layout.align = "left".equals(align) || "right".equals(align) ? String.valueOf(align) : "center";
        layout.lineHeight = layout.fontSize * LABEL_LINE_HEIGHT;
        double maxWidth = 1;
        for (String line : layout.lines) maxWidth = Math.max(maxWidth, estimateTextWidth(line, layout.fontSize, layout.bold));
        layout.width = maxWidth + LABEL_PADDING_X * 2;
        layout.height = layout.lines.length * layout.lineHeight + LABEL_PADDING_Y * 2;
        layout.x = layout.midpoint[0] - layout.width / 2;
        layout.y = layout.midpoint[1] - layout.height / 2;
        return layout;
    }

    private static void drawLabel(Graphics2D g, LabelLayout label) {
        g.setColor(Color.WHITE);
        g.fill(new RoundRectangle2D.Double(label.x, label.y, label.width, label.height, 8, 8));
        g.setColor(color(label.color, new Color(0x1F2329)));
        Font font = new Font(TEXT_FONT, label.bold ? Font.BOLD : Font.PLAIN, Math.max(1, (int) Math.round(label.fontSize)));
        g.setFont(font);
        FontMetrics metrics = g.getFontMetrics();
        double innerX = label.x + LABEL_PADDING_X;
        double innerW = Math.max(1, label.width - LABEL_PADDING_X * 2);
        double innerY = label.y + LABEL_PADDING_Y;
        double innerH = Math.max(1, label.height - LABEL_PADDING_Y * 2);
        double top = innerY + Math.max(0, (innerH - label.lines.length * label.lineHeight) / 2);
        for (int index = 0; index < label.lines.length; index++) {
            String line = label.lines[index];
            double width = metrics.stringWidth(line);
            double tx = "left".equals(label.align) ? innerX
                    : "right".equals(label.align) ? innerX + innerW - width
                    : innerX + (innerW - width) / 2;
            double baseline = top + index * label.lineHeight + (label.lineHeight - metrics.getHeight()) / 2 + metrics.getAscent();
            g.drawString(line, (float) tx, (float) baseline);
        }
    }

    /** How many points the smooth bend of a polyline is drawn with. */
    private static final int CURVE_STEPS = 24;
    /** The length of an arrowhead, and the part of the line it covers. */
    private static final double ARROW_LENGTH = 14;
    /** The width of an arrowhead. */
    private static final double ARROW_WIDTH = 10;

    /** The points of a connection line: two for a straight line, the sampled bend for a polyline. */
    private static double[][] linePoints(double x1, double y1, double x2, double y2, Map<?, ?> style, Map<?, ?> data) {
        String shape = style.get("lineShape") == null ? "straight" : String.valueOf(style.get("lineShape"));
        if ("straight".equals(shape)) return new double[][]{{x1, y1}, {x2, y2}};
        double[] bend = bendOf(x1, y1, x2, y2, style, data);
        double[][] points = new double[CURVE_STEPS + 1][];
        for (int step = 0; step <= CURVE_STEPS; step++) {
            double t = step / (double) CURVE_STEPS;
            double rest = 1 - t;
            points[step] = new double[]{
                    rest * rest * x1 + 2 * rest * t * bend[0] + t * t * x2,
                    rest * rest * y1 + 2 * rest * t * bend[1] + t * t * y2};
        }
        return points;
    }

    /** The length of a polyline. */
    private static double pathLength(double[][] points) {
        double total = 0;
        for (int index = 1; index < points.length; index++) {
            total += Math.hypot(points[index][0] - points[index - 1][0], points[index][1] - points[index - 1][1]);
        }
        return total;
    }

    /** The point at `distance` units along the polyline, and the index of its piece. */
    private static double[] pointAtArc(double[][] points, double distance) {
        double rest = distance;
        for (int index = 1; index < points.length; index++) {
            double segment = Math.hypot(points[index][0] - points[index - 1][0], points[index][1] - points[index - 1][1]);
            if (rest <= segment) {
                double ratio = segment == 0 ? 0 : rest / segment;
                return new double[]{
                        points[index - 1][0] + (points[index][0] - points[index - 1][0]) * ratio,
                        points[index - 1][1] + (points[index][1] - points[index - 1][1]) * ratio,
                        index};
            }
            rest -= segment;
        }
        double[] last = points[points.length - 1];
        return new double[]{last[0], last[1], points.length - 1};
    }

    /** A vector of length one; a vector without length points to the right. */
    private static double[] unit(double dx, double dy) {
        double norm = Math.hypot(dx, dy);
        if (norm == 0) return new double[]{1, 0};
        return new double[]{dx / norm, dy / norm};
    }

    private static final double PORT_STUB = 24;
    private static final double PORT_ROUND_RADIUS = 12;
    private static final int PORT_ROUND_STEPS = 8;
    private static final double PORT_CURVE_MIN_HANDLE = 40;

    /** The outward direction of a port: the stored `*PortDir`, or the port's local normal. */
    private static double[] portDirOf(Map<?, ?> data, String dirKey, String portKey) {
        double[] stored = normalizeDir(point(data.get(dirKey)));
        if (stored != null) return stored;
        Object port = data.get(portKey);
        if (!(port instanceof String value)) return null;
        return switch (value) {
            case "top" -> new double[]{0, -1};
            case "right" -> new double[]{1, 0};
            case "bottom" -> new double[]{0, 1};
            case "left" -> new double[]{-1, 0};
            default -> null;
        };
    }

    private static double[] normalizeDir(double[] value) {
        if (value == null) return null;
        double norm = Math.hypot(value[0], value[1]);
        if (!Double.isFinite(norm) || norm < 1e-9) return null;
        return new double[]{value[0] / norm, value[1] / norm};
    }

    /** The sharp orthogonal port route (PRD F-38), the same algorithm as `boardModel.ts`. */
    private static List<double[]> portOrthogonalPoints(double x1, double y1, double x2, double y2,
                                                       double[] fromDirRaw, double[] toDirRaw) {
        double chord = Math.hypot(x2 - x1, y2 - y1);
        double[] fallback = chord > 1e-9 ? new double[]{(x2 - x1) / chord, (y2 - y1) / chord} : new double[]{1, 0};
        double[] fromFallback = normalizeDir(fromDirRaw);
        double[] toFallback = normalizeDir(toDirRaw);
        double[] f = fromFallback != null ? fromFallback : fallback;
        double[] t = toFallback != null ? toFallback : fallback;
        double stub = chord > 1e-6 ? Math.min(PORT_STUB, chord / 2) : 0;
        double p1x = x1 + f[0] * stub, p1y = y1 + f[1] * stub;
        double p2x = x2 + t[0] * stub, p2y = y2 + t[1] * stub;
        List<double[]> route = new ArrayList<>();
        route.add(new double[]{x1, y1});
        route.add(new double[]{p1x, p1y});
        java.util.function.Consumer<double[]> add = p -> {
            double[] last = route.get(route.size() - 1);
            if (Math.hypot(last[0] - p[0], last[1] - p[1]) > 1e-6) route.add(p);
        };
        boolean fh = Math.abs(f[0]) >= Math.abs(f[1]);
        boolean th = Math.abs(t[0]) >= Math.abs(t[1]);
        if (fh && th) {
            int sxFrom = f[0] >= 0 ? 1 : -1;
            int arrive = t[0] <= 0 ? 1 : -1;
            if (sxFrom > 0 && arrive > 0) {
                if (p1x <= p2x) {
                    double mid = (p1x + p2x) / 2;
                    add.accept(new double[]{mid, p1y});
                    add.accept(new double[]{mid, p2y});
                } else {
                    double x = Math.max(p1x, p2x) + stub;
                    add.accept(new double[]{x, p1y});
                    add.accept(new double[]{x, p2y});
                }
            } else if (sxFrom < 0 && arrive < 0) {
                if (p1x >= p2x) {
                    double mid = (p1x + p2x) / 2;
                    add.accept(new double[]{mid, p1y});
                    add.accept(new double[]{mid, p2y});
                } else {
                    double x = Math.min(p1x, p2x) - stub;
                    add.accept(new double[]{x, p1y});
                    add.accept(new double[]{x, p2y});
                }
            } else if (sxFrom > 0) {
                double x = Math.max(p1x, p2x);
                add.accept(new double[]{x, p1y});
                add.accept(new double[]{x, p2y});
            } else {
                double x = Math.min(p1x, p2x);
                add.accept(new double[]{x, p1y});
                add.accept(new double[]{x, p2y});
            }
            add.accept(new double[]{p2x, p2y});
        } else if (!fh && !th) {
            int syFrom = f[1] >= 0 ? 1 : -1;
            int arrive = t[1] <= 0 ? 1 : -1;
            if (syFrom > 0 && arrive > 0) {
                if (p1y <= p2y) {
                    double mid = (p1y + p2y) / 2;
                    add.accept(new double[]{p1x, mid});
                    add.accept(new double[]{p2x, mid});
                } else {
                    double y = Math.max(p1y, p2y) + stub;
                    add.accept(new double[]{p1x, y});
                    add.accept(new double[]{p2x, y});
                }
            } else if (syFrom < 0 && arrive < 0) {
                if (p1y >= p2y) {
                    double mid = (p1y + p2y) / 2;
                    add.accept(new double[]{p1x, mid});
                    add.accept(new double[]{p2x, mid});
                } else {
                    double y = Math.min(p1y, p2y) - stub;
                    add.accept(new double[]{p1x, y});
                    add.accept(new double[]{p2x, y});
                }
            } else if (syFrom > 0) {
                double y = Math.max(p1y, p2y);
                add.accept(new double[]{p1x, y});
                add.accept(new double[]{p2x, y});
            } else {
                double y = Math.min(p1y, p2y);
                add.accept(new double[]{p1x, y});
                add.accept(new double[]{p2x, y});
            }
            add.accept(new double[]{p2x, p2y});
        } else if (fh) {
            int sxFrom = f[0] >= 0 ? 1 : -1;
            if ((p2x - p1x) * sxFrom >= 0) add.accept(new double[]{p2x, p1y});
            else add.accept(new double[]{p1x, p2y});
            add.accept(new double[]{p2x, p2y});
        } else {
            int syFrom = f[1] >= 0 ? 1 : -1;
            if ((p2y - p1y) * syFrom >= 0) add.accept(new double[]{p1x, p2y});
            else add.accept(new double[]{p2x, p1y});
            add.accept(new double[]{p2x, p2y});
        }
        add.accept(new double[]{x2, y2});
        return simplifyPortRoute(route);
    }

    private static List<double[]> simplifyPortRoute(List<double[]> points) {
        List<double[]> out = new ArrayList<>();
        for (double[] point : points) {
            if (!out.isEmpty()) {
                double[] last = out.get(out.size() - 1);
                if (Math.hypot(last[0] - point[0], last[1] - point[1]) < 1e-6) continue;
            }
            out.add(new double[]{point[0], point[1]});
        }
        for (int index = 1; index < out.size() - 1; ) {
            double[] a = out.get(index - 1), b = out.get(index), c = out.get(index + 1);
            double cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
            double dot = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]);
            if (Math.abs(cross) < 1e-6 && dot >= 0) out.remove(index);
            else index++;
        }
        return out;
    }

    /** The smooth polyline: the corners of the orthogonal route rounded (PRD F-34/F-38). */
    private static List<double[]> roundPortCorners(List<double[]> points) {
        return roundPortCorners(points, PORT_ROUND_RADIUS);
    }

    private static List<double[]> roundPortCorners(List<double[]> points, double radius) {
        if (points.size() <= 2) {
            List<double[]> copy = new ArrayList<>();
            for (double[] p : points) copy.add(new double[]{p[0], p[1]});
            return copy;
        }
        List<double[]> result = new ArrayList<>();
        result.add(new double[]{points.get(0)[0], points.get(0)[1]});
        for (int index = 1; index < points.size() - 1; index++) {
            double[] a = points.get(index - 1), b = points.get(index), c = points.get(index + 1);
            double d1 = Math.hypot(b[0] - a[0], b[1] - a[1]);
            double d2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
            double r = Math.min(Math.min(radius, d1 / 2), d2 / 2);
            if (r < 1e-3 || d1 < 1e-9 || d2 < 1e-9) {
                double[] last = result.get(result.size() - 1);
                if (Math.hypot(last[0] - b[0], last[1] - b[1]) > 1e-6) result.add(new double[]{b[0], b[1]});
                continue;
            }
            double sx = b[0] + (a[0] - b[0]) * r / d1, sy = b[1] + (a[1] - b[1]) * r / d1;
            double ex = b[0] + (c[0] - b[0]) * r / d2, ey = b[1] + (c[1] - b[1]) * r / d2;
            for (int step = 0; step <= PORT_ROUND_STEPS; step++) {
                double t = step / (double) PORT_ROUND_STEPS, rest = 1 - t;
                double[] p = new double[]{
                        rest * rest * sx + 2 * rest * t * b[0] + t * t * ex,
                        rest * rest * sy + 2 * rest * t * b[1] + t * t * ey};
                double[] last = result.get(result.size() - 1);
                if (Math.hypot(last[0] - p[0], last[1] - p[1]) > 1e-6) result.add(p);
            }
        }
        double[] lastPoint = points.get(points.size() - 1);
        double[] tail = result.get(result.size() - 1);
        if (Math.hypot(tail[0] - lastPoint[0], tail[1] - lastPoint[1]) > 1e-6) {
            result.add(new double[]{lastPoint[0], lastPoint[1]});
        }
        return result;
    }

    private static double[][] portRoutePoints(String shape, double x1, double y1, double x2, double y2,
                                              double[] fromDir, double[] toDir) {
        double chordLen = Math.hypot(x2 - x1, y2 - y1);
        double[] chord = chordLen > 1e-9 ? new double[]{(x2 - x1) / chordLen, (y2 - y1) / chordLen} : new double[]{1, 0};
        double[] f = normalizeDir(fromDir) != null ? normalizeDir(fromDir) : chord;
        double[] t = normalizeDir(toDir) != null ? normalizeDir(toDir) : chord;
        if ("rightAngle".equals(shape)) {
            List<double[]> route = portOrthogonalPoints(x1, y1, x2, y2, f, t);
            return route.toArray(new double[0][]);
        }
        if ("polyline".equals(shape)) {
            List<double[]> route = roundPortCorners(portOrthogonalPoints(x1, y1, x2, y2, f, t));
            return route.toArray(new double[0][]);
        }
        double handle = Math.max(PORT_CURVE_MIN_HANDLE, chordLen * 0.45);
        double c1x = x1 + f[0] * handle, c1y = y1 + f[1] * handle;
        double c2x = x2 + t[0] * handle, c2y = y2 + t[1] * handle;
        double[][] points = new double[BEZIER_STEPS + 1][];
        for (int step = 0; step <= BEZIER_STEPS; step++) {
            double u = step / (double) BEZIER_STEPS, rest = 1 - u;
            points[step] = new double[]{
                    rest * rest * rest * x1 + 3 * rest * rest * u * c1x + 3 * rest * u * u * c2x + u * u * u * x2,
                    rest * rest * rest * y1 + 3 * rest * rest * u * c1y + 3 * rest * u * u * c2y + u * u * u * y2};
        }
        return points;
    }

    /** The corner of an elbow or a curve: the one the user moved, or the automatic one. */
    private static double[] bendOf(double x1, double y1, double x2, double y2, Map<?, ?> style, Map<?, ?> data) {
        double[] bend = point(data.get("bend"));
        if (bend != null) return bend;
        double dx = Math.abs(x2 - x1);
        double dy = Math.abs(y2 - y1);
        return dx >= dy ? new double[]{(x1 + x2) / 2, y1} : new double[]{x1, (y1 + y2) / 2};
    }

    /** The triangle of an arrowhead: the tip on the end of the line, the base behind it. */
    private static void arrowHead(Graphics2D g, double ax, double ay, double dx, double dy, Color color) {
        double norm = Math.hypot(dx, dy);
        if (norm == 0) return;
        double length = ARROW_LENGTH;
        double width = ARROW_WIDTH;
        double ux = dx / norm;
        double uy = dy / norm;
        double baseX = ax - ux * length;
        double baseY = ay - uy * length;
        double px = -uy * width / 2;
        double py = ux * width / 2;
        Path2D.Double head = new Path2D.Double();
        head.moveTo(ax, ay);
        head.lineTo(baseX + px, baseY + py);
        head.lineTo(baseX - px, baseY - py);
        head.closePath();
        g.setColor(color);
        g.fill(head);
    }

    /** A point stored as `{x, y}`; `null` when it is missing or malformed. */
    private static double[] point(Object raw) {
        if (!(raw instanceof Map<?, ?> map)) return null;
        Object x = map.get("x");
        Object y = map.get("y");
        if (!(x instanceof Number nx) || !(y instanceof Number ny)) return null;
        return new double[]{nx.doubleValue(), ny.doubleValue()};
    }

    /** A connection end names a row; a negative client id is one the canvas has not stored. */
    private static int edge(Object raw) {
        return raw instanceof Number n ? n.intValue() : Integer.MIN_VALUE;
    }

    /** The border line style of a shape / note (PRD F-24): none / solid / dashed / dotted. */
    private static String borderStyleOf(Map<?, ?> style) {
        Object raw = style.get("strokeStyle");
        if ("none".equals(raw)) return "none";
        if (isNoColor(style.get("stroke"))) return "none";
        return "dashed".equals(raw) || "dotted".equals(raw) ? String.valueOf(raw) : "solid";
    }

    private static java.awt.Stroke borderStroke(double width, String borderStyle) {
        float lineWidth = (float) Math.max(1, width);
        if ("dashed".equals(borderStyle)) {
            return new BasicStroke(lineWidth, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND, 10f, new float[]{8f, 6f}, 0f);
        }
        if ("dotted".equals(borderStyle)) {
            return new BasicStroke(lineWidth, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND, 10f, new float[]{2f, 4f}, 0f);
        }
        return new BasicStroke(lineWidth, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND);
    }

    private static boolean isNoColor(Object raw) {
        if (!(raw instanceof String text)) return raw == null;
        String clean = text.trim();
        return clean.isEmpty() || "none".equals(clean) || "transparent".equals(clean);
    }

    /** The font size of an automatic note: scales with its box from the 170×150 default (14). */
    private static double stickyAutoFontSize(double width, double height) {
        double w = width > 0 ? width : 170;
        double h = height > 0 ? height : 150;
        double factor = Math.min(w / 170.0, h / 150.0);
        return Math.max(8, Math.round(14 * factor * 100.0) / 100.0);
    }

    private static Color color(Object raw, Color fallback) {
        if (!(raw instanceof String text) || text.isBlank() || "none".equals(text) || "transparent".equals(text)) return fallback;
        try {
            return Color.decode(text.startsWith("#") ? text : "#" + text);
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    private static double num(Object raw) {
        return raw instanceof Number n ? n.doubleValue() : 0;
    }

    /**
     * The two ends of a drawn line: the ones it stores (offsets from its own origin), or
     * the corners of its frame for a line that was made before the ends were stored.
     */
    private static double[][] lineEnds(Map<String, Object> node, double x, double y, double w, double h) {
        Object data = node.get("data");
        if (data instanceof Map<?, ?> map && map.get("ends") instanceof List<?> list && list.size() == 2) {
            double[][] ends = new double[2][2];
            for (int index = 0; index < 2; index++) {
                Object end = list.get(index);
                if (!(end instanceof Map<?, ?> point)) return corners(x, y, w, h);
                ends[index][0] = x + num(point.get("x"));
                ends[index][1] = y + num(point.get("y"));
            }
            return ends;
        }
        return corners(x, y, w, h);
    }

    /** The corners of the frame of a line: the line was the diagonal of its frame. */
    private static double[][] corners(double x, double y, double w, double h) {
        return new double[][]{{x, y}, {x + w, y + h}};
    }
}
