package com.zhixu.kb.board;

import javax.imageio.ImageIO;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Server-side section export checks (PRD board-section-and-exit-view F-15 / AC-15):
 * backgrounds with fill opacity, accent border, no-fill dashed border, opaque title capsules,
 * empty sections, long titles clipped at 320px and the export bounding box including the
 * capsules. The sample board mirrors `src/test/board-section-export-fixture.ts`, so the
 * browser check can compare the front-end PNG with the image written here pixel for pixel.
 *
 * Plain POJO (no JUnit dependency), like BoardSectionTest. No database is needed; the image
 * is written to target/test-output/section-export/backend.png for the cross-end check.
 */
public final class BoardSectionExportTest {
    static final String SAMPLE_CAPTURE_TITLE_A = "流程 A 主分区";
    static final String SAMPLE_CAPTURE_TITLE_B = "空分区";
    static final String SAMPLE_CAPTURE_TITLE_C =
            "这是一个非常非常长的分区标题用于验证标题胶囊在三百二十像素处被截断且导出包围盒包含完整标题胶囊";
    private static int checks = 0;

    private static void check(String name, boolean condition) {
        checks += 1;
        if (!condition) throw new AssertionError("FAILED: " + name);
        System.out.println("ok - " + name);
    }

    private static void checkColor(String name, BufferedImage image, double worldX, double worldY, Color expected) {
        int px = (int) Math.floor((worldX + 24) * 2);
        int py = (int) Math.floor((worldY - 68) * 2);
        check(name + " inside image (" + px + "," + py + ")", px >= 0 && py >= 0 && px < image.getWidth() && py < image.getHeight());
        int rgb = image.getRGB(px, py);
        int r = (rgb >> 16) & 0xff, g = (rgb >> 8) & 0xff, b = rgb & 0xff;
        int delta = Math.max(Math.abs(r - expected.getRed()),
                Math.max(Math.abs(g - expected.getGreen()), Math.abs(b - expected.getBlue())));
        check(name + " expected " + expected.getRed() + "," + expected.getGreen() + "," + expected.getBlue()
                + " got " + r + "," + g + "," + b + " (Δ=" + delta + ")", delta <= 8);
    }

    private static Map<String, Object> section(int id, double x, double y, double w, double h, int zIndex,
                                               String title, String fillColor, double fillOpacity) {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("title", title);
        data.put("fillColor", fillColor);
        data.put("fillOpacity", fillOpacity);
        return node(id, null, "section", "section", x, y, w, h, zIndex, Map.of(), data);
    }

    private static Map<String, Object> node(int id, Integer parentId, String type, String subtype,
                                            double x, double y, double w, double h, int zIndex,
                                            Map<String, Object> style, Map<String, Object> data) {
        Map<String, Object> node = new LinkedHashMap<>();
        node.put("id", id);
        node.put("parentId", parentId);
        node.put("type", type);
        node.put("subtype", subtype);
        node.put("x", x);
        node.put("y", y);
        node.put("width", w);
        node.put("height", h);
        node.put("rotation", 0);
        node.put("zIndex", zIndex);
        node.put("text", "");
        node.put("style", style);
        node.put("data", data);
        return node;
    }

    /** The sample of AC-15: a 50% section with a child, an empty no-fill section, a long-title empty section. */
    static List<Map<String, Object>> sampleBoard() {
        List<Map<String, Object>> nodes = new ArrayList<>();
        nodes.add(section(1, 0, 120, 420, 280, 10, SAMPLE_CAPTURE_TITLE_A, "#f1f9f2", 0.5));
        Map<String, Object> childStyle = new LinkedHashMap<>();
        childStyle.put("fill", "#333333");
        childStyle.put("stroke", "#000000");
        childStyle.put("strokeWidth", 2);
        childStyle.put("opacity", 1);
        nodes.add(node(2, 1, "shape", "rect", 80, 200, 140, 80, 11, childStyle, Map.of()));
        nodes.add(section(12, 500, 120, 280, 200, 12, SAMPLE_CAPTURE_TITLE_B, null, 1));
        nodes.add(section(13, 0, 520, 300, 140, 13, SAMPLE_CAPTURE_TITLE_C, "#f3f5fc", 1));
        return nodes;
    }

    public void testSectionExport() throws Exception {
        main(new String[0]);
    }

