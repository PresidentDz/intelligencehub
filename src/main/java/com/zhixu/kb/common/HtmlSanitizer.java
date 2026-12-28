package com.zhixu.kb.common;

import java.util.Locale;
import java.util.Set;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.jsoup.safety.Safelist;

/** Whitelist for the HTML produced by the Tiptap block editor. */
public final class HtmlSanitizer {
    private static final String BASE = "http://kb.invalid/";
    private static final Safelist SAFELIST = Safelist.none()
            .addTags("p", "br", "h1", "h2", "h3", "h4", "strong", "b", "em", "i", "u", "s", "del", "mark", "code", "pre",
                    "blockquote", "ul", "ol", "li", "hr", "a", "img", "div", "span",
                    "table", "colgroup", "col", "thead", "tbody", "tr", "th", "td")
            .addAttributes("a", "href", "target", "rel")
            .addAttributes("img", "src", "alt", "title", "width")
            .addAttributes("ol", "start")
            .addAttributes("ul", "data-type")
            .addAttributes("p", "data-indent")
            .addAttributes("h1", "data-indent")
            .addAttributes("h2", "data-indent")
            .addAttributes("h3", "data-indent")
            .addAttributes("h4", "data-indent")
            .addAttributes("li", "data-type", "data-checked", "data-task-id", "data-assignee-id", "data-assignee-name",
                    "data-due-at", "data-due-has-time", "data-reminder")
            .addAttributes("code", "class")
            .addAttributes("pre", "class", "data-code-title")
            .addAttributes("div", "data-type", "data-board-id", "data-task-content")
            .addAttributes("span", "data-mention-id", "data-mention-name", "data-text-color", "data-text-highlight")
            .addAttributes("table", "data-sticky-header", "data-serial")
            .addAttributes("tr", "height", "data-sticky-row")
            .addAttributes("th", "colspan", "rowspan", "colwidth", "data-sticky-column",
                    "data-bg-color", "data-text-align", "data-valign")
            .addAttributes("td", "colspan", "rowspan", "colwidth", "data-sticky-column",
                    "data-bg-color", "data-text-align", "data-valign")
            .addProtocols("a", "href", "http", "https", "mailto")
            .addProtocols("img", "src", "http", "https")
            .preserveRelativeLinks(true);
    private static final Document.OutputSettings OUTPUT = new Document.OutputSettings().prettyPrint(false);

    /** Allowed cell background palette: legacy 3 colours + Feishu 16 colours (PRD F-01/F-02). */
    private static final Set<String> ALLOWED_BG_COLORS = Set.of(
            "#fff2cc", "#d9ead3", "#cfe2f3",
            "#ffffff", "rgba(239,240,241,.6)", "#fde2e2", "#feead2", "#ffffcc", "#d9f5d6", "#e1eaff", "#ece2fe",
            "rgba(222,224,227,.7)", "rgba(187,191,196,.5)", "#fbbfbc", "#fed4a4", "#fffca3", "#b7edb1", "#bacefd",
            "#cdb2fa");
    private static final Set<String> ALLOWED_TEXT_ALIGNS = Set.of("left", "center", "right");
    private static final Set<String> ALLOWED_VALIGNS = Set.of("top", "middle", "bottom");
    /** Symbolic text colour tokens (must match web/src/editor/textPalette.ts). */
    private static final Set<String> ALLOWED_TEXT_COLORS = Set.of(
            "default", "gray", "red", "orange", "yellow", "green", "blue", "purple");
    /** Symbolic text highlight tokens (16 colours, same palette order as the editor). */
    private static final Set<String> ALLOWED_TEXT_HIGHLIGHTS = Set.of(
            "white", "light-gray", "light-red", "light-orange", "light-yellow", "light-green",
            "light-blue", "light-purple", "dark-gray", "gray-blue", "red", "orange", "yellow",
            "green", "blue", "purple");
    /** Maximum block indentation level; keep in sync with web/src/editor/blockIndent.ts. */
    private static final int MAX_BLOCK_INDENT = 6;

