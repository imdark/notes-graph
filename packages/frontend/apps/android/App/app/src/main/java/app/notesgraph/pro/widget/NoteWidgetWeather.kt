package app.notesgraph.pro.widget

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import kotlin.math.roundToInt

/**
 * The weather a journal widget shows beside its date: one short line, such
 * as "☀ 12° Clear". The place and the unit are the ones chosen for the
 * journal page in the app; the forecast is Open-Meteo's, as on that page.
 */
internal object NoteWidgetWeather {

    /** What the app's weather setting says; null in the store when it is off. */
    data class Place(val latitude: Double, val longitude: Double, val fahrenheit: Boolean)

    /** A place is sent to about a kilometre, as the app sends it. */
    fun url(place: Place): String {
        fun coordinate(value: Double) = String.format(Locale.US, "%.2f", value)
        return "https://api.open-meteo.com/v1/forecast" +
            "?latitude=${coordinate(place.latitude)}" +
            "&longitude=${coordinate(place.longitude)}" +
            "&current=temperature_2m,weather_code,is_day" +
            "&timezone=auto&forecast_days=1" +
            "&temperature_unit=${if (place.fahrenheit) "fahrenheit" else "celsius"}"
    }

    /** WMO weather code to a glyph and a word; the same kinds as the app's. */
    fun words(code: Int, day: Boolean): Pair<String, String> = when {
        code <= 1 -> (if (day) "☀" else "☾") to "Clear"
        code == 2 -> (if (day) "⛅" else "☾") to "Partly cloudy"
        code == 3 -> "☁" to "Cloudy"
        code == 45 || code == 48 -> "🌫" to "Fog"
        code >= 95 -> "⛈" to "Thunderstorm"
        code in 71..77 || code == 85 || code == 86 -> "❄" to "Snow"
        code == 65 || code == 67 || code == 81 || code == 82 -> "🌧" to "Heavy rain"
        code in 51..82 -> "🌧" to "Rain"
        else -> "☁" to "Cloudy"
    }

    /** The line for a forecast's reply, or null when it has no weather now. */
    fun line(reply: JSONObject): String? {
        val current = reply.optJSONObject("current") ?: return null
        if (!current.has("temperature_2m") || current.isNull("temperature_2m")) return null
        return line(
            current.getDouble("temperature_2m"),
            current.optInt("weather_code", 3),
            current.optInt("is_day", 1) == 1,
        )
    }

    fun line(temperature: Double, code: Int, day: Boolean): String {
        val (glyph, word) = words(code, day)
        return "$glyph ${temperature.roundToInt()}° $word"
    }

    /** Ask Open-Meteo. Throws when it cannot be reached or answers badly. */
    suspend fun fetch(place: Place): String? = withContext(Dispatchers.IO) {
        val connection = URL(url(place)).openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = 8_000
            connection.readTimeout = 8_000
            if (connection.responseCode != 200) {
                throw IllegalStateException("Open-Meteo answered ${connection.responseCode}")
            }
            line(JSONObject(connection.inputStream.bufferedReader().use { it.readText() }))
        } finally {
            connection.disconnect()
        }
    }
}
