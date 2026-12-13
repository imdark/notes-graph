package app.notesgraph.pro

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SharedImagesTest {
    @Test
    fun takesOneImageOrSeveral() {
        assertTrue(SharedImages.isImageShare("android.intent.action.SEND", "image/jpeg"))
        assertTrue(SharedImages.isImageShare("android.intent.action.SEND_MULTIPLE", "image/*"))
    }

    @Test
    fun leavesTextAndOtherFilesToTheTextShare() {
        assertFalse(SharedImages.isImageShare("android.intent.action.SEND", "text/plain"))
        assertFalse(SharedImages.isImageShare("android.intent.action.SEND_MULTIPLE", "*/*"))
        assertFalse(SharedImages.isImageShare("android.intent.action.VIEW", "image/png"))
        assertFalse(SharedImages.isImageShare("android.intent.action.SEND", null))
    }

    @Test
    fun namesTheCopyAfterItsType() {
        assertEquals("jpg", SharedImages.extension("image/jpeg"))
        assertEquals("png", SharedImages.extension("image/png"))
        assertEquals("svg", SharedImages.extension("image/svg+xml"))
        assertEquals("heic", SharedImages.extension("image/HEIC"))
        assertEquals("img", SharedImages.extension("image/*"))
    }
}
