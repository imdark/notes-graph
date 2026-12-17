package app.notesgraph.pro.widget

import app.notesgraph.pro.widget.NoteWidgetWeather.Kind
import app.notesgraph.pro.widget.NoteWidgetWeather.Now
import app.notesgraph.pro.widget.NoteWidgetWeather.OutfitIcon
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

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

    private fun hours(from: Int, to: Int, make: (Int) -> NoteWidgetWeather.Hour) = (from..to).map(make)

    @Test
    fun `the forecast is asked for the day's hours, with the wind in the unit's measure`() {
        val metric = NoteWidgetWeather.url(NoteWidgetWeather.Place(1.0, 2.0, fahrenheit = false))
        assertTrue(metric.contains("hourly=temperature_2m,apparent_temperature,precipitation_probability,is_day,wind_speed_10m,uv_index"))
        assertTrue(metric.contains("wind_speed_unit=kmh"))
        assertTrue(
            NoteWidgetWeather.url(NoteWidgetWeather.Place(1.0, 2.0, fahrenheit = true)).contains("wind_speed_unit=mph")
        )
    }

    @Test
    fun `each feels-like temperature has its garment, with no gap between two`() {
        assertEquals(NoteWidgetWeather.Garment.HeavyCoat, NoteWidgetWeather.garmentFor(-0.1))
        assertEquals(NoteWidgetWeather.Garment.WinterCoat, NoteWidgetWeather.garmentFor(0.0))
        assertEquals(NoteWidgetWeather.Garment.Coat, NoteWidgetWeather.garmentFor(5.0))
        assertEquals(NoteWidgetWeather.Garment.LightJacket, NoteWidgetWeather.garmentFor(14.9))
        assertEquals(NoteWidgetWeather.Garment.LongSleeves, NoteWidgetWeather.garmentFor(15.0))
        assertEquals(NoteWidgetWeather.Garment.TShirt, NoteWidgetWeather.garmentFor(24.9))
        assertEquals(NoteWidgetWeather.Garment.Shorts, NoteWidgetWeather.garmentFor(25.0))
    }

    @Test
    fun `what to wear is for the coldest hour still to come, with what to take along`() {
        val day = hours(0, 23) {
            NoteWidgetWeather.Hour(it, temperature = 8.0, feelsLike = 6.0, precipitation = if (it == 16) 70 else 10)
        }
        assertEquals("Coat · umbrella", NoteWidgetWeather.wear(day, nowHour = 9, fahrenheit = false, locale = Locale.US))
        // The wet hour has gone by: no umbrella.
        assertEquals("Coat", NoteWidgetWeather.wear(day, nowHour = 17, fahrenheit = false, locale = Locale.US))
        // The hour in progress still counts.
        assertEquals("Coat", NoteWidgetWeather.wear(day, nowHour = 21, fahrenheit = false, locale = Locale.US))
        // After 21:00 someone going out still dresses: for the hours left tonight.
        val coldNight = day.map { if (it.hour >= 22) it.copy(feelsLike = -2.0) else it }
        assertEquals(
            "Heavy coat · hat and gloves",
            NoteWidgetWeather.wear(coldNight, nowHour = 22, fahrenheit = false, locale = Locale.US),
        )
        assertEquals("Coat", NoteWidgetWeather.wear(day, nowHour = 23, fahrenheit = false, locale = Locale.US))
        // With no clock to go by, the night is not dressed for.
        assertEquals(
            "Coat · umbrella",
            NoteWidgetWeather.wear(coldNight, nowHour = null, fahrenheit = false, locale = Locale.US),
        )
        assertNull(NoteWidgetWeather.wear(emptyList(), nowHour = 9, fahrenheit = false, locale = Locale.US))
    }

    @Test
    fun `a day that swings is dressed in layers, in the order it wears them`() {
        // Cold morning, warm afternoon: 6 at 07:00 rising to 17 at 15:00.
        val warming = hours(7, 21) {
            NoteWidgetWeather.Hour(it, temperature = if (it <= 15) 6.0 + (it - 7) * 1.375 else 12.0)
        }
        assertEquals(
            "Layers: coat, long sleeves by 3 PM",
            NoteWidgetWeather.wear(warming, nowHour = 7, fahrenheit = false, locale = Locale.US),
        )
        assertEquals(
            "Layers: coat, long sleeves by 15:00",
            NoteWidgetWeather.wear(warming, nowHour = 7, fahrenheit = false, locale = Locale.GERMANY),
        )
        // Warm first, cold by the evening.
        val cooling = hours(7, 21) { NoteWidgetWeather.Hour(it, temperature = if (it < 20) 22.0 else 9.0) }
        assertEquals(
            "Layers: T-shirt, coat by 8 PM",
            NoteWidgetWeather.wear(cooling, nowHour = 7, fahrenheit = false, locale = Locale.US),
        )
    }

    @Test
    fun `cold, wind and sun each add what goes with them, in the forecast's unit`() {
        val freezing = hours(7, 21) { NoteWidgetWeather.Hour(it, temperature = -4.0) }
        assertEquals(
            "Heavy coat · hat and gloves",
            NoteWidgetWeather.wear(freezing, nowHour = null, fahrenheit = false, locale = Locale.US),
        )
        // 77°F is 25°C; 20 mph is over 30 km/h; UV counts by day only.
        val summer = hours(7, 21) {
            NoteWidgetWeather.Hour(it, temperature = 77.0, wind = 20.0, uv = if (it == 13) 8.0 else 2.0)
        }
        assertEquals(
            "Shorts and T-shirt · wind layer · sunglasses, sunscreen",
            NoteWidgetWeather.wear(summer, nowHour = null, fahrenheit = true, locale = Locale.US),
        )
        val night = summer.map { it.copy(day = false, wind = 5.0) }
        assertEquals(
            "Shorts and T-shirt",
            NoteWidgetWeather.wear(night, nowHour = null, fahrenheit = true, locale = Locale.US),
        )
        // A jacket already keeps the wind out.
        val breezy = hours(7, 21) { NoteWidgetWeather.Hour(it, temperature = 12.0, wind = 40.0) }
        assertEquals(
            "Light jacket",
            NoteWidgetWeather.wear(breezy, nowHour = null, fahrenheit = false, locale = Locale.US),
        )
    }

    @Test
    fun `a reply with the day's hours gives what to wear, and it is kept with the widget`() {
        val times = (0..23).joinToString(",") { "\"2026-12-14T%02d:00\"".format(it) }
        fun all(value: String) = (0..23).joinToString(",") { value }
        val reply = JSONObject(
            """{"current":{"time":"2026-12-14T10:15","temperature_2m":7.0,"weather_code":61,"is_day":1},
                "hourly":{"time":[$times],"temperature_2m":[${all("7.0")}],
                  "apparent_temperature":[${all("4.0")}],"precipitation_probability":[${all("80")}],
                  "is_day":[${all("1")}],"wind_speed_10m":[${all("10")}],"uv_index":[${all("1")}]}}"""
        )
        assertEquals(24, NoteWidgetWeather.hours(reply).size)
        assertEquals(10, NoteWidgetWeather.hours(reply)[10].hour)
        val now = NoteWidgetWeather.parse(reply, fahrenheit = false, locale = Locale.US)!!
        assertEquals("Winter coat · umbrella", now.wear)
        assertEquals(now, NoteWidgetWeather.fromJson(NoteWidgetWeather.toJson(now)))
        // No hours in the reply: weather without the line.
        assertNull(NoteWidgetWeather.parse(JSONObject("""{"current":{"temperature_2m":3}}"""))!!.wear)
    }

    @Test
    fun `the outfit's icons are what to wear in the order worn, then what to take`() {
        fun icons(hours: List<NoteWidgetWeather.Hour>, fahrenheit: Boolean = false) =
            NoteWidgetWeather.outfit(hours, nowHour = null, fahrenheit = fahrenheit)!!.let { it.worn to it.taken }

        val freezing = hours(7, 21) { NoteWidgetWeather.Hour(it, temperature = -4.0) }
        assertEquals(listOf(OutfitIcon.HeavyCoat) to listOf(OutfitIcon.Hat, OutfitIcon.Gloves), icons(freezing))
        // Shorts are worn with a T-shirt, so both are drawn.
        val summer = hours(7, 21) {
            NoteWidgetWeather.Hour(it, temperature = 77.0, wind = 20.0, uv = if (it == 13) 8.0 else 2.0)
        }
        assertEquals(
            listOf(OutfitIcon.TShirt, OutfitIcon.Shorts) to listOf(OutfitIcon.Wind, OutfitIcon.Sun),
            icons(summer, fahrenheit = true),
        )
        val warming = hours(7, 21) {
            NoteWidgetWeather.Hour(it, temperature = if (it <= 15) 6.0 + (it - 7) * 1.375 else 12.0)
        }
        assertEquals(listOf(OutfitIcon.Coat, OutfitIcon.LongSleeves) to emptyList<OutfitIcon>(), icons(warming))
        val cooling = hours(7, 21) { NoteWidgetWeather.Hour(it, temperature = if (it < 20) 22.0 else 9.0) }
        assertEquals(listOf(OutfitIcon.TShirt, OutfitIcon.Coat) to emptyList<OutfitIcon>(), icons(cooling))
    }

    @Test
    fun `a reply's outfit icons are kept with the widget, and a name not known is dropped`() {
        val times = (0..23).joinToString(",") { "\"2026-12-14T%02d:00\"".format(it) }
        fun all(value: String) = (0..23).joinToString(",") { value }
        val reply = JSONObject(
            """{"current":{"time":"2026-12-14T10:15","temperature_2m":7.0,"weather_code":61,"is_day":1},
                "hourly":{"time":[$times],"temperature_2m":[${all("7.0")}],
                  "apparent_temperature":[${all("4.0")}],"precipitation_probability":[${all("80")}]}}"""
        )
        val now = NoteWidgetWeather.parse(reply, fahrenheit = false, locale = Locale.US)!!
        assertEquals(listOf(OutfitIcon.WinterCoat), now.worn)
        assertEquals(listOf(OutfitIcon.Umbrella), now.taken)
        assertEquals(now, NoteWidgetWeather.fromJson(NoteWidgetWeather.toJson(now)))

        val kept = NoteWidgetWeather.toJson(now).put("taken", org.json.JSONArray(listOf("Umbrella", "Scarf")))
        assertEquals(listOf(OutfitIcon.Umbrella), NoteWidgetWeather.fromJson(kept)!!.taken)
        // Weather kept before the icons were: the line, no icons.
        val old = JSONObject("""{"temperature":7.0,"code":61,"day":true,"wear":"Coat"}""")
        assertEquals(emptyList<OutfitIcon>(), NoteWidgetWeather.fromJson(old)!!.worn)
    }

    @Test
    fun `the hour is said by the reader's clock`() {
        assertEquals("12 AM", NoteWidgetWeather.hourLabel(0, Locale.US))
        assertEquals("12 PM", NoteWidgetWeather.hourLabel(12, Locale.US))
        assertEquals("9 PM", NoteWidgetWeather.hourLabel(21, Locale.US))
        assertEquals("09:00", NoteWidgetWeather.hourLabel(9, Locale.GERMANY))
    }
}
