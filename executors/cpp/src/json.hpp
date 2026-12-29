// A small JSON reader and writer. Objects keep their members' order, and
// numbers keep their text, so a job's data goes back exactly as it came.
#pragma once

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <initializer_list>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace json {

struct Value {
  enum class Kind { Null, Bool, Num, Str, Arr, Obj };
  Kind kind = Kind::Null;
  bool flag = false;
  /// A number's text, or a string.
  std::string text;
  std::vector<Value> items;
  /// An object's keys, in order, beside `items`.
  std::vector<std::string> keys;

  static Value null() { return {}; }
  static Value boolean(bool b) {
    Value v;
    v.kind = Kind::Bool;
    v.flag = b;
    return v;
  }
  static Value integer(std::int64_t n) {
    Value v;
    v.kind = Kind::Num;
    v.text = std::to_string(n);
    return v;
  }
  static Value str(std::string s) {
    Value v;
    v.kind = Kind::Str;
    v.text = std::move(s);
    return v;
  }
  static Value arr(std::vector<Value> items = {}) {
    Value v;
    v.kind = Kind::Arr;
    v.items = std::move(items);
    return v;
  }
  static Value obj(std::initializer_list<std::pair<const char*, Value>> members = {}) {
    Value v;
    v.kind = Kind::Obj;
    for (const auto& [key, value] : members) v.set(key, value);
    return v;
  }

  bool is_obj() const { return kind == Kind::Obj; }
  bool is_str() const { return kind == Kind::Str; }
  bool is_num() const { return kind == Kind::Num; }
  bool is_null() const { return kind == Kind::Null; }

  const Value* get(std::string_view key) const {
    if (kind != Kind::Obj) return nullptr;
    for (std::size_t i = 0; i < keys.size(); ++i)
      if (keys[i] == key) return &items[i];
    return nullptr;
  }
  bool has(std::string_view key) const { return get(key) != nullptr; }

  /// Sets a member, in place when it is there and at the end when not.
  void set(std::string_view key, Value value) {
    for (std::size_t i = 0; i < keys.size(); ++i)
      if (keys[i] == key) {
        items[i] = std::move(value);
        return;
      }
    keys.emplace_back(key);
    items.push_back(std::move(value));
  }

  void remove(std::string_view key) {
    for (std::size_t i = 0; i < keys.size(); ++i)
      if (keys[i] == key) {
        keys.erase(keys.begin() + static_cast<std::ptrdiff_t>(i));
        items.erase(items.begin() + static_cast<std::ptrdiff_t>(i));
        return;
      }
  }

  /// The number as a whole one within JavaScript's safe range.
  std::optional<std::int64_t> safe_int() const {
    if (kind != Kind::Num) return std::nullopt;
    char* end = nullptr;
    const double value = std::strtod(text.c_str(), &end);
    if (!std::isfinite(value) || std::floor(value) != value || std::fabs(value) > 9007199254740991.0)
      return std::nullopt;
    return static_cast<std::int64_t>(value);
  }

  /// A string member, or "".
  std::string s(std::string_view key) const {
    const Value* v = get(key);
    return v && v->is_str() ? v->text : std::string();
  }
  /// A whole-number member, or 0.
  std::int64_t n(std::string_view key) const {
    const Value* v = get(key);
    return v ? v->safe_int().value_or(0) : 0;
  }
  /// A member, or null.
  Value at(std::string_view key) const {
    const Value* v = get(key);
    return v ? *v : Value();
  }

  std::string write() const {
    std::string out;
    write_into(out);
    return out;
  }

 private:
  static void quote(std::string& out, const std::string& text) {
    out.push_back('"');
    for (const char c : text) {
      switch (c) {
        case '"': out += "\\\""; break;
        case '\\': out += "\\\\"; break;
        case '\b': out += "\\b"; break;
        case '\f': out += "\\f"; break;
        case '\n': out += "\\n"; break;
        case '\r': out += "\\r"; break;
        case '\t': out += "\\t"; break;
        default:
          if (static_cast<unsigned char>(c) < 0x20) {
            char escape[8];
            std::snprintf(escape, sizeof escape, "\\u%04x", static_cast<unsigned>(c));
            out += escape;
          } else {
            out.push_back(c);
          }
      }
    }
    out.push_back('"');
  }

  void write_into(std::string& out) const {
    switch (kind) {
      case Kind::Null: out += "null"; break;
      case Kind::Bool: out += flag ? "true" : "false"; break;
      case Kind::Num: out += text; break;
      case Kind::Str: quote(out, text); break;
      case Kind::Arr:
        out.push_back('[');
        for (std::size_t i = 0; i < items.size(); ++i) {
          if (i) out.push_back(',');
          items[i].write_into(out);
        }
        out.push_back(']');
        break;
      case Kind::Obj:
        out.push_back('{');
        for (std::size_t i = 0; i < items.size(); ++i) {
          if (i) out.push_back(',');
          quote(out, keys[i]);
          out.push_back(':');
          items[i].write_into(out);
        }
        out.push_back('}');
        break;
    }
  }
};

/// Thrown for text that is not JSON.
struct ParseError : std::runtime_error {
  using std::runtime_error::runtime_error;
};

class Reader {
 public:
  explicit Reader(std::string_view text) : text_(text) {}

  Value document() {
    space();
    Value value = read(0);
    space();
    if (at_ != text_.size()) throw ParseError("Unexpected text after the value");
    return value;
  }

 private:
  std::string_view text_;
  std::size_t at_ = 0;

  bool more() const { return at_ < text_.size(); }
  char peek() const { return more() ? text_[at_] : '\0'; }
  char next() {
    if (!more()) throw ParseError("Unexpected end");
    return text_[at_++];
  }
  void space() {
    while (more() && (peek() == ' ' || peek() == '\t' || peek() == '\n' || peek() == '\r')) ++at_;
  }
  void word(std::string_view w) {
    if (text_.substr(at_, w.size()) != w) throw ParseError("Unexpected character");
    at_ += w.size();
  }

  Value read(int depth) {
    if (depth > 256) throw ParseError("Nested too deep");
    if (!more()) throw ParseError("Unexpected end");
    switch (peek()) {
      case '{': return object(depth);
      case '[': return array(depth);
      case '"': return Value::str(string());
      case 't': word("true"); return Value::boolean(true);
      case 'f': word("false"); return Value::boolean(false);
      case 'n': word("null"); return Value::null();
      default: return number();
    }
  }

  Value object(int depth) {
    Value out = Value::obj();
    ++at_;
    space();
    if (peek() == '}') {
      ++at_;
      return out;
    }
    for (;;) {
      space();
      if (peek() != '"') throw ParseError("Expected a key");
      std::string key = string();
      space();
      if (next() != ':') throw ParseError("Expected a colon");
      space();
      // A repeated key keeps its first place and its last value, as JSON.parse does.
      out.set(key, read(depth + 1));
      space();
      const char c = next();
      if (c == '}') return out;
      if (c != ',') throw ParseError("Expected , or }");
    }
  }

  Value array(int depth) {
    Value out = Value::arr();
    ++at_;
    space();
    if (peek() == ']') {
      ++at_;
      return out;
    }
    for (;;) {
      space();
      out.items.push_back(read(depth + 1));
      space();
      const char c = next();
      if (c == ']') return out;
      if (c != ',') throw ParseError("Expected , or ]");
    }
  }

  unsigned hex4() {
    if (at_ + 4 > text_.size()) throw ParseError("A short \\u escape");
    unsigned value = 0;
    for (int i = 0; i < 4; ++i) {
      const char c = text_[at_ + i];
      const int d = (c >= '0' && c <= '9') ? c - '0' : (c >= 'a' && c <= 'f') ? c - 'a' + 10 : (c >= 'A' && c <= 'F') ? c - 'A' + 10 : -1;
      if (d < 0) throw ParseError("A bad \\u escape");
      value = value << 4 | static_cast<unsigned>(d);
    }
    at_ += 4;
    return value;
  }

  static void utf8(std::string& out, unsigned code) {
    if (code < 0x80) {
      out.push_back(static_cast<char>(code));
    } else if (code < 0x800) {
      out.push_back(static_cast<char>(0xc0 | code >> 6));
      out.push_back(static_cast<char>(0x80 | (code & 0x3f)));
    } else if (code < 0x10000) {
      out.push_back(static_cast<char>(0xe0 | code >> 12));
      out.push_back(static_cast<char>(0x80 | (code >> 6 & 0x3f)));
      out.push_back(static_cast<char>(0x80 | (code & 0x3f)));
    } else {
      out.push_back(static_cast<char>(0xf0 | code >> 18));
      out.push_back(static_cast<char>(0x80 | (code >> 12 & 0x3f)));
      out.push_back(static_cast<char>(0x80 | (code >> 6 & 0x3f)));
      out.push_back(static_cast<char>(0x80 | (code & 0x3f)));
    }
  }

  std::string string() {
    ++at_;
    std::string out;
    for (;;) {
      const char c = next();
      if (c == '"') return out;
      if (static_cast<unsigned char>(c) < 0x20) throw ParseError("A control character in a string");
      if (c != '\\') {
        out.push_back(c);
        continue;
      }
      switch (next()) {
        case '"': out.push_back('"'); break;
        case '\\': out.push_back('\\'); break;
        case '/': out.push_back('/'); break;
        case 'b': out.push_back('\b'); break;
        case 'f': out.push_back('\f'); break;
        case 'n': out.push_back('\n'); break;
        case 'r': out.push_back('\r'); break;
        case 't': out.push_back('\t'); break;
        case 'u': {
          unsigned code = hex4();
          if (code >= 0xd800 && code < 0xdc00 && text_.substr(at_, 2) == "\\u") {
            const std::size_t back = at_;
            at_ += 2;
            const unsigned low = hex4();
            if (low >= 0xdc00 && low < 0xe000) {
              code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
            } else {
              at_ = back;
            }
          }
          // A lone surrogate has no UTF-8 form: it reads as U+FFFD.
          if (code >= 0xd800 && code < 0xe000) code = 0xfffd;
          utf8(out, code);
          break;
        }
        default: throw ParseError("A bad escape");
      }
    }
  }

  std::size_t digits() {
    const std::size_t start = at_;
    while (more() && peek() >= '0' && peek() <= '9') ++at_;
    return at_ - start;
  }

  Value number() {
    const std::size_t start = at_;
    if (peek() == '-') ++at_;
    const std::size_t first = at_;
    const std::size_t whole = digits();
    if (whole == 0 || (text_[first] == '0' && whole > 1)) throw ParseError("A bad number");
    if (peek() == '.') {
      ++at_;
      if (digits() == 0) throw ParseError("A bad number");
    }
    if (peek() == 'e' || peek() == 'E') {
      ++at_;
      if (peek() == '+' || peek() == '-') ++at_;
      if (digits() == 0) throw ParseError("A bad number");
    }
    Value v;
    v.kind = Value::Kind::Num;
    v.text = std::string(text_.substr(start, at_ - start));
    return v;
  }
};

inline Value parse(std::string_view text) { return Reader(text).document(); }

/// JavaScript's string length: UTF-16 code units, which the protocol's limits count.
inline std::size_t units(std::string_view text) {
  std::size_t count = 0;
  for (const char c : text) {
    const auto byte = static_cast<unsigned char>(c);
    if ((byte & 0xc0) != 0x80) count += byte >= 0xf0 ? 2 : 1;
  }
  return count;
}

/// Whether the bytes are well-formed UTF-8.
inline bool valid_utf8(std::string_view text) {
  std::size_t i = 0;
  while (i < text.size()) {
    const auto byte = static_cast<unsigned char>(text[i]);
    std::size_t extra = 0;
    if (byte >= 0x80) {
      if ((byte >> 5) == 6) extra = 1;
      else if ((byte >> 4) == 14) extra = 2;
      else if ((byte >> 3) == 30) extra = 3;
      else return false;
    }
    if (i + extra >= text.size()) return false;
    unsigned code = extra == 0 ? byte : extra == 1 ? byte & 0x1f : extra == 2 ? byte & 0x0f : byte & 0x07;
    for (std::size_t j = 1; j <= extra; ++j) {
      const auto next = static_cast<unsigned char>(text[i + j]);
      if ((next & 0xc0) != 0x80) return false;
      code = code << 6 | (next & 0x3f);
    }
    const unsigned least[] = {0, 0x80, 0x800, 0x10000};
    if (code < least[extra] || code > 0x10ffff || (code >= 0xd800 && code < 0xe000)) return false;
    i += extra + 1;
  }
  return true;
}

}  // namespace json
