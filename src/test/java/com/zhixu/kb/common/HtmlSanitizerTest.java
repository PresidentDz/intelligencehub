package com.zhixu.kb.common;

import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.jsoup.select.Elements;

/**
 * Checks for HtmlSanitizer's table cell attribute whitelist (PRD AC-01/AC-08).
 *
 * The project has no JUnit dependency; Maven Surefire's JUnit 3 provider also runs plain
 * POJO classes with `public void test*()` methods, so `mvn test -Dtest=HtmlSanitizerTest`
 * executes these methods directly. `main` keeps the same checks runnable without Maven
 * (`sh src/test/run-java-tests.sh`).
 */
public final class HtmlSanitizerTest {
    private static int checks = 0;

    public static void main(String[] args) {
        HtmlSanitizerTest test = new HtmlSanitizerTest();
        test.testAc01CellStyleWhitelist();
        test.testValidPaletteColorsAreKeptAndNormalized();
        test.testInvalidValuesAreRemovedWithoutLosingContent();
        test.testDangerousMarkupStaysRemoved();
        test.testLegacyTableAttributesSurvive();
        test.testTextToneMarkWhitelist();
        test.testBlockIndentWhitelistAndBounds();
        System.out.println("ok HtmlSanitizerTest (" + checks + " assertions)");
    }

    /** AC-01: the exact example from the PRD. */
    public void testAc01CellStyleWhitelist() {
        String input = "<table><tbody><tr>"
                + "<td data-bg-color=\"#fde2e2\" data-text-align=\"center\" data-valign=\"middle\" style=\"color:red\">x</td>"
                + "<td data-bg-color=\"javascript:alert(1)\" data-text-align=\"evil\" data-valign=\"center\" onclick=\"alert(1)\">y</td>"
                + "</tr></tbody></table><script>alert(1)</script>";
        String cleaned = HtmlSanitizer.clean(input);
        Document doc = Jsoup.parseBodyFragment(cleaned);
        Element first = doc.selectFirst("td");
        Element second = doc.select("td").get(1);

        assertNotNull("first cell", first);
        assertEqual("#fde2e2", first.attr("data-bg-color"), "valid bg color kept");
        assertEqual("center", first.attr("data-text-align"), "valid text-align kept");
        assertEqual("middle", first.attr("data-valign"), "valid valign kept");
        assertTrue(!first.hasAttr("style"), "inline style stripped from first cell");
        assertEqual("x", first.text(), "first cell content kept");

        assertNotNull("second cell", second);
        assertTrue(!second.hasAttr("data-bg-color"), "invalid bg color removed");
        assertTrue(!second.hasAttr("data-text-align"), "invalid text-align removed");
        assertTrue(!second.hasAttr("data-valign"), "invalid valign (center is not a valign) removed");
        assertTrue(!second.hasAttr("onclick"), "onclick removed");
        assertEqual("y", second.text(), "second cell content kept");
        assertTrue(!cleaned.contains("<script"), "script tag removed");
        assertTrue(!cleaned.contains("javascript:"), "javascript: value removed");
        assertTrue(!cleaned.contains("alert(1)"), "script payload removed");
    }