    public static void main(String[] args) throws Exception {
        // The visual constants of PRD §5.1 shared with web/src/board/boardSection.ts.
        check("section corner radius 4", BoardExportController.SECTION_CORNER_RADIUS == 4);
        check("section border width 1", BoardExportController.SECTION_BORDER_WIDTH == 1);
        check("capsule height 24", BoardExportController.SECTION_CAPSULE_HEIGHT == 24);
        check("capsule font size 12", BoardExportController.SECTION_CAPSULE_FONT_SIZE == 12);
        check("capsule padding x 8", BoardExportController.SECTION_CAPSULE_PADDING_X == 8);
        check("capsule radius 4", BoardExportController.SECTION_CAPSULE_RADIUS == 4);
        check("capsule gap 4", BoardExportController.SECTION_CAPSULE_GAP == 4);
        check("capsule max width 320", BoardExportController.SECTION_CAPSULE_MAX_WIDTH == 320);
        check("default fill #f3f5fc", "#f3f5fc".equals(BoardExportController.SECTION_DEFAULT_FILL));
        check("default accent #3370ff", "#3370ff".equals(BoardExportController.SECTION_DEFAULT_ACCENT));
        check("no-fill border #8f959e", "#8f959e".equals(BoardExportController.SECTION_NO_FILL_BORDER));
        check("no-fill capsule #646a73", "#646a73".equals(BoardExportController.SECTION_NO_FILL_CAPSULE));
        check("eight colours of §5.1", BoardExportController.SECTION_COLORS.length == 8
                && Arrays.equals(BoardExportController.SECTION_COLORS[3], new String[]{"#f3f5fc", "#3370ff"})
                && Arrays.equals(BoardExportController.SECTION_COLORS[4], new String[]{"#f1f9f2", "#2ea121"}));

        List<Map<String, Object>> nodes = sampleBoard();
        byte[] png = BoardExportController.render(nodes);
        check("render returns a PNG", png != null && png.length > 1000);
        if (png == null) throw new AssertionError("FAILED: no image");
        BufferedImage image = ImageIO.read(new ByteArrayInputStream(png));
        String outPath = System.getProperty("section.export.png", "target/test-output/section-export/backend.png");
        Path out = Paths.get(outPath);
        Files.createDirectories(out.getParent());
        Files.write(out, png);
        check("image size includes the padding and the capsules (1656×1232)",
                image.getWidth() == 1656 && image.getHeight() == 1232);

        // Section A: green fill at 50% over white; capsule opaque #2ea121; child above the fill.
        Color halfGreen = new Color(248, 252, 248);
        checkColor("A background 50% point 1", image, 40, 160, halfGreen);
        checkColor("A background 50% point 2", image, 380, 360, halfGreen);
        checkColor("A capsule point 1", image, 48, 94.5, new Color(0x2e, 0xa1, 0x21));
        checkColor("A capsule point 2", image, 48, 113.5, new Color(0x2e, 0xa1, 0x21));
        checkColor("A child rect above section background", image, 150, 240, new Color(0x33, 0x33, 0x33));

        // Section B: no fill (white paper) with dashed #8f959e border and #646a73 capsule.
        checkColor("B no-fill background point 1", image, 560, 200, Color.WHITE);
        checkColor("B no-fill background point 2", image, 700, 280, Color.WHITE);
        checkColor("B no-fill capsule point 1", image, 526, 94.5, new Color(0x64, 0x6a, 0x73));
        checkColor("B no-fill capsule point 2", image, 526, 113.5, new Color(0x64, 0x6a, 0x73));
        int borderPixels = 0, gapPixels = 0;
        int topBorderRow = (int) Math.floor((120 - 68) * 2);
        for (int row = topBorderRow - 1; row <= topBorderRow + 1; row++) {
            for (int px = (int) Math.floor((500 + 24) * 2) + 20; px < (int) Math.floor((780 + 24) * 2) - 20; px++) {
                int rgb = image.getRGB(px, row);
                int r = (rgb >> 16) & 0xff, g = (rgb >> 8) & 0xff, b = rgb & 0xff;
                if (Math.abs(r - 0x8f) <= 40 && Math.abs(g - 0x95) <= 40 && Math.abs(b - 0x9e) <= 40) borderPixels++;
                if (row == topBorderRow && r >= 245 && g >= 245 && b >= 245) gapPixels++;
            }
        }
        check("B no-fill border is dashed #8f959e (border px=" + borderPixels + ", gap px=" + gapPixels + ")",
                borderPixels > 20 && gapPixels > 20);

        // Section C: default blue, empty, long title clipped to a 320px capsule (wider than the rect).
        checkColor("C background point 1", image, 40, 560, new Color(0xf3, 0xf5, 0xfc));
        checkColor("C background point 2", image, 260, 640, new Color(0xf3, 0xf5, 0xfc));
        checkColor("C capsule point 1", image, 12, 494.5, new Color(0x33, 0x70, 0xff));
        checkColor("C capsule point 2 beyond rect width", image, 308, 494.5, new Color(0x33, 0x70, 0xff));
        checkColor("C capsule is inside the image (not clipped at the top)", image, 160, 490, Color.WHITE);

        // An empty section alone still draws (bounds include its rect and capsule).
        List<Map<String, Object>> emptyOnly = List.of(section(21, 0, 120, 200, 120, 1, "空分区", null, 1));
        byte[] emptyPng = BoardExportController.render(emptyOnly);
        check("a board with only an empty section exports", emptyPng != null);
        if (emptyPng != null) {
            BufferedImage emptyImage = ImageIO.read(new ByteArrayInputStream(emptyPng));
            // width = ceil(200+48)*2, height = ceil(120+28+48)*2
            check("empty section bounds include the 28px capsule",
                    emptyImage.getWidth() == 496 && emptyImage.getHeight() == 392);
            checkColor("empty section capsule drawn", emptyImage, 26, 94.5, new Color(0x64, 0x6a, 0x73));
        }

        System.out.println("BoardSectionExportTest: " + checks + " checks passed; wrote " + out.toAbsolutePath());
    }
}
