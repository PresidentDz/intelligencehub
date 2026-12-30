package com.zhixu.kb.page;

/** PRD §5.5 word and character counting rules. */
public final class DocumentStatisticsTest {
    private static int checks;

    public static void main(String[] args) {
        testWords();
        testCharacters();
        System.out.println("ok DocumentStatisticsTest (" + checks + " assertions)");
    }

    private static void testWords() {
        assertEqual(4, DocumentStatistics.wordCount("知序 KB 2026"), "CJK and two ASCII runs");
        assertEqual(7, DocumentStatistics.wordCount("研发A1测试 42，好！"), "mixed CJK and ASCII words");
        assertEqual(3, DocumentStatistics.wordCount("a_b-c"), "punctuation splits ASCII runs");
        assertEqual(1, DocumentStatistics.wordCount("😀 emoji"), "non-ASCII punctuation and emoji ignored");
        assertEqual(0, DocumentStatistics.wordCount("  \n，！。 "), "whitespace and punctuation only");
        assertEqual(0, DocumentStatistics.wordCount(""), "empty text");
        assertEqual(0, DocumentStatistics.wordCount(null), "null text");
    }

    private static void testCharacters() {
        assertEqual(6, DocumentStatistics.characterCount("知序 😀\nA"), "Unicode code points including space/newline");
        assertEqual(3, DocumentStatistics.characterCount("知序😀"), "surrogate pair counts as one code point");
        assertEqual(0, DocumentStatistics.characterCount(""), "empty text has zero characters");
        assertEqual(0, DocumentStatistics.characterCount(null), "null text has zero characters");
    }

    private static void assertEqual(Object expected, Object actual, String message) {
        checks++;
        if (!java.util.Objects.equals(expected, actual))
            throw new AssertionError(message + ": expected <" + expected + "> but was <" + actual + ">");
    }
}
