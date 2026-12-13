package app.notesgraph.pro.widget

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import kotlin.math.roundToInt

/**
 * The weather a journal widget shows across its top: a sky in the colours of
 * the weather, with the temperature large on it, as the journal page has in
 * the app. The place and the unit are the ones chosen for the journal page;
 * the forecast is Open-Meteo's, as on that page.
 */
internal object NoteWidgetWeather {

    /** What the app's weather setting says; null in the store when it is off. */
    data class Place(val latitude: Double, val longitude: Double, val fahrenheit: Boolean)

    /** The weather now, and the day's range when the forecast gave one. */
    data class Now(
        val temperature: Double,
        /** A WMO weather code. */
        val code: Int,
        val day: Boolean,
        val high: Double? = null,
        val low: Double? = null,
    )

    /** The kinds of weather the app tells apart; each has a sky. */
    enum class Kind(val glyph: String, val word: String) {
        Clear("☀", "Clear"),
        Partly("⛅", "Partly cloudy"),
        Cloudy("☁", "Cloudy"),
        Fog("🌫", "Fog"),
        Rain("🌧", "Rain"),
        HeavyRain("🌧", "Heavy rain"),
        Snow("❄", "Snow"),
        Storm("⛈", "Thunderstorm"),
    }

    /** The top and the bottom of a sky, as 0xRRGGBB, and how much cloud is in it. */
    data class Sky(val top: Int, val bottom: Int, val cloud: Int, val cover: Float)

    /** A place is sent to about a kilometre, as the app sends it. */
    fun url(place: Place): String {
        fun coordinate(value: Double) = String.format(Locale.US, "%.2f", value)
        return "https://api.open-meteo.com/v1/forecast" +
            "?latitude=${coordinate(place.latitude)}" +
            "&longitude=${coordinate(place.longitude)}" +
            "&current=temperature_2m,weather_code,is_day" +
            "&daily=temperature_2m_max,temperature_2m_min" +
            "&timezone=auto&forecast_days=1" +
            "&temperature_unit=${if (place.fahrenheit) "fahrenheit" else "celsius"}"
    }

    /** WMO weather code to a kind; the same kinds as the app's. */
    fun kind(code: Int): Kind = when {
        code <= 1 -> Kind.Clear
        code == 2 -> Kind.Partly
        code == 3 -> Kind.Cloudy
        code == 45 || code == 48 -> Kind.Fog
        code >= 95 -> Kind.Storm
        code in 71..77 || code == 85 || code == 86 -> Kind.Snow
        code == 65 || code == 67 || code == 81 || code == 82 -> Kind.HeavyRain
        code in 51..82 -> Kind.Rain
        else -> Kind.Cloudy
    }

    /** A glyph and a word for a code; at night the sun gives way to the moon. */
    fun words(code: Int, day: Boolean): Pair<String, String> {
        val kind = kind(code)
        val glyph = if (!day && (kind == Kind.Clear || kind == Kind.Partly)) "☾" else kind.glyph
        return glyph to kind.word
    }

    /**
     * The sky of a kind of weather, by day or by night: the journal page's
     * colours (SKIES and COVER in the app's weather.ts). A cloud by day takes
     * the sky's own tint, never the white the text over it is written in.
     */
    fun sky(kind: Kind, day: Boolean): Sky {
        val (top, bottom) = when (kind) {
            Kind.Clear -> if (day) 0x2f74cc to 0x9ccdf2 else 0x070b1f to 0x1d2a4d
            Kind.Partly -> if (day) 0x3d79c2 to 0xa9cbe6 else 0x0b1129 to 0x283452
            Kind.Cloudy -> if (day) 0x62778b to 0xaab7c4 else 0x161b25 to 0x323b49
            Kind.Fog -> if (day) 0x77838d to 0xb3bbc2 else 0x252a31 to 0x4a5058
            Kind.Rain -> if (day) 0x495b6e to 0x8494a5 else 0x10151e to 0x28303c
            Kind.HeavyRain -> if (day) 0x374452 to 0x667483 else 0x0c1017 to 0x1f2630
            Kind.Snow -> if (day) 0x8196ab to 0xcdd8e2 else 0x1e2735 to 0x465163
            Kind.Storm -> if (day) 0x282d3b to 0x4f5769 else 0x0a0c13 to 0x1c202b
        }
        val cover = when (kind) {
            Kind.Clear -> 0.08f
            Kind.Partly -> 0.45f
            Kind.Snow -> 0.8f
            Kind.Cloudy, Kind.Fog, Kind.Rain -> 0.85f
            Kind.HeavyRain, Kind.Storm -> 1f
        }
        val cloud = if (!day) 0x4b5468 else mix(
            bottom, 0xffffff, if (kind == Kind.Clear || kind == Kind.Partly) 0.6f else 0.3f
        )
        return Sky(top, bottom, cloud, cover)
    }