    private HtmlSanitizer() {}

    public static String clean(String html) {
        String cleaned = Jsoup.clean(html == null ? "" : html, BASE, SAFELIST, OUTPUT);
        Document document = Jsoup.parseBodyFragment(cleaned);
        document.outputSettings(OUTPUT);
        sanitizeCellAttributes(document);
        sanitizeBlockIndentAttributes(document);
        return document.body().html();
    }

    /**
     * Jsoup's Safelist can allow attributes but not restrict their values, so table cell
     * style attributes are validated after cleaning. Invalid values (arbitrary CSS, URLs,
     * script, unknown colour names/values) are removed together with the attribute while
     * the cell and its content stay intact.
     */
    private static void sanitizeCellAttributes(Document document) {
        for (Element cell : document.select("th, td")) {
            normalizeAttribute(cell, "data-bg-color", HtmlSanitizer::normalizeBgColor);
            normalizeAttribute(cell, "data-text-align", HtmlSanitizer::normalizeTextAlign);
            normalizeAttribute(cell, "data-valign", HtmlSanitizer::normalizeValign);
        }
        for (Element span : document.select("span")) {
            normalizeAttribute(span, "data-text-color", HtmlSanitizer::normalizeTextColor);
            normalizeAttribute(span, "data-text-highlight", HtmlSanitizer::normalizeTextHighlight);
        }
    }

    /**
     * Validates `data-indent` on paragraph/heading blocks after cleaning. Only integers in
     * 1..MAX survive (written canonically); zero, out-of-range and arbitrary values drop the
     * attribute while the block and its content stay intact.
     */
    private static void sanitizeBlockIndentAttributes(Document document) {
        for (Element block : document.select("p, h1, h2, h3, h4")) {
            normalizeAttribute(block, "data-indent", HtmlSanitizer::normalizeBlockIndent);
        }
    }

    private interface Normalizer {
        String normalize(String value);
    }

    private static void normalizeAttribute(Element element, String name, Normalizer normalizer) {
        if (!element.hasAttr(name)) return;
        String value = normalizer.normalize(element.attr(name));
        if (value == null) element.removeAttr(name);
        else element.attr(name, value);
    }

    /** Canonical lowercase form of an allowed cell background colour, or null. */
    static String normalizeBgColor(String value) {
        if (value == null) return null;
        String candidate = value.trim().toLowerCase(Locale.ROOT);
        if (candidate.isEmpty()) return null;
        if (candidate.startsWith("rgba")) {
            candidate = candidate.replaceAll("\\s+", "").replace(",0.", ",.");
        }
        return ALLOWED_BG_COLORS.contains(candidate) ? candidate : null;
    }

    static String normalizeTextAlign(String value) {
        if (value == null) return null;
        String candidate = value.trim().toLowerCase(Locale.ROOT);
        return ALLOWED_TEXT_ALIGNS.contains(candidate) ? candidate : null;
    }

    static String normalizeValign(String value) {
        if (value == null) return null;
        String candidate = value.trim().toLowerCase(Locale.ROOT);
        return ALLOWED_VALIGNS.contains(candidate) ? candidate : null;
    }

    static String normalizeTextColor(String value) {
        if (value == null) return null;
        String candidate = value.trim().toLowerCase(Locale.ROOT);
        return ALLOWED_TEXT_COLORS.contains(candidate) ? candidate : null;
    }

    static String normalizeTextHighlight(String value) {
        if (value == null) return null;
        String candidate = value.trim().toLowerCase(Locale.ROOT);
        return ALLOWED_TEXT_HIGHLIGHTS.contains(candidate) ? candidate : null;
    }

    static String normalizeBlockIndent(String value) {
        if (value == null) return null;
        String candidate = value.trim();
        if (!candidate.matches("[0-9]+")) return null;
        try {
            int indent = Integer.parseInt(candidate);
            return indent >= 1 && indent <= MAX_BLOCK_INDENT ? String.valueOf(indent) : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    public static String plainText(String html) {
        return Jsoup.parse(html == null ? "" : html).text();
    }
}
