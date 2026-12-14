package com.zhixu.kb.board;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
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
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The PNG of a board for the page export (PRD §6.6, EXT-1).
 *
 * <p>A page export is built from the stored HTML, which only has a board placeholder. The
 * client asks here for the drawing of that board and puts it in place of the placeholder. An
 * empty board answers 404: the client shows 「［画板］」 and the rest of the export goes on.
 * The reader role is enough (a page may be exported by whoever may read it), and the board
 * has to belong to the page of the route.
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

    private final BoardService boards;

    public BoardExportController(BoardService boards) {
        this.boards = boards;
    }

    @GetMapping("/pages/{pageId}/boards/{boardId}/export.png")
    ResponseEntity<byte[]> png(@PathVariable int pageId, @PathVariable int boardId, User user) throws IOException {
        BoardService.BoardRef ref = boards.require(boardId, user, Role.reader);
        if (ref.pageId() != pageId) throw ApiException.notFound("画板不存在");
        List<Map<String, Object>> nodes = boards.nodes(boardId);
        byte[] png = render(nodes);
        if (png == null) throw ApiException.notFound("画板还是空的");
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
            double x = num(node.get("x")), y = num(node.get("y"));
            double w = num(node.get("width")), h = num(node.get("height"));
            if ("connector".equals(node.get("type"))) h = Math.max(h, 1);
            minX = Math.min(minX, Math.min(x, x + w));
            minY = Math.min(minY, Math.min(y, y + h));
            maxX = Math.max(maxX, Math.max(x, x + w));
            maxY = Math.max(maxY, Math.max(y, y + h));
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
            // A group's frame is its bottom, under every object (PRD F-10).
            for (Map<String, Object> group : groups) drawGroupFrame(g, group, byId);
            for (Map<String, Object> node : visible) draw(g, node, byId);
        } finally {
            g.dispose();
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(image, "png", out);
        return out.toByteArray();
    }

    private static void draw(Graphics2D g, Map<String, Object> node, Map<Integer, Map<String, Object>> byId) {
        Map<?, ?> style = node.get("style") instanceof Map<?, ?> s ? s : Map.of();
        Color fill = color(style.get("fill"), "shape".equals(node.get("type")) || "sticky".equals(node.get("type"))
                ? ("sticky".equals(node.get("type")) ? new Color(0xFFF3BF) : new Color(0xFFFFFF)) : null);
        Color stroke = color(style.get("stroke"), null);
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
            if (rotation != 0) {
                double cx = x + w / 2;
                double cy = y + h / 2;
                double rad = Math.toRadians(rotation);
                for (double[] end : ends) {
                    double dx = end[0] - cx;
                    double dy = end[1] - cy;
                    end[0] = cx + dx * Math.cos(rad) - dy * Math.sin(rad);
                    end[1] = cy + dx * Math.sin(rad) + dy * Math.cos(rad);
                }
            }
            if (stroke != null) {
                g.setColor(stroke);
                g.setStroke(new BasicStroke((float) Math.max(1, strokeWidth), BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
                g.draw(new Line2D.Double(ends[0][0], ends[0][1], ends[1][0], ends[1][1]));
            }
            return;
        }
        java.awt.Shape shape = switch (subtype) {
            case "ellipse", "circle" -> new Ellipse2D.Double(x, y, w, h);
            case "diamond" -> polygon(new double[]{x + w / 2, x + w, x + w / 2, x},
                    new double[]{y, y + h / 2, y + h, y + h / 2});
            case "triangle" -> polygon(new double[]{x + w / 2, x + w, x}, new double[]{y, y + h, y + h});
            default -> "sticky".equals(type) || "note".equals(subtype) ? new RoundRectangle2D.Double(x, y, w, h, 12, 12)
                    : new Rectangle2D.Double(x, y, w, h);
        };
        if (fill != null) {
            g.setColor(fill);
            g.fill(shape);
        }
        if (stroke != null) {
            g.setColor(stroke);
            g.setStroke(new BasicStroke((float) Math.max(1, strokeWidth)));
            g.draw(shape);
        }
        String text = node.get("text") == null ? "" : String.valueOf(node.get("text"));
        if (!text.isBlank()) {
            double size = style.get("fontSize") instanceof Number n ? n.doubleValue() : ("text".equals(type) ? 16 : 14);
            g.setColor(color(style.get("color"), "text".equals(type) ? Color.BLACK : new Color(0x333333)));
            Font font = new Font(Font.SANS_SERIF, Font.PLAIN, Math.max(1, (int) Math.round(size)));
            g.setFont(font);
            FontMetrics m = g.getFontMetrics();
            double ty = y + m.getAscent() + 6;
            for (String line : text.split("\n", -1)) {
                g.drawString(line, (float) (x + 8), (float) ty);
                ty += m.getHeight();
            }
        }
    }

    /** The box of a group's members (its stored box is only a snapshot), or its own box. */
    private static void drawGroupFrame(Graphics2D g, Map<String, Object> group, Map<Integer, Map<String, Object>> byId) {
        int id = (int) num(group.get("id"));
        double minX = Double.MAX_VALUE, minY = Double.MAX_VALUE;
        double maxX = -Double.MAX_VALUE, maxY = -Double.MAX_VALUE;
        int members = 0;
        for (Map<String, Object> member : byId.values()) {
            if (!group.get("id").equals(member.get("parentId"))) continue;
            double x = num(member.get("x")), y = num(member.get("y"));
            double w = num(member.get("width")), h = num(member.get("height"));
            minX = Math.min(minX, Math.min(x, x + w));
            minY = Math.min(minY, Math.min(y, y + h));
            maxX = Math.max(maxX, Math.max(x, x + w));
            maxY = Math.max(maxY, Math.max(y, y + h));
            members++;
        }
        if (members == 0) {
            minX = num(group.get("x"));
            minY = num(group.get("y"));
            maxX = minX + num(group.get("width"));
            maxY = minY + num(group.get("height"));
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

    /** A line between the ends of the objects its `data` names, else between its own box. */
    private static void drawConnector(Graphics2D g, Map<String, Object> node, Map<Integer, Map<String, Object>> byId, Color color) {
        Map<?, ?> data = node.get("data") instanceof Map<?, ?> d ? d : Map.of();
        double x1, y1, x2, y2;
        double[] start = point(data.get("from"));
        double[] end = point(data.get("to"));
        if (start != null && end != null) {
            x1 = start[0];
            y1 = start[1];
            x2 = end[0];
            y2 = end[1];
        } else {
            Map<String, Object> from = byId.get(edge(data.get("fromNodeId")));
            Map<String, Object> to = byId.get(edge(data.get("toNodeId")));
            if (from != null && to != null) {
                x1 = num(from.get("x")) + num(from.get("width")) / 2;
                y1 = num(from.get("y")) + num(from.get("height")) / 2;
                x2 = num(to.get("x")) + num(to.get("width")) / 2;
                y2 = num(to.get("y")) + num(to.get("height")) / 2;
            } else {
                x1 = num(node.get("x"));
                y1 = num(node.get("y"));
                x2 = x1 + num(node.get("width"));
                y2 = y1 + num(node.get("height"));
            }
        }
        Map<?, ?> style = node.get("style") instanceof Map<?, ?> s ? s : Map.of();
        g.setColor(color);
        float width = (float) Math.max(1, style.get("strokeWidth") instanceof Number n ? n.doubleValue() : 2);
        // A dashed line is drawn with dashes of eight and gaps of six, like the canvas.
        boolean dashed = Boolean.TRUE.equals(style.get("dash"));
        g.setStroke(dashed ? new BasicStroke(width, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND, 10f,
                new float[]{8f, 6f}, 0f) : new BasicStroke(width));
        String arrowStyle = style.get("arrow") == null ? "end" : String.valueOf(style.get("arrow"));
        // The line, its arrowheads and the box they are drawn in share one origin, so the
        // exported line ends exactly at the base of the arrowhead, like on the canvas.
        double[][] points = linePoints(x1, y1, x2, y2, style, data);
        double total = pathLength(points);
        double[] tipTo = points[points.length - 1];
        double[] dirTo = unit(tipTo[0] - points[points.length - 2][0], tipTo[1] - points[points.length - 2][1]);
        double[] baseTo = new double[]{tipTo[0] - dirTo[0] * ARROW_LENGTH, tipTo[1] - dirTo[1] * ARROW_LENGTH};
        double[] tipFrom = points[0];
        double[] dirFrom = unit(tipFrom[0] - points[1][0], tipFrom[1] - points[1][1]);
        double[] baseFrom = new double[]{tipFrom[0] - dirFrom[0] * ARROW_LENGTH, tipFrom[1] - dirFrom[1] * ARROW_LENGTH};
        boolean arrowEnd = "end".equals(arrowStyle) || "both".equals(arrowStyle);
        boolean arrowBoth = "both".equals(arrowStyle);
        // The drawn line stops at the base of its arrowhead; the cut follows the length of
        // the line, so a smooth bend is cut as far as a straight line.
        java.util.List<double[]> stroke = new java.util.ArrayList<>();
        int first = 0;
        int last = points.length - 1;
        if (arrowBoth && total > ARROW_LENGTH * 2) {
            double[] cut = pointAtArc(points, ARROW_LENGTH);
            stroke.add(baseFrom);
            if (Math.hypot(cut[0] - baseFrom[0], cut[1] - baseFrom[1]) > 1e-6) stroke.add(cut);
            first = (int) cut[2];
        }
        if (arrowEnd && total > ARROW_LENGTH) last = (int) pointAtArc(points, total - ARROW_LENGTH)[2];
        for (int index = first; index < last; index++) stroke.add(points[index]);
        if (arrowEnd && total > ARROW_LENGTH) {
            double[] cut = pointAtArc(points, total - ARROW_LENGTH);
            stroke.add(cut);
            if (Math.hypot(cut[0] - baseTo[0], cut[1] - baseTo[1]) > 1e-6) stroke.add(baseTo);
        } else {
            stroke.add(points[points.length - 1]);
        }
        Path2D.Double line = new Path2D.Double();
        line.moveTo(stroke.get(0)[0], stroke.get(0)[1]);
        for (int index = 1; index < stroke.size(); index++) line.lineTo(stroke.get(index)[0], stroke.get(index)[1]);
        g.draw(line);
        if (arrowEnd) arrowHead(g, tipTo[0], tipTo[1], dirTo[0], dirTo[1], color);
        if (arrowBoth) arrowHead(g, tipFrom[0], tipFrom[1], dirFrom[0], dirFrom[1], color);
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