    public void testValidPaletteColorsAreKeptAndNormalized() {
        String[] palette = {
                "#fff2cc", "#d9ead3", "#cfe2f3",
                "#ffffff", "rgba(239,240,241,.6)", "#fde2e2", "#feead2", "#ffffcc", "#d9f5d6", "#e1eaff", "#ece2fe",
                "rgba(222,224,227,.7)", "rgba(187,191,196,.5)", "#fbbfbc", "#fed4a4", "#fffca3", "#b7edb1", "#bacefd",
                "#cdb2fa"
        };
        for (String color : palette) {
            String cleaned = HtmlSanitizer.clean("<table><tr><td data-bg-color=\"" + color + "\">x</td></tr></table>");
            Element cell = Jsoup.parseBodyFragment(cleaned).selectFirst("td");
            assertEqual(color, cell.attr("data-bg-color"), "palette color kept: " + color);
        }
        // Uppercase hex is normalised to lowercase; rgba whitespace / 0.6 are canonicalised.
        assertEqual("#fde2e2",
                cellAttr("data-bg-color", "#FDE2E2"), "uppercase hex normalised");
        assertEqual("rgba(239,240,241,.6)",
                cellAttr("data-bg-color", "rgba(239, 240, 241, 0.6)"), "rgba normalised");
        // Alignment values are kept for every legal value.
        for (String align : new String[] {"left", "center", "right"}) {
            assertEqual(align, cellAttr("data-text-align", align), "text-align kept: " + align);
        }
        for (String valign : new String[] {"top", "middle", "bottom"}) {
            assertEqual(valign, cellAttr("data-valign", valign), "valign kept: " + valign);
        }
        // th and td share the same whitelist.
        String header = HtmlSanitizer.clean(
                "<table><thead><tr><th data-bg-color=\"#fde2e2\" data-text-align=\"left\" data-valign=\"bottom\">h</th></tr></thead></table>");
        Element th = Jsoup.parseBodyFragment(header).selectFirst("th");
        assertEqual("#fde2e2", th.attr("data-bg-color"), "th bg color kept");
        assertEqual("left", th.attr("data-text-align"), "th text-align kept");
        assertEqual("bottom", th.attr("data-valign"), "th valign kept");
        assertEqual("h", th.text(), "th content kept");
    }

    public void testInvalidValuesAreRemovedWithoutLosingContent() {
        String[] badColors = {"red", "#123456", "#fff", "#FFF2CC00", "url(javascript:alert(1))",
                "expression(alert(1))", "rgba(255,0,0,.5)", "';background:url(x)"};
        for (String color : badColors) {
            String cleaned = HtmlSanitizer.clean("<table><tr><td data-bg-color=\"" + color + "\">content</td></tr></table>");
            Element cell = Jsoup.parseBodyFragment(cleaned).selectFirst("td");
            assertTrue(!cell.hasAttr("data-bg-color"), "invalid bg color removed: " + color);
            assertEqual("content", cell.text(), "content kept after removing bg color: " + color);
        }
        String[] badAligns = {"justify", "start", "CENTER!", "center;color:red", ""};
        for (String align : badAligns) {
            Element cell = Jsoup.parseBodyFragment(HtmlSanitizer.clean(
                    "<table><tr><td data-text-align=\"" + align + "\">content</td></tr></table>")).selectFirst("td");
            assertTrue(!cell.hasAttr("data-text-align"), "invalid text-align removed: " + align);
            assertEqual("content", cell.text(), "content kept after removing text-align");
        }
        String[] badValigns = {"center", "baseline", "middle;x", "TOP!"};
        for (String valign : badValigns) {
            Element cell = Jsoup.parseBodyFragment(HtmlSanitizer.clean(
                    "<table><tr><td data-valign=\"" + valign + "\">content</td></tr></table>")).selectFirst("td");
            assertTrue(!cell.hasAttr("data-valign"), "invalid valign removed: " + valign);
            assertEqual("content", cell.text(), "content kept after removing valign");
        }
        // Invalid attributes on one cell never affect another cell's valid ones.
        String cleaned = HtmlSanitizer.clean("<table><tr>"
                + "<td data-bg-color=\"#nope\" data-valign=\"top\">a</td>"
                + "<td data-bg-color=\"#fff2cc\" data-valign=\"middle\">b</td></tr></table>");
        Document doc = Jsoup.parseBodyFragment(cleaned);
        assertTrue(!doc.select("td").get(0).hasAttr("data-bg-color"), "invalid cell bg removed");
        assertEqual("top", doc.select("td").get(0).attr("data-valign"), "valid valign on same cell kept");
        assertEqual("#fff2cc", doc.select("td").get(1).attr("data-bg-color"), "other cell kept");
        assertEqual("middle", doc.select("td").get(1).attr("data-valign"), "other cell valign kept");
    }

