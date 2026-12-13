package app.notesgraph.pro.widget

import app.notesgraph.pro.widget.NoteWidgetWeather.Kind
import app.notesgraph.pro.widget.NoteWidgetWeather.Now
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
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
    fun `the day's range is asked for along with the weather now`() {
        val url = NoteWidgetWeather.url(NoteWidgetWeather.Place(1.0, 2.0, fahrenheit = false))
        assertTrue(url.contains("current=temperature_2m,weather_code,is_day"))
        assertTrue(url.contains("daily=temperature_2m_max,temperature_2m_min"))
    }

    @Test
    fun `weather codes read as the app reads them`() {
        assertEquals("☀" to "Clear", NoteWidgetWeather.words(0, day = true))
        assertEquals("☾" to "Clear", NoteWidgetWeather.words(1, day = false))
        assertEquals("⛅" to "Partly cloudy", NoteWidgetWeather.words(2, day = true))
        assertEquals("☾" to "Partly cloudy", NoteWidgetWeather.words(2, day = false))
        assertEquals("☁" to "Cloudy", NoteWidgetWeather.words(3, day = true))
        assertEquals("🌫" to "Fog", NoteWidgetWeather.words(48, day = true))
        assertEquals("🌧" to "Rain", NoteWidgetWeather.words(61, day = true))
        assertEquals("🌧" to "Heavy rain", NoteWidgetWeather.words(82, day = true))
        assertEquals("❄" to "Snow", NoteWidgetWeather.words(86, day = true))
        assertEquals("⛈" to "Thunderstorm", NoteWidgetWeather.words(95, day = true))
    }

    @Test
    fun `what the band says - the condition, the range, and all of it in a line`() {
        val now = Now(11.6, 61, day = true, high = 14.4, low = 7.5)
        assertEquals("12°", NoteWidgetWeather.degrees(now.temperature))
        assertEquals("🌧 Rain", NoteWidgetWeather.condition(now))
        assertEquals("H 14° · L 8°", NoteWidgetWeather.range(now))
        assertEquals("🌧 12° Rain, H 14° · L 8°", NoteWidgetWeather.line(now))

        val bare = Now(-0.6, 0, day = false)
        assertNull(NoteWidgetWeather.range(bare))
        assertEquals("☾ -1° Clear", NoteWidgetWeather.line(bare))
    }

    @Test
    fun `a forecast's reply gives the weather now and the day's range`() {
        val reply = JSONObject(
            """{"current":{"temperature_2m":11.6,"weather_code":61,"is_day":0},
                "daily":{"temperature_2m_max":[14.4],"temperature_2m_min":[7.5]}}"""
        )
        assertEquals(Now(11.6, 61, day = false, high = 14.4, low = 7.5), NoteWidgetWeather.parse(reply))
        // No range, or a null in it, is weather without one.
        assertEquals(
            Now(3.0, 3, day = true),
            NoteWidgetWeather.parse(
                JSONObject("""{"current":{"temperature_2m":3},"daily":{"temperature_2m_max":[null]}}""")
            ),
        )
        assertNull(NoteWidgetWeather.parse(JSONObject("""{"current":{"temperature_2m":null}}""")))
        assertNull(NoteWidgetWeather.parse(JSONObject("{}")))
    }

    @Test
    fun `the weather kept with a widget comes back as it was`() {
        val full = Now(11.6, 61, day = false, high = 14.4, low = 7.5)
        assertEquals(full, NoteWidgetWeather.fromJson(NoteWidgetWeather.toJson(full)))
        val bare = Now(-2.0, 71, day = true)
        assertEquals(bare, NoteWidgetWeather.fromJson(NoteWidgetWeather.toJson(bare)))
        assertNull(NoteWidgetWeather.fromJson(null))
        assertNull(NoteWidgetWeather.fromJson(JSONObject("{}")))
    }

    @Test
    fun `each kind of weather has the journal page's sky, by day and by night`() {
        val clear = NoteWidgetWeather.sky(Kind.Clear, day = true)
        assertEquals(0x2f74cc, clear.top)
        assertEquals(0x9ccdf2, clear.bottom)
        val night = NoteWidgetWeather.sky(Kind.Clear, day = false)
        assertEquals(0x070b1f, night.top)
        assertEquals(0x1d2a4d, night.bottom)
        assertEquals(0x4b5468, night.cloud)
        val storm = NoteWidgetWeather.sky(Kind.Storm, day = true)
        assertEquals(0x282d3b, storm.top)
        assertEquals(1f, storm.cover)
        for (kind in Kind.values()) {
            for (day in listOf(true, false)) {
                val sky = NoteWidgetWeather.sky(kind, day)
                assertNotEquals("$kind has a gradient", sky.top, sky.bottom)
                assertTrue(sky.cover in 0f..1f)
            }
        }
    }

    @Test
    fun `a cloud by day takes the sky's tint and is never white`() {
        for (kind in Kind.values()) {
            assertNotEquals(0xffffff, NoteWidgetWeather.sky(kind, day = true).cloud)
        }
        assertEquals(0x808080, NoteWidgetWeather.mix(0x000000, 0xffffff, 0.5f))
        assertEquals(0x102030, NoteWidgetWeather.mix(0x102030, 0xffffff, 0f))
        assertEquals(0xffffff, NoteWidgetWeather.mix(0x102030, 0xffffff, 1f))
    }

    @Test
    fun `the more cover, the more clouds are drawn`() {
        assertEquals(0, NoteWidgetSky.cloudCount(0.08f))
        assertEquals(2, NoteWidgetSky.cloudCount(0.45f))
        assertEquals(5, NoteWidgetSky.cloudCount(0.85f))
        assertEquals(6, NoteWidgetSky.cloudCount(1f))
    }
}
