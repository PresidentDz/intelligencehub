package com.zhixu.kb.page;

import java.security.SecureRandom;

/**
 * Opaque, URL-safe page identifiers. They are random and carry no sequence information, so
 * article URLs never expose the auto-increment primary key (see Feishu-style wiki links).
 */
public final class PublicId {
    /** 22 base-62 characters ≈ 131 bits, and always contains at least one letter. */
    private static final char[] ALPHABET =
            "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz".toCharArray();
    private static final int LENGTH = 22;
    private static final SecureRandom RANDOM = new SecureRandom();

    private PublicId() {
    }

    public static String generate() {
        StringBuilder token = new StringBuilder(LENGTH);
        boolean hasLetter = false;
        while (!hasLetter) {
            token.setLength(0);
            for (int i = 0; i < LENGTH; i++) {
                char c = ALPHABET[RANDOM.nextInt(ALPHABET.length)];
                hasLetter |= Character.isLetter(c);
                token.append(c);
            }
        }
        return token.toString();
    }

    /** Numeric legacy keys stay routable, but generated tokens are never all digits. */
    public static boolean isNumeric(String value) {
        return value.matches("\\d{1,10}");
    }
}
