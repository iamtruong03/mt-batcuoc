package com.labs.cuocnhanh

import java.text.Normalizer

/**
 * Bộ lọc từ khóa cho tin nhắn cuốc xe.
 *
 * Cú pháp luật: mỗi dòng (hoặc ngăn bằng dấu phẩy / chấm phẩy) là một luật.
 * Trong một luật, dùng dấu "+" để yêu cầu TẤT CẢ các cụm cùng xuất hiện.
 *   ví dụ:  "sân bay + 7 chỗ"  -> tin phải có cả "sân bay" và "7 chỗ".
 *
 * So khớp theo nguyên từ (không bắt "sb" bên trong "usb").
 * Từ khóa gõ KHÔNG dấu sẽ khớp cả tin có dấu lẫn không dấu;
 * từ khóa gõ CÓ dấu chỉ khớp đúng dấu đó.
 */
object KeywordEngine {

    enum class Kind { NONE, ACCEPT, SCHEDULED, EXCLUDED }

    data class Result(val kind: Kind, val rule: String = "")

    private val marks = Regex("\\p{Mn}+")
    private val spaces = Regex("\\s+")

    fun parseRules(raw: String): List<List<String>> =
        raw.split('\n', ',', ';')
            .map { rule -> rule.split('+').map { it.trim() }.filter { it.isNotEmpty() } }
            .filter { it.isNotEmpty() }

    private fun accented(s: String): String =
        Normalizer.normalize(s, Normalizer.Form.NFC).lowercase().replace(spaces, " ").trim()

    private fun plain(accented: String): String =
        Normalizer.normalize(accented, Normalizer.Form.NFD).replace(marks, "").replace('đ', 'd')

    private fun hasWord(text: String, term: String): Boolean {
        if (term.isEmpty()) return false
        var from = 0
        while (true) {
            val i = text.indexOf(term, from)
            if (i < 0) return false
            val end = i + term.length
            val leftOk = i == 0 || !text[i - 1].isLetterOrDigit()
            val rightOk = end == text.length || !text[end].isLetterOrDigit()
            if (leftOk && rightOk) return true
            from = i + 1
        }
    }

    private class Text(raw: String) {
        val accented = accented(raw)
        val plain = plain(accented)

        fun has(term: String): Boolean {
            val a = accented(term)
            val p = plain(a)
            return if (p == a) hasWord(plain, p) else hasWord(accented, a)
        }

        fun firstMatch(rules: List<List<String>>): String? =
            rules.firstOrNull { rule -> rule.all { has(it) } }?.joinToString(" + ")
    }

    fun evaluate(message: String, accept: String, scheduled: String, exclude: String): Result {
        val text = Text(message)
        val hit = text.firstMatch(parseRules(scheduled))?.let { Result(Kind.SCHEDULED, it) }
            ?: text.firstMatch(parseRules(accept))?.let { Result(Kind.ACCEPT, it) }
            ?: return Result(Kind.NONE)
        val blocked = text.firstMatch(parseRules(exclude))
        return if (blocked != null) Result(Kind.EXCLUDED, blocked) else hit
    }
}
