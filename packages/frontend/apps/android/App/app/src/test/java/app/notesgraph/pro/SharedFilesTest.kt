package app.notesgraph.pro

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SharedFilesTest {
    @Test
    fun takesAWhatsAppExportTxtOrZip() {
        assertTrue(SharedFiles.isFileShare("android.intent.action.SEND", "text/plain", true))
        assertTrue(SharedFiles.isFileShare("android.intent.action.SEND", "application/zip", true))
        assertTrue(
            SharedFiles.isFileShare("android.intent.action.SEND", "application/x-zip-compressed", true)
        )
        assertTrue(
            SharedFiles.isFileShare("android.intent.action.SEND", "text/plain; charset=utf-8", true)
        )
    }

    @Test
    fun leavesSharedTextAndImagesToTheirShares() {
        // text with no file stays a text share
        assertFalse(SharedFiles.isFileShare("android.intent.action.SEND", "text/plain", false))
        assertFalse(SharedFiles.isFileShare("android.intent.action.SEND", "image/jpeg", true))
        assertFalse(SharedFiles.isFileShare("android.intent.action.VIEW", "application/zip", true))
        assertFalse(SharedFiles.isFileShare("android.intent.action.SEND", null, true))
    }

    @Test
    fun keepsTheFilesExtension() {
        assertEquals("zip", SharedFiles.extension("WhatsApp Chat with Mom.zip"))
        assertEquals("txt", SharedFiles.extension("WhatsApp Chat with Mom.TXT"))
        assertEquals("bin", SharedFiles.extension("export"))
    }

    @Test
    fun namesAnUnnamedFileAfterTheShare() {
        assertEquals(
            "WhatsApp Chat with Mom.zip",
            SharedFiles.fallbackName("WhatsApp Chat with Mom", "application/zip")
        )
        assertEquals("shared.txt", SharedFiles.fallbackName(null, "text/plain"))
    }
}
