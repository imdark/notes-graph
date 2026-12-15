package app.notesgraph.pro.widget

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader

/**
 * The picture behind a journal widget's weather: the sky of that weather,
 * top to bottom, with the sun or the moon and its clouds, fading out at the
 * bottom so the widget's own background shows through and the note starts on
 * it, as the page's band fades into the page.
 *
 * A widget cannot draw, so this is a bitmap its ImageView stretches to the
 * band. It is drawn small: everything in it is soft, and a widget's views
 * may only carry so many bytes.
 */
internal object NoteWidgetSky {
    const val WIDTH = 360
    const val HEIGHT = 128

    /** With a line of what to wear under the weather: that much more sky. */
    const val TALL_HEIGHT = 152

    /** How far above the bottom the fade to the widget begins. */
    private const val FADE = 32

    /** Where each cloud sits: x, y and width as parts of the picture. */
    private val CLOUDS = listOf(
        Triple(0.80f, 0.30f, 0.34f),
        Triple(0.52f, 0.20f, 0.28f),
        Triple(0.96f, 0.52f, 0.30f),
        Triple(0.30f, 0.38f, 0.30f),
        Triple(0.66f, 0.50f, 0.36f),
        Triple(0.10f, 0.22f, 0.26f),
    )

    /** How many of [CLOUDS] a sky with this much cover shows. */
    fun cloudCount(cover: Float): Int = (cover * CLOUDS.size).toInt().coerceIn(0, CLOUDS.size)

    /**
     * [tall] is the same sky with more of it below: the sun and the clouds
     * stay where they are, and the fade starts lower.
     */
    fun draw(sky: NoteWidgetWeather.Sky, day: Boolean, tall: Boolean = false): Bitmap {
        val w = WIDTH.toFloat()
        val height = if (tall) TALL_HEIGHT else HEIGHT
        val full = height.toFloat()
        // What is in the sky is placed by the plain band's height.
        val h = HEIGHT.toFloat()
        val bitmap = Bitmap.createBitmap(WIDTH, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)

        paint.shader = LinearGradient(
            0f, 0f, 0f, full, opaque(sky.top), opaque(sky.bottom), Shader.TileMode.CLAMP
        )
        canvas.drawRect(0f, 0f, w, full, paint)

        // The sun or the moon, as a glow: under heavy cloud it is hardly there.
        val light = if (day) 0xfff3c4 else 0xdfe6ff
        val strength = ((1f - sky.cover) * (if (day) 0.85f else 0.6f) + 0.08f).coerceIn(0f, 1f)
        val cx = w * 0.84f
        val cy = h * 0.26f
        val radius = h * (if (day) 0.62f else 0.4f)
        paint.shader = RadialGradient(
            cx, cy, radius,
            intArrayOf(alpha(light, strength), alpha(light, strength * 0.35f), alpha(light, 0f)),
            floatArrayOf(0f, 0.3f, 1f),
            Shader.TileMode.CLAMP,
        )
        canvas.drawCircle(cx, cy, radius, paint)
        if (sky.cover < 0.6f) {
            paint.shader = null
            paint.color = alpha(if (day) 0xfff8dc else 0xf0f3ff, 0.95f)
            canvas.drawCircle(cx, cy, h * (if (day) 0.11f else 0.09f), paint)
        }

        // Clouds: soft ovals in the sky's own tint.
        val oval = RectF()
        CLOUDS.take(cloudCount(sky.cover)).forEach { (x, y, width) ->
            val cw = w * width
            val ch = cw * 0.34f
            val left = w * x - cw / 2
            val top = h * y - ch / 2
            paint.shader = RadialGradient(
                left + cw / 2, top + ch / 2, cw / 2,
                intArrayOf(alpha(sky.cloud, 0.7f), alpha(sky.cloud, 0.45f), alpha(sky.cloud, 0f)),
                floatArrayOf(0f, 0.55f, 1f),
                Shader.TileMode.CLAMP,
            )
            // The gradient is round; the oval squashes it into a cloud.
            canvas.save()
            canvas.scale(1f, ch / cw, left + cw / 2, top + ch / 2)
            oval.set(left, top + ch / 2 - cw / 2, left + cw, top + ch / 2 + cw / 2)
            canvas.drawOval(oval, paint)
            canvas.restore()
        }

        // A shade at the top, so the white text over the sky reads by day too.
        paint.shader = LinearGradient(
            0f, 0f, 0f, full - FADE * 0.8f,
            intArrayOf(Color.argb(118, 8, 14, 30), Color.argb(92, 8, 14, 30), Color.argb(0, 8, 14, 30)),
            floatArrayOf(0f, 0.55f, 1f),
            Shader.TileMode.CLAMP,
        )
        canvas.drawRect(0f, 0f, w, full, paint)

        // And the fade: what is drawn is kept above it, and let go below.
        paint.shader = LinearGradient(
            0f, full - FADE, 0f, full, Color.BLACK, Color.TRANSPARENT, Shader.TileMode.CLAMP
        )
        paint.xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_IN)
        canvas.drawRect(0f, 0f, w, full, paint)
        paint.xfermode = null
        return bitmap
    }

    private fun opaque(rgb: Int) = rgb or (0xff shl 24)

    private fun alpha(rgb: Int, amount: Float) =
        (rgb and 0xffffff) or ((amount.coerceIn(0f, 1f) * 255).toInt() shl 24)
}
