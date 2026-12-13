package app.notesgraph.pro.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class NoteWidgetWeatherTest {

    @Test
    fun `a place is sent to about a kilometre, in the chosen unit`() {
        val url = NoteWidgetWeather.url(NoteWidgetWeather.Place(51.507351, -0.127758, fahrenheit = true))
        assertTrue(url.contains("latitude=51.51&longitude=-0.13"))
        assertTrue(url.contains("temperature_unit=fahrenheit"))
        assertTrue(
            NoteWidgetWeather.url(NoteWidgetWeather.Place(1.0, 2.0, fahrenheit = false))
                .contains("temperature_unit=celsius")
        )
    }

    @Test
    fun `weather codes read as the app reads them`() {
        assertEquals("☀" to "Clear", NoteWidgetWeather.words(0, day = true))
        assertEquals("☾" to "Clear", NoteWidgetWeather.words(1, day = false))
        assertEquals("⛅" to "Partly cloudy", NoteWidgetWeather.words(2, day = true))
        assertEquals("☁" to "Cloudy", NoteWidgetWeather.words(3, day = true))
        assertEquals("🌫" to "Fog", NoteWidgetWeather.words(48, day = true))
        assertEquals("🌧" to "Rain", NoteWidgetWeather.words(61, day = true))
        assertEquals("🌧" to "Heavy rain", NoteWidgetWeather.words(82, day = true))
        assertEquals("❄" to "Snow", NoteWidgetWeather.words(86, day = true))
        assertEquals("⛈" to "Thunderstorm", NoteWidgetWeather.words(95, day = true))
    }

    @Test
    fun `the line is a glyph, whole degrees and a word`() {
        assertEquals("🌧 12° Rain", NoteWidgetWeather.line(11.6, 61, day = true))
        assertEquals("☾ -1° Clear", NoteWidgetWeather.line(-0.6, 0, day = false))
    }
}
