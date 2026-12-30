package com.zhixu.kb.page;

/** Document word/character counting rules from PRD §5.5. */
public final class DocumentStatistics {
    private DocumentStatistics() {}

    /** CJK code points count one each; each contiguous ASCII letter/digit run counts one. */
    public static int wordCount(String text) {
        if (text == null || text.isEmpty()) return 0;
        int count = 0;
        boolean asciiRun = false;
        for (int offset = 0; offset < text.length();) {
            int codePoint = text.codePointAt(offset);
            offset += Character.charCount(codePoint);
            if (isCjk(codePoint)) {
                if (asciiRun) {
                    count++;
                    asciiRun = false;
                }
                count++;
            } else if (isAsciiLetterOrDigit(codePoint)) {
                if (!asciiRun) {
                    asciiRun = true;
                }
            } else if (asciiRun) {
                count++;
                asciiRun = false;
            }
        }
        if (asciiRun) count++;
        return count;
    }

    /** Unicode code points, including spaces and line breaks in the stored plain text. */
    public static int characterCount(String text) {
        return text == null ? 0 : text.codePointCount(0, text.length());
    }

    private static boolean isAsciiLetterOrDigit(int codePoint) {
        return (codePoint >= 'a' && codePoint <= 'z')
                || (codePoint >= 'A' && codePoint <= 'Z')
                || (codePoint >= '0' && codePoint <= '9');
    }

    private static boolean isCjk(int codePoint) {
        Character.UnicodeScript script = Character.UnicodeScript.of(codePoint);
        return script == Character.UnicodeScript.HAN
                || script == Character.UnicodeScript.HIRAGANA
                || script == Character.UnicodeScript.KATAKANA
                || script == Character.UnicodeScript.HANGUL;
    }
}
