import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * A small JSON reader and writer for the executor. Objects read as
 * {@code LinkedHashMap<String, Object>}, arrays as {@code List<Object>},
 * strings, {@code Boolean}, {@code null}, and numbers as {@link Num}, which
 * keeps the number's text so a job's data goes back exactly as it came.
 */
final class Json {
  private Json() {}

  /** A JSON number, kept as its text. */
  record Num(String text) {
    static Num of(long value) {
      return new Num(Long.toString(value));
    }

    BigDecimal decimal() {
      return new BigDecimal(text);
    }

    /** The number as a {@code long} when it is a whole one within JavaScript's safe range, else {@code null}. */
    Long safeLong() {
      try {
        BigDecimal value = decimal();
        if (value.signum() != 0 && value.stripTrailingZeros().scale() > 0) {
          return null;
        }
        long whole = value.longValueExact();
        return Math.abs(whole) <= 9_007_199_254_740_991L ? whole : null;
      } catch (ArithmeticException error) {
        return null;
      }
    }
  }

  /** Thrown for text that is not JSON. */
  static final class ParseError extends Exception {
    private static final long serialVersionUID = 1L;

    ParseError(String message) {
      super(message);
    }
  }

  static Object parse(String text) throws ParseError {
    Reader reader = new Reader(text);
    reader.space();
    Object value = reader.value(0);
    reader.space();
    if (reader.at < text.length()) {
      throw new ParseError("Unexpected text after the value");
    }
    return value;
  }

  private static final class Reader {
    final String text;
    int at;

    Reader(String text) {
      this.text = text;
    }

    void space() {
      while (at < text.length() && " \t\n\r".indexOf(text.charAt(at)) >= 0) {
        at++;
      }
    }

    char next() throws ParseError {
      if (at >= text.length()) {
        throw new ParseError("Unexpected end");
      }
      return text.charAt(at++);
    }

    void expect(String word) throws ParseError {
      if (!text.startsWith(word, at)) {
        throw new ParseError("Unexpected character");
      }
      at += word.length();
    }

    Object value(int depth) throws ParseError {
      if (depth > 256) {
        throw new ParseError("Nested too deep");
      }
      if (at >= text.length()) {
        throw new ParseError("Unexpected end");
      }
      char c = text.charAt(at);
      switch (c) {
        case '{':
          return object(depth);
        case '[':
          return array(depth);
        case '"':
          return string();
        case 't':
          expect("true");
          return Boolean.TRUE;
        case 'f':
          expect("false");
          return Boolean.FALSE;
        case 'n':
          expect("null");
          return null;
        default:
          return number();
      }
    }

    Map<String, Object> object(int depth) throws ParseError {
      Map<String, Object> out = new LinkedHashMap<>();
      at++;
      space();
      if (at < text.length() && text.charAt(at) == '}') {
        at++;
        return out;
      }
      while (true) {
        space();
        if (at >= text.length() || text.charAt(at) != '"') {
          throw new ParseError("Expected a key");
        }
        String key = string();
        space();
        if (next() != ':') {
          throw new ParseError("Expected a colon");
        }
        space();
        out.put(key, value(depth + 1));
        space();
        char c = next();
        if (c == '}') {
          return out;
        }
        if (c != ',') {
          throw new ParseError("Expected , or }");
        }
      }
    }

    List<Object> array(int depth) throws ParseError {
      List<Object> out = new ArrayList<>();
      at++;
      space();
      if (at < text.length() && text.charAt(at) == ']') {
        at++;
        return out;
      }
      while (true) {
        space();
        out.add(value(depth + 1));
        space();
        char c = next();
        if (c == ']') {
          return out;
        }
        if (c != ',') {
          throw new ParseError("Expected , or ]");
        }
      }
    }

