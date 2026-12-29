// A small JSON reader and writer for the executor. Objects read as
// LinkedHashMap<String, Any?>, arrays as List<Any?>, strings, Boolean, null,
// and numbers as Num, which keeps the number's text so a job's data goes
// back exactly as it came.

import java.math.BigDecimal

/** A JSON number, kept as its text. */
data class Num(val text: String) {
    /** The number as a Long when it is a whole one within JavaScript's safe range, else null. */
    fun safeLong(): Long? =
        try {
            val value = BigDecimal(text)
            if (value.signum() != 0 && value.stripTrailingZeros().scale() > 0) {
                null
            } else {
                value.longValueExact().takeIf { kotlin.math.abs(it) <= MAX_SAFE_INTEGER }
            }
        } catch (overflow: ArithmeticException) {
            null
        }

    companion object {
        /** The largest whole number JavaScript holds exactly. */
        const val MAX_SAFE_INTEGER = 9_007_199_254_740_991L

        fun of(value: Long) = Num(value.toString())

        fun of(value: Int) = Num(value.toString())
    }
}

/** Thrown for text that is not JSON. */
class JsonError(message: String) : Exception(message)

object Json {
    fun parse(text: String): Any? {
        val reader = Reader(text)
        reader.space()
        val value = reader.value(0)
        reader.space()
        if (reader.at < text.length) throw JsonError("Unexpected text after the value")
        return value
    }

    private class Reader(val text: String) {
        var at = 0

        fun space() {
            while (at < text.length && text[at] in " \t\n\r") at++
        }

        fun next(): Char {
            if (at >= text.length) throw JsonError("Unexpected end")
            return text[at++]
        }

        fun expect(word: String) {
            if (!text.startsWith(word, at)) throw JsonError("Unexpected character")
            at += word.length
        }

        fun value(depth: Int): Any? {
            if (depth > 256) throw JsonError("Nested too deep")
            if (at >= text.length) throw JsonError("Unexpected end")
            return when (text[at]) {
                '{' -> member(depth)
                '[' -> array(depth)
                '"' -> string()
                't' -> true.also { expect("true") }
                'f' -> false.also { expect("false") }
                'n' -> null.also { expect("null") }
                else -> number()
            }
        }

        fun member(depth: Int): Map<String, Any?> {
            val out = LinkedHashMap<String, Any?>()
            at++
            space()
            if (at < text.length && text[at] == '}') {
                at++
                return out
            }
            while (true) {
                space()
                if (at >= text.length || text[at] != '"') throw JsonError("Expected a key")
                val key = string()
                space()
                if (next() != ':') throw JsonError("Expected a colon")
                space()
                out[key] = value(depth + 1)
                space()
                when (next()) {
                    '}' -> return out
                    ',' -> continue
                    else -> throw JsonError("Expected , or }")
                }
            }
        }

        fun array(depth: Int): List<Any?> {
            val out = ArrayList<Any?>()
            at++
            space()
            if (at < text.length && text[at] == ']') {
                at++
                return out
            }
            while (true) {
                space()
                out.add(value(depth + 1))
                space()
                when (next()) {
                    ']' -> return out
                    ',' -> continue
                    else -> throw JsonError("Expected , or ]")
                }
            }
        }

        fun string(): String {
            at++
            val out = StringBuilder()
            while (true) {
                val c = next()
                if (c == '"') return out.toString()
                if (c < ' ') throw JsonError("A control character in a string")
                if (c != '\\') {
                    out.append(c)
                    continue
                }
                when (val escape = next()) {
                    '"', '\\', '/' -> out.append(escape)
                    'b' -> out.append('\b')
                    'f' -> out.append('\u000C')
                    'n' -> out.append('\n')
                    'r' -> out.append('\r')
                    't' -> out.append('\t')
                    'u' -> {
                        val hex = if (at + 4 <= text.length) text.substring(at, at + 4) else ""
                        if (hex.length != 4 || !hex.all { it in "0123456789abcdefABCDEF" }) throw JsonError("A bad \\u escape")
                        // A lone surrogate is kept, as JavaScript keeps it.
                        out.append(hex.toInt(16).toChar())
                        at += 4
                    }
                    else -> throw JsonError("A bad escape")
                }
            }
        }

        fun number(): Num {
            val start = at
            fun digits(): Int {
                val from = at
                while (at < text.length && text[at] in '0'..'9') at++
                return at - from
            }
            if (at < text.length && text[at] == '-') at++
            val first = at
            val whole = digits()
            if (whole == 0 || (text[first] == '0' && whole > 1)) throw JsonError("A bad number")
            if (at < text.length && text[at] == '.') {
                at++
                if (digits() == 0) throw JsonError("A bad number")
            }
            if (at < text.length && (text[at] == 'e' || text[at] == 'E')) {
                at++
                if (at < text.length && (text[at] == '+' || text[at] == '-')) at++
                if (digits() == 0) throw JsonError("A bad number")
            }
            return Num(text.substring(start, at))
        }
    }

    /** Writes a value as compact JSON, escaping as JavaScript's JSON.stringify does. */
    fun write(value: Any?): String = StringBuilder().also { write(it, value) }.toString()

    private fun write(out: StringBuilder, value: Any?) {
        when (value) {
            null -> out.append("null")
            is Num -> out.append(value.text)
            is Number, is Boolean -> out.append(value.toString())
            is String -> quote(out, value)
            is Map<*, *> -> {
                out.append('{')
                var first = true
                for ((key, item) in value) {
                    if (!first) out.append(',')
                    first = false
                    quote(out, key.toString())
                    out.append(':')
                    write(out, item)
                }
                out.append('}')
            }
            is List<*> -> {
                out.append('[')
                value.forEachIndexed { index, item ->
                    if (index > 0) out.append(',')
                    write(out, item)
                }
                out.append(']')
            }
            else -> quote(out, value.toString())
        }
    }

    private fun quote(out: StringBuilder, text: String) {
        out.append('"')
        for ((index, c) in text.withIndex()) {
            when (c) {
                '"' -> out.append("\\\"")
                '\\' -> out.append("\\\\")
                '\b' -> out.append("\\b")
                '\u000C' -> out.append("\\f")
                '\n' -> out.append("\\n")
                '\r' -> out.append("\\r")
                '\t' -> out.append("\\t")
                else -> {
                    val paired =
                        (c.isHighSurrogate() && index + 1 < text.length && text[index + 1].isLowSurrogate()) ||
                            (c.isLowSurrogate() && index > 0 && text[index - 1].isHighSurrogate())
                    if (c < ' ' || (c.isSurrogate() && !paired)) {
                        out.append(String.format("\\u%04x", c.code))
                    } else {
                        out.append(c)
                    }
                }
            }
        }
        out.append('"')
    }
}
