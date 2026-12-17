package app.notesgraph.pro.widget

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.RemoteViews
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.notesgraph.pro.R
import app.notesgraph.pro.widget.NoteWidgetWeather.Now
import app.notesgraph.pro.widget.NoteWidgetWeather.OutfitIcon
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import kotlin.math.roundToInt

/**
 * The journal widget's weather band as the launcher inflates it, with the
 * clothes as icons before what to wear. Each band is also saved as a PNG in
 * the app's external files (widget-band-*.png) to be looked at.
 */
@RunWith(AndroidJUnit4::class)
class NoteWidgetWeatherBandTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext

    private fun band(name: String, weather: Now): View {
        lateinit var root: View
        instrumentation.runOnMainSync {
            val views = RemoteViews(context.packageName, R.layout.note_widget)
            views.setTextViewText(R.id.note_widget_title, "2026-12-15")
            views.setTextColor(R.id.note_widget_title, Color.WHITE)
            NoteWidgetViews.showWeather(context, views, weather)
            root = views.apply(context, FrameLayout(context))
            val density = context.resources.displayMetrics.density
            val width = (300 * density).roundToInt()
            val height = (220 * density).roundToInt()
            root.measure(
                View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
            )
            root.layout(0, 0, width, height)
            val picture = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            // The launcher's wallpaper behind the widget's rounded corners.
            picture.eraseColor(Color.rgb(40, 44, 52))
            root.draw(Canvas(picture))
            File(context.getExternalFilesDir(null), "widget-band-$name.png").outputStream().use {
                picture.compress(Bitmap.CompressFormat.PNG, 100, it)
            }
        }
        return root
    }

    private fun dp(value: Int) = (value * context.resources.displayMetrics.density).roundToInt()

    @Test
    fun theClothesShowAsIconsBeforeWhatToWear() {
        val root = band(
            "rain",
            Now(
                7.0, 61, day = true, high = 9.0, low = 4.0,
                wear = "Winter coat · umbrella",
                worn = listOf(OutfitIcon.WinterCoat),
                taken = listOf(OutfitIcon.Umbrella),
            ),
        )
        val icons = root.findViewById<ImageView>(R.id.note_widget_weather_wear_icons)
        val line = root.findViewById<TextView>(R.id.note_widget_weather_wear)
        assertEquals(View.VISIBLE, icons.visibility)
        assertEquals("Winter coat · umbrella", line.text.toString())
        // Two 20dp icons a group apart, with room for the shadow, at 24dp high.
        assertEquals(dp(20) * 2 + dp(8) + dp(2) * 2, icons.drawable.intrinsicWidth)
        assertEquals(dp(24), icons.height)
        assertTrue("the line comes after the icons", line.left >= icons.right)
    }

    @Test
    fun aSummerDayAndALayeredDayFitTheirIcons() {
        val summer = band(
            "summer",
            Now(
                29.0, 0, day = true, high = 31.0, low = 19.0,
                wear = "Shorts and T-shirt · wind layer · sunglasses, sunscreen",
                worn = listOf(OutfitIcon.TShirt, OutfitIcon.Shorts),
                taken = listOf(OutfitIcon.Wind, OutfitIcon.Sun),
            ),
        )
        assertEquals(View.VISIBLE, summer.findViewById<View>(R.id.note_widget_weather_wear_icons).visibility)
        val layers = band(
            "layers-night",
            Now(
                3.0, 2, day = false, high = 12.0, low = -1.0,
                wear = "Layers: heavy coat, coat by 2 PM · hat and gloves",
                worn = listOf(OutfitIcon.HeavyCoat, OutfitIcon.Coat),
                taken = listOf(OutfitIcon.Hat, OutfitIcon.Gloves),
            ),
        )
        assertEquals(View.VISIBLE, layers.findViewById<View>(R.id.note_widget_weather_wear_icons).visibility)
    }

    @Test
    fun weatherKeptBeforeTheIconsShowsTheLineAlone() {
        val root = band("no-icons", Now(12.0, 3, day = true, high = 14.0, low = 8.0, wear = "Light jacket"))
        assertEquals(View.GONE, root.findViewById<View>(R.id.note_widget_weather_wear_icons).visibility)
        assertEquals(View.VISIBLE, root.findViewById<View>(R.id.note_widget_weather_wear).visibility)
    }
}