    String string() throws ParseError {
      at++;
      StringBuilder out = new StringBuilder();
      while (true) {
        char c = next();
        if (c == '"') {
          return out.toString();
        }
        if (c < 0x20) {
          throw new ParseError("A control character in a string");
        }
        if (c != '\\') {
          out.append(c);
          continue;
        }
        char e = next();
        switch (e) {
          case '"', '\\', '/' -> out.append(e);
          case 'b' -> out.append('\b');
          case 'f' -> out.append('\f');
          case 'n' -> out.append('\n');
          case 'r' -> out.append('\r');
          case 't' -> out.append('\t');
          case 'u' -> {
            if (at + 4 > text.length()) {
              throw new ParseError("A short \\u escape");
            }
            try {
              out.append((char) Integer.parseInt(text.substring(at, at + 4), 16));
            } catch (NumberFormatException error) {
              throw new ParseError("A bad \\u escape");
            }
            at += 4;
          }
          default -> throw new ParseError("A bad escape");
        }
      }
    }

    Num number() throws ParseError {
      int start = at;
      if (at < text.length() && text.charAt(at) == '-') {
        at++;
      }
      int digits = at;
      while (at < text.length() && Character.isDigit(text.charAt(at)) && text.charAt(at) < 128) {
        at++;
      }
      if (at == digits || (text.charAt(digits) == '0' && at - digits > 1)) {
        throw new ParseError("A bad number");
      }
      if (at < text.length() && text.charAt(at) == '.') {
        at++;
        int fraction = at;
        while (at < text.length() && text.charAt(at) >= '0' && text.charAt(at) <= '9') {
          at++;
        }
        if (at == fraction) {
          throw new ParseError("A bad number");
        }
      }
      if (at < text.length() && (text.charAt(at) == 'e' || text.charAt(at) == 'E')) {
        at++;
        if (at < text.length() && (text.charAt(at) == '+' || text.charAt(at) == '-')) {
          at++;
        }
        int exponent = at;
        while (at < text.length() && text.charAt(at) >= '0' && text.charAt(at) <= '9') {
          at++;
        }
        if (at == exponent) {
          throw new ParseError("A bad number");
        }
      }
      return new Num(text.substring(start, at));
    }
  }

  /** Writes a value as compact JSON, escaping as JavaScript's {@code JSON.stringify} does. */
  static String write(Object value) {
    StringBuilder out = new StringBuilder();
    write(out, value);
    return out.toString();
  }

  @SuppressWarnings("unchecked")
  private static void write(StringBuilder out, Object value) {
    if (value == null) {
      out.append("null");
    } else if (value instanceof Num num) {
      out.append(num.text());
    } else if (value instanceof Number number) {
      out.append(number.toString());
    } else if (value instanceof Boolean flag) {
      out.append(flag);
    } else if (value instanceof String text) {
      quote(out, text);
    } else if (value instanceof Map<?, ?> map) {
      out.append('{');
      boolean first = true;
      for (Map.Entry<String, Object> entry : ((Map<String, Object>) map).entrySet()) {
        if (!first) {
          out.append(',');
        }
        first = false;
        quote(out, entry.getKey());
        out.append(':');
        write(out, entry.getValue());
      }
      out.append('}');
    } else if (value instanceof List<?> list) {
      out.append('[');
      for (int index = 0; index < list.size(); index++) {
        if (index > 0) {
          out.append(',');
        }
        write(out, list.get(index));
      }
      out.append(']');
    } else {
      quote(out, value.toString());
    }
  }

  private static void quote(StringBuilder out, String text) {
    out.append('"');
    for (int index = 0; index < text.length(); index++) {
      char c = text.charAt(index);
      switch (c) {
        case '"' -> out.append("\\\"");
        case '\\' -> out.append("\\\\");
        case '\b' -> out.append("\\b");
        case '\f' -> out.append("\\f");
        case '\n' -> out.append("\\n");
        case '\r' -> out.append("\\r");
        case '\t' -> out.append("\\t");
        default -> {
          boolean lone =
              Character.isSurrogate(c)
                  && !(Character.isHighSurrogate(c)
                          && index + 1 < text.length()
                          && Character.isLowSurrogate(text.charAt(index + 1))
                      || Character.isLowSurrogate(c)
                          && index > 0
                          && Character.isHighSurrogate(text.charAt(index - 1)));
          if (c < 0x20 || lone) {
            out.append(String.format("\\u%04x", (int) c));
          } else {
            out.append(c);
          }
        }
      }
    }
    out.append('"');
  }
}
