package app.notesgraph.pro.widget

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import androidx.core.content.ContextCompat
import app.notesgraph.pro.R
import app.notesgraph.pro.widget.NoteWidgetWeather.OutfitIcon
import kotlin.math.roundToInt

/**
 * The outfit icons beside what to wear on a journal widget's sky, as the
 * journal page draws them: what to wear, then, set a little apart, what to
 * take. One bitmap, since a widget cannot add views one by one, with a shadow
 * under the white outlines (the page's drop-shadow) so they hold over a pale
 * cloud.
 */
internal object NoteWidgetOutfit {
    /** Icon size and gaps in dp: the page's 20px icons, 2px apart, 8px between groups. */
    private const val ICON = 20
    private const val GAP = 2
    private const val GROUP_GAP = 8

    /** Room around the icons for the shadow, in dp. */
    private const val SHADOW = 2

    fun drawable(icon: OutfitIcon): Int = when (icon) {
        OutfitIcon.TShirt -> R.drawable.ic_note_widget_outfit_t_shirt
        OutfitIcon.Shorts -> R.drawable.ic_note_widget_outfit_shorts
        OutfitIcon.LongSleeves -> R.drawable.ic_note_widget_outfit_long_sleeves
        OutfitIcon.LightJacket -> R.drawable.ic_note_widget_outfit_light_jacket
        OutfitIcon.Coat -> R.drawable.ic_note_widget_outfit_coat
        OutfitIcon.WinterCoat -> R.drawable.ic_note_widget_outfit_winter_coat
        OutfitIcon.HeavyCoat -> R.drawable.ic_note_widget_outfit_heavy_coat
        OutfitIcon.Hat -> R.drawable.ic_note_widget_outfit_hat
        OutfitIcon.Gloves -> R.drawable.ic_note_widget_outfit_gloves
        OutfitIcon.Umbrella -> R.drawable.ic_note_widget_outfit_umbrella
        OutfitIcon.Wind -> R.drawable.ic_note_widget_outfit_wind
        OutfitIcon.Sun -> R.drawable.ic_note_widget_outfit_sun
    }

    /** Null when there is nothing to draw. */
    fun draw(context: Context, worn: List<OutfitIcon>, taken: List<OutfitIcon>): Bitmap? {
        val groups = listOf(worn, taken).filter { it.isNotEmpty() }
        if (groups.isEmpty()) return null
        val density = context.resources.displayMetrics.density
        fun px(dp: Int) = (dp * density).roundToInt()
        val icon = px(ICON)
        val pad = px(SHADOW)
        val width = groups.sumOf { group -> group.size * icon + (group.size - 1) * px(GAP) } +
            (groups.size - 1) * px(GROUP_GAP)

        val icons = Bitmap.createBitmap(width + pad * 2, icon + pad * 2, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(icons)
        var x = pad
        groups.forEachIndexed { g, group ->
            if (g > 0) x += px(GROUP_GAP) - px(GAP)
            group.forEach { name ->
                ContextCompat.getDrawable(context, drawable(name))?.mutate()?.let {
                    it.setBounds(x, pad, x + icon, pad + icon)
                    it.draw(canvas)
                }
                x += icon + px(GAP)
            }
        }

        // The shadow: the icons' shape, blurred and dropped a little, under them.
        val blur = Paint().apply { maskFilter = BlurMaskFilter(density * 1.5f, BlurMaskFilter.Blur.NORMAL) }
        val offset = IntArray(2)
        val shape = icons.extractAlpha(blur, offset)
        val out = Bitmap.createBitmap(icons.width, icons.height, Bitmap.Config.ARGB_8888)
        Canvas(out).apply {
            drawBitmap(
                shape,
                offset[0].toFloat(),
                offset[1] + density,
                Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(150, 0, 0, 0) },
            )
            drawBitmap(icons, 0f, 0f, null)
        }
        shape.recycle()
        icons.recycle()
        return out
    }
}