    public void testDangerousMarkupStaysRemoved() {
        String input = "<table><tr>"
                + "<td data-bg-color=\"#fde2e2\" style=\"background:url(javascript:alert(1))\" onmouseover=\"alert(1)\">"
                + "a<img src=\"javascript:alert(1)\"><a href=\"javascript:alert(1)\">link</a></td>"
                + "</tr></table><iframe src=\"https://evil.example\"></iframe><script>steal()</script>";
        String cleaned = HtmlSanitizer.clean(input);
        assertTrue(!cleaned.contains("style="), "style attribute never allowed");
        assertTrue(!cleaned.contains("onmouseover"), "event handler removed");
        assertTrue(!cleaned.contains("<script"), "script removed");
        assertTrue(!cleaned.contains("<iframe"), "iframe removed");
        assertTrue(!cleaned.contains("javascript:"), "javascript protocol removed");
        assertEqual("a", Jsoup.parseBodyFragment(cleaned).selectFirst("td").text().substring(0, 1), "content kept");
    }

    /** F-07: pre-existing table markup keeps loading/saving unchanged. */
    public void testLegacyTableAttributesSurvive() {
        String input = "<table data-serial=\"true\" data-sticky-header=\"both\" style=\"width: 500px\">"
                + "<thead><tr data-sticky-row=\"true\" height=\"64\">"
                + "<th colspan=\"2\" rowspan=\"1\" colwidth=\"150,100\" data-sticky-column=\"true\" data-bg-color=\"#fff2cc\" data-text-align=\"left\">H</th>"
                + "</tr></thead><tbody><tr><td colwidth=\"150\">A</td><td colwidth=\"100\">B</td></tr></tbody></table>";
        String cleaned = HtmlSanitizer.clean(input);
        Document doc = Jsoup.parseBodyFragment(cleaned);
        Element table = doc.selectFirst("table");
        Element row = doc.selectFirst("tr");
        Element th = doc.selectFirst("th");
        Element td = doc.selectFirst("td");
        assertEqual("true", table.attr("data-serial"), "data-serial kept");
        assertEqual("both", table.attr("data-sticky-header"), "data-sticky-header kept");
        assertTrue(!table.hasAttr("style"), "table style stripped");
        assertEqual("true", row.attr("data-sticky-row"), "data-sticky-row kept");
        assertEqual("64", row.attr("height"), "row height kept");
        assertEqual("2", th.attr("colspan"), "colspan kept");
        assertEqual("150,100", th.attr("colwidth"), "colwidth kept");
        assertEqual("true", th.attr("data-sticky-column"), "data-sticky-column kept");
        assertEqual("#fff2cc", th.attr("data-bg-color"), "legacy yellow kept");
        assertEqual("left", th.attr("data-text-align"), "legacy text-align kept");
        assertEqual("150", td.attr("colwidth"), "td colwidth kept");
        assertEqual("H", th.text(), "thead header kept");
        assertEqual("A", td.text(), "body cell kept");
        assertTrue(cleaned.contains("<thead>"), "thead kept");
        assertEqual("plain text", HtmlSanitizer.plainText("<p>plain <b>text</b></p>"), "plainText unchanged");
    }

    /** AC-4/AC-5: symbolic text colour / highlight marks survive, arbitrary CSS does not. */
    public void testTextToneMarkWhitelist() {
        String input = "<p>"
                + "<span data-text-color=\"RED\">red</span>"
                + "<span data-text-highlight=\"light-yellow\" style=\"background:url(javascript:alert(1))\">hi</span>"
                + "<span data-text-color=\"expression(alert(1))\" data-text-highlight=\"#ff0000\">plain</span>"
                + "</p>";
        String cleaned = HtmlSanitizer.clean(input);
        Document doc = Jsoup.parseBodyFragment(cleaned);
        Element red = doc.select("span").get(0);
        Element hi = doc.select("span").get(1);
        Element plain = doc.select("span").get(2);
        assertEqual("red", red.attr("data-text-color"), "valid text color normalised");
        assertEqual("light-yellow", hi.attr("data-text-highlight"), "valid highlight kept");
        assertTrue(!hi.hasAttr("style"), "inline CSS never kept on a highlight span");
        assertTrue(!plain.hasAttr("data-text-color"), "invalid text color removed");
        assertTrue(!plain.hasAttr("data-text-highlight"), "arbitrary hex CSS removed from highlight");
        assertEqual("plain", plain.text(), "text content kept when mark removed");
        assertEqual("hi", hi.text(), "highlight text content kept");
        assertTrue(!cleaned.contains("javascript:"), "javascript payload removed");
        assertTrue(!cleaned.contains("expression("), "CSS expression removed");
    }

