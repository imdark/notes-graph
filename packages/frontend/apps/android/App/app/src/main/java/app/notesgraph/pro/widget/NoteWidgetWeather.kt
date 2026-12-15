package app.notesgraph.pro.widget

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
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
        /** What to wear for the hours still to come, as the journal page says it. */
        val wear: String? = null,
        /** The line's garments as icons, in the order they are worn. */
        val worn: List<OutfitIcon> = emptyList(),
        /** And what to take along, drawn a little apart. */
        val taken: List<OutfitIcon> = emptyList(),
    )

    /** The journal page's outfit icons (journal-outfit-icons.tsx). */
    enum class OutfitIcon {
        TShirt, Shorts, LongSleeves, LightJacket, Coat, WinterCoat, HeavyCoat,
        Hat, Gloves, Umbrella, Wind, Sun,
    }

    /** What goes with the garment, each said once. */
    enum class Extra(val words: String, val icons: List<OutfitIcon>) {
        HatGloves("hat and gloves", listOf(OutfitIcon.Hat, OutfitIcon.Gloves)),
        Umbrella("umbrella", listOf(OutfitIcon.Umbrella)),
        Wind("wind layer", listOf(OutfitIcon.Wind)),
        Sun("sunglasses, sunscreen", listOf(OutfitIcon.Sun)),
    }

    /**
     * What to wear out for the rest of a day: one garment, or two in the
     * order the day wears them with [by] the hour the second is put on, and
     * what to take along.
     */
    data class Outfit(val garments: List<Garment>, val by: Int?, val extras: List<Extra>) {
        /** Shorts are worn with a T-shirt, so both are drawn. */
        val worn: List<OutfitIcon> get() = garments.flatMap { it.icons }
        val taken: List<OutfitIcon> get() = extras.flatMap { it.icons }
    }

    /** One hour of the day's forecast, as far as dressing for it goes. */
    data class Hour(
        /** 0 to 23, by the place's clock. */
        val hour: Int,
        val temperature: Double,
        val feelsLike: Double? = null,
        /** Chance of rain or snow, 0 to 100. */
        val precipitation: Int? = null,
        /** In km/h, or mph when the forecast is in Fahrenheit. */
        val wind: Double? = null,
        val uv: Double? = null,
        val day: Boolean = true,
    )

    /** What to wear out, lightest first; the app's garments and words. */
    enum class Garment(val words: String, val icons: List<OutfitIcon>) {
        Shorts("shorts and T-shirt", listOf(OutfitIcon.TShirt, OutfitIcon.Shorts)),
        TShirt("T-shirt", listOf(OutfitIcon.TShirt)),
        LongSleeves("long sleeves", listOf(OutfitIcon.LongSleeves)),
        LightJacket("light jacket", listOf(OutfitIcon.LightJacket)),
        Coat("coat", listOf(OutfitIcon.Coat)),
        WinterCoat("winter coat", listOf(OutfitIcon.WinterCoat)),
        HeavyCoat("heavy coat", listOf(OutfitIcon.HeavyCoat)),
    }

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
            "&hourly=temperature_2m,apparent_temperature,precipitation_probability," +
            "is_day,wind_speed_10m,uv_index" +
            "&timezone=auto&forecast_days=1" +
            "&temperature_unit=${if (place.fahrenheit) "fahrenheit" else "celsius"}" +
            "&wind_speed_unit=${if (place.fahrenheit) "mph" else "kmh"}"
    }

    /** The hours out: 07:00 to 21:00. Later than that, the hours left tonight. */
    private const val OUT_FROM = 7
    private const val OUT_TO = 21

    /** °C between the coldest and warmest hour out that calls for layers. */
    private const val LAYERS_SWING = 8.0
    private const val WET_CHANCE = 50
    private const val WINDY_KMH = 30.0
    private const val SUNNY_UV = 6.0

    /** Worn with nothing over it to keep the wind out. */
    private val NO_OUTER_LAYER = setOf(Garment.LongSleeves, Garment.TShirt, Garment.Shorts)

    /** The garment for a feels-like temperature in °C: the app's bands. */
    fun garmentFor(celsius: Double): Garment = when {
        celsius < 0 -> Garment.HeavyCoat
        celsius < 5 -> Garment.WinterCoat
        celsius < 10 -> Garment.Coat
        celsius < 15 -> Garment.LightJacket
        celsius < 20 -> Garment.LongSleeves
        celsius < 25 -> Garment.TShirt
        else -> Garment.Shorts
    }

    /** "3 PM" where the clock has twelve hours, "15:00" where it has 24. */
    fun hourLabel(hour: Int, locale: Locale = Locale.getDefault()): String {
        val pattern = (java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT, locale)
            as? java.text.SimpleDateFormat)?.toPattern().orEmpty()
        return if (pattern.contains('a')) {
            "${if (hour % 12 == 0) 12 else hour % 12} ${if (hour < 12) "AM" else "PM"}"
        } else {
            String.format(Locale.US, "%02d:00", hour)
        }
    }

    /**
     * What to wear out for the rest of a day, in a line: "Coat · umbrella",
     * or with layers "Layers: coat, long sleeves by 3 PM". Null when the
     * forecast has no hour left.
     */
    fun wear(
        hours: List<Hour>,
        nowHour: Int?,
        fahrenheit: Boolean,
        locale: Locale = Locale.getDefault(),
    ): String? = outfit(hours, nowHour, fahrenheit)?.let { wearLine(it, locale) }

    /** An outfit in a line, as the journal page says it (outfitLine). */
    fun wearLine(outfit: Outfit, locale: Locale = Locale.getDefault()): String {
        val (first, then) = outfit.garments.first() to outfit.garments.getOrNull(1)
        val dress = if (then == null || outfit.by == null) first.words
        else "Layers: ${first.words}, ${then.words} by ${hourLabel(outfit.by, locale)}"
        return (listOf(dress.replaceFirstChar { it.uppercase() }) + outfit.extras.map { it.words })
            .joinToString(" · ")
    }

    /**
     * What to wear out for the rest of a day. The same rules as the journal
     * page (outfitFor in the app's weather.ts): the garment is for the
     * coldest hour still to come between 07:00 and 21:00, by how it feels;
     * after 21:00, for the hours left tonight. Null when the forecast has no
     * hour left.
     */
    fun outfit(hours: List<Hour>, nowHour: Int?, fahrenheit: Boolean): Outfit? {
        // The hour in progress is still ahead of whoever is going out now.
        val ahead = hours.filter { nowHour == null || it.hour >= nowHour }
        val window = ahead.filter { it.hour in OUT_FROM..OUT_TO }
        // Tonight, past the window: what is left of the day.
        val out = if (window.isNotEmpty() || nowHour == null) window else ahead
        if (out.isEmpty()) return null
        fun celsius(value: Double) = if (fahrenheit) (value - 32) * 5 / 9 else value
        fun kmh(value: Double) = if (fahrenheit) value * 1.609344 else value
        fun feels(hour: Hour) = hour.feelsLike ?: hour.temperature

        val coldest = out.minByOrNull { feels(it) }!!
        val warmest = out.maxByOrNull { feels(it) }!!
        val garment = garmentFor(celsius(feels(coldest)))
        val warm = garmentFor(celsius(feels(warmest)))
        val lighter = warm.takeIf {
            celsius(feels(warmest)) - celsius(feels(coldest)) >= LAYERS_SWING && it != garment
        }

        val wet = out.any { (it.precipitation ?: 0) >= WET_CHANCE }
        val wind = out.mapNotNull { it.wind }.maxOrNull()
        val uv = out.filter { it.day }.mapNotNull { it.uv }.maxOrNull()
        val extras = buildList {
            if (garment == Garment.HeavyCoat) add(Extra.HatGloves)
            if (wet) add(Extra.Umbrella)
            if (wind != null && kmh(wind) >= WINDY_KMH && garment in NO_OUTER_LAYER) add(Extra.Wind)
            if (uv != null && uv >= SUNNY_UV) add(Extra.Sun)
        }

        return when {
            lighter == null -> Outfit(listOf(garment), null, extras)
            // The day starts cold and warms: the lighter garment by its warmest hour.
            coldest.hour < warmest.hour -> Outfit(listOf(garment, lighter), warmest.hour, extras)
            else -> Outfit(listOf(lighter, garment), coldest.hour, extras)
        }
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

    /** The day's hours in a forecast's reply; none when it has no hourly part. */
    fun hours(reply: JSONObject): List<Hour> {
        val hourly = reply.optJSONObject("hourly") ?: return emptyList()
        val times = hourly.optJSONArray("time") ?: return emptyList()
        fun number(name: String, i: Int): Double? {
            val values = hourly.optJSONArray(name) ?: return null
            return if (i >= values.length() || values.isNull(i)) null else values.optDouble(i)
        }
        return (0 until times.length()).mapNotNull { i ->
            // "2026-12-14T15:00": the hour by the place's clock.
            val hour = times.optString(i).substringAfter('T', "").take(2).toIntOrNull()
            val temperature = number("temperature_2m", i)
            if (hour == null || temperature == null) null else Hour(
                hour = hour,
                temperature = temperature,
                feelsLike = number("apparent_temperature", i),
                precipitation = number("precipitation_probability", i)?.roundToInt(),
                wind = number("wind_speed_10m", i),
                uv = number("uv_index", i),
                day = number("is_day", i)?.let { it >= 0.5 } ?: true,
            )
        }
    }

    /**
     * The weather in a forecast's reply, or null when it has none now.
     * [fahrenheit] is the unit the reply was asked for in.
     */
    fun parse(
        reply: JSONObject,
        fahrenheit: Boolean = false,
        locale: Locale = Locale.getDefault(),
    ): Now? {
        val current = reply.optJSONObject("current") ?: return null
        if (!current.has("temperature_2m") || current.isNull("temperature_2m")) return null
        val daily = reply.optJSONObject("daily")
        fun first(name: String): Double? {
            val values = daily?.optJSONArray(name) ?: return null
            return if (values.length() == 0 || values.isNull(0)) null else values.optDouble(0)
        }
        val outfit = outfit(
            hours(reply),
            current.optString("time").substringAfter('T', "").take(2).toIntOrNull(),
            fahrenheit,
        )
        return Now(
            temperature = current.getDouble("temperature_2m"),
            code = current.optInt("weather_code", 3),
            day = current.optInt("is_day", 1) == 1,
            high = first("temperature_2m_max"),
            low = first("temperature_2m_min"),
            wear = outfit?.let { wearLine(it, locale) },
            worn = outfit?.worn.orEmpty(),
            taken = outfit?.taken.orEmpty(),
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
            now.wear?.let { put("wear", it) }
            if (now.worn.isNotEmpty()) put("worn", JSONArray(now.worn.map { it.name }))
            if (now.taken.isNotEmpty()) put("taken", JSONArray(now.taken.map { it.name }))
        }

    fun fromJson(json: JSONObject?): Now? {
        if (json == null || !json.has("temperature") || json.isNull("temperature")) return null
        fun optional(name: String) = if (json.has(name) && !json.isNull(name)) json.optDouble(name) else null
        // A name this build does not know is left out, not the whole weather.
        fun icons(name: String): List<OutfitIcon> {
            val names = json.optJSONArray(name) ?: return emptyList()
            return (0 until names.length()).mapNotNull { i ->
                OutfitIcon.values().firstOrNull { it.name == names.optString(i) }
            }
        }
        return Now(
            temperature = json.optDouble("temperature"),
            code = json.optInt("code", 3),
            day = json.optBoolean("day", true),
            high = optional("high"),
            low = optional("low"),
            wear = json.optString("wear").takeIf { it.isNotEmpty() },
            worn = icons("worn"),
            taken = icons("taken"),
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
            parse(
                JSONObject(connection.inputStream.bufferedReader().use { it.readText() }),
                place.fahrenheit,
            )
        } finally {
            connection.disconnect()
        }
    }
}