    /** [from] moved [amount] of the way to [to], channel by channel. */
    fun mix(from: Int, to: Int, amount: Float): Int {
        fun channel(shift: Int): Int {
            val a = (from shr shift) and 0xff
            val b = (to shr shift) and 0xff
            return (a + (b - a) * amount).roundToInt().coerceIn(0, 255) shl shift
        }
        return channel(16) or channel(8) or channel(0)
    }

    fun degrees(value: Double) = "${value.roundToInt()}°"

    /** "☀ Clear", under the temperature. */
    fun condition(now: Now): String {
        val (glyph, word) = words(now.code, now.day)
        return "$glyph $word"
    }

    /** "H 14° · L 8°", or null when the forecast gave no range. */
    fun range(now: Now): String? {
        val parts = listOfNotNull(
            now.high?.let { "H ${degrees(it)}" },
            now.low?.let { "L ${degrees(it)}" },
        )
        return parts.takeIf { it.isNotEmpty() }?.joinToString(" · ")
    }

    /** All of it in a line, for a screen reader: "🌧 12° Rain, H 14° · L 8°". */
    fun line(now: Now): String {
        val (glyph, word) = words(now.code, now.day)
        return listOfNotNull("$glyph ${degrees(now.temperature)} $word", range(now)).joinToString(", ")
    }

    /** The weather in a forecast's reply, or null when it has none now. */
    fun parse(reply: JSONObject): Now? {
        val current = reply.optJSONObject("current") ?: return null
        if (!current.has("temperature_2m") || current.isNull("temperature_2m")) return null
        val daily = reply.optJSONObject("daily")
        fun first(name: String): Double? {
            val values = daily?.optJSONArray(name) ?: return null
            return if (values.length() == 0 || values.isNull(0)) null else values.optDouble(0)
        }
        return Now(
            temperature = current.getDouble("temperature_2m"),
            code = current.optInt("weather_code", 3),
            day = current.optInt("is_day", 1) == 1,
            high = first("temperature_2m_max"),
            low = first("temperature_2m_min"),
        )
    }

    /** As kept with a widget's content between refreshes. */
    fun toJson(now: Now): JSONObject = JSONObject()
        .put("temperature", now.temperature)
        .put("code", now.code)
        .put("day", now.day)
        .apply {
            now.high?.let { put("high", it) }
            now.low?.let { put("low", it) }
        }

    fun fromJson(json: JSONObject?): Now? {
        if (json == null || !json.has("temperature") || json.isNull("temperature")) return null
        fun optional(name: String) = if (json.has(name) && !json.isNull(name)) json.optDouble(name) else null
        return Now(
            temperature = json.optDouble("temperature"),
            code = json.optInt("code", 3),
            day = json.optBoolean("day", true),
            high = optional("high"),
            low = optional("low"),
        )
    }

    /** Ask Open-Meteo. Throws when it cannot be reached or answers badly. */
    suspend fun fetch(place: Place): Now? = withContext(Dispatchers.IO) {
        val connection = URL(url(place)).openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = 8_000
            connection.readTimeout = 8_000
            if (connection.responseCode != 200) {
                throw IllegalStateException("Open-Meteo answered ${connection.responseCode}")
            }
            parse(JSONObject(connection.inputStream.bufferedReader().use { it.readText() }))
        } finally {
            connection.disconnect()
        }
    }
}