    /** Block indentation uses data-indent on paragraph/h1-h4, validated after cleaning. */
    public void testBlockIndentWhitelistAndBounds() {
        String input = "<p data-indent=\"2\" style=\"padding-left:999px\" onclick=\"alert(1)\">p</p>"
                + "<h1 data-indent=\"1\">h1</h1>"
                + "<h2 data-indent=\"6\">h2</h2>"
                + "<h3 data-indent=\"03\">h3</h3>"
                + "<h4 data-indent=\" 4 \">h4</h4>"
                + "<p data-indent=\"0\">zero</p>"
                + "<p data-indent=\"7\">seven</p>"
                + "<p data-indent=\"-1\">negative</p>"
                + "<p data-indent=\"2.5\">decimal</p>"
                + "<p data-indent=\"2px\">unit</p>"
                + "<p data-indent=\"abc\">letters</p>"
                + "<div data-indent=\"2\">div</div>";
        String cleaned = HtmlSanitizer.clean(input);
        Document doc = Jsoup.parseBodyFragment(cleaned);
        Elements paragraphs = doc.select("p");
        Elements headings = doc.select("h1, h2, h3, h4");

        assertEqual("2", paragraphs.get(0).attr("data-indent"), "valid p data-indent kept");
        assertTrue(!paragraphs.get(0).hasAttr("style"), "p inline style stripped");
        assertTrue(!paragraphs.get(0).hasAttr("onclick"), "p event handler stripped");
        assertEqual("p", paragraphs.get(0).text(), "p content kept");

        assertEqual("1", headings.get(0).attr("data-indent"), "h1 data-indent kept");
        assertEqual("6", headings.get(1).attr("data-indent"), "h2 max data-indent kept");
        assertEqual("3", headings.get(2).attr("data-indent"), "h3 data-indent canonicalised");
        assertEqual("4", headings.get(3).attr("data-indent"), "h4 trimmed data-indent kept");

        String[] invalid = {"0", "7", "-1", "2.5", "2px", "abc"};
        String[] invalidText = {"zero", "seven", "negative", "decimal", "unit", "letters"};
        for (int i = 0; i < invalid.length; i++) {
            Element paragraph = paragraphs.get(i + 1);
            assertTrue(!paragraph.hasAttr("data-indent"), "invalid data-indent removed: " + invalid[i]);
            assertEqual(invalidText[i], paragraph.text(), "content kept after invalid data-indent: " + invalid[i]);
        }
        assertTrue(!doc.selectFirst("div").hasAttr("data-indent"), "data-indent not allowed on div");
        assertEqual("div", doc.selectFirst("div").text(), "div content kept");
        assertTrue(!cleaned.contains("alert(1)"), "onclick payload removed");
    }

    private static String cellAttr(String name, String value) {
        String cleaned = HtmlSanitizer.clean(
                "<table><tr><td " + name + "=\"" + value + "\">x</td></tr></table>");
        return Jsoup.parseBodyFragment(cleaned).selectFirst("td").attr(name);
    }

    private static void assertTrue(boolean condition, String message) {
        checks++;
        if (!condition) throw new AssertionError(message);
    }

    private static void assertEqual(String expected, String actual, String message) {
        checks++;
        if (!expected.equals(actual)) {
            throw new AssertionError(message + ": expected <" + expected + "> but was <" + actual + ">");
        }
    }

    private static void assertNotNull(String message, Object value) {
        checks++;
        if (value == null) throw new AssertionError(message + ": expected non-null");
    }
}
