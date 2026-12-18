package com.labs.cuocnhanh

import com.labs.cuocnhanh.KeywordEngine.Kind
import org.junit.Assert.assertEquals
import org.junit.Test

class KeywordEngineTest {

    private fun kind(msg: String, accept: String = "", scheduled: String = "", exclude: String = "") =
        KeywordEngine.evaluate(msg, accept, scheduled, exclude).kind

    @Test
    fun unaccentedKeywordMatchesAccentedText() {
        assertEquals(Kind.ACCEPT, kind("Cần xe đi Sân Bay ngay", accept = "san bay"))
        assertEquals(Kind.ACCEPT, kind("can xe di san bay", accept = "san bay"))
    }

    @Test
    fun accentedKeywordRequiresAccents() {
        assertEquals(Kind.ACCEPT, kind("Cần xe đi sân bay", accept = "sân bay"))
        assertEquals(Kind.NONE, kind("can xe di san bay", accept = "sân bay"))
    }

    @Test
    fun wholeWordOnly() {
        assertEquals(Kind.NONE, kind("bán usb giá rẻ", accept = "sb"))
        assertEquals(Kind.ACCEPT, kind("đi SB, 7c", accept = "sb"))
    }

    @Test
    fun plusMeansAllTerms() {
        assertEquals(Kind.ACCEPT, kind("sân bay 7 chỗ đi ngay", accept = "san bay + 7 cho"))
        assertEquals(Kind.NONE, kind("sân bay 4 chỗ đi ngay", accept = "san bay + 7 cho"))
    }

    @Test
    fun rulesAreAlternatives() {
        assertEquals(Kind.ACCEPT, kind("cần xe nội bài", accept = "san bay\nnoi bai"))
        assertEquals(Kind.ACCEPT, kind("cần xe nội bài", accept = "san bay, noi bai"))
    }

    @Test
    fun excludeWins() {
        assertEquals(Kind.EXCLUDED, kind("sân bay, đã có xe", accept = "san bay", exclude = "da co xe"))
        assertEquals(Kind.NONE, kind("đã có xe", accept = "san bay", exclude = "da co xe"))
    }

    @Test
    fun scheduledBeforeAccept() {
        assertEquals(Kind.SCHEDULED, kind("5h sáng mai đi sân bay", accept = "san bay", scheduled = "sang mai"))
    }

    @Test
    fun dStrokeHandled() {
        assertEquals(Kind.ACCEPT, kind("Đón khách Hà Đông", accept = "ha dong"))
    }

    @Test
    fun emptyRulesNeverMatch() {
        assertEquals(Kind.NONE, kind("bất kỳ", accept = " , + \n"))
    }
}
