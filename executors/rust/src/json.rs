//! A small JSON reader and writer. Objects keep their members' order, and
//! numbers keep their text, so a job's data goes back exactly as it came.

use std::fmt::Write as _;

#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Null,
    Bool(bool),
    /// A number, as its text.
    Num(String),
    Str(String),
    Arr(Vec<Value>),
    Obj(Vec<(String, Value)>),
}

const MAX_SAFE: f64 = 9_007_199_254_740_991.0;

impl Value {
    pub fn int(value: i64) -> Value {
        Value::Num(value.to_string())
    }

    pub fn str(text: impl Into<String>) -> Value {
        Value::Str(text.into())
    }

    /// An object from `(key, value)` pairs.
    pub fn obj<const N: usize>(members: [(&str, Value); N]) -> Value {
        Value::Obj(members.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
    }

    pub fn get(&self, key: &str) -> Option<&Value> {
        match self {
            Value::Obj(members) => members.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }

    pub fn has(&self, key: &str) -> bool {
        self.get(key).is_some()
    }

    /// Sets a member, in place when it is there and at the end when not.
    pub fn set(&mut self, key: &str, value: Value) {
        if let Value::Obj(members) = self {
            match members.iter_mut().find(|(k, _)| k == key) {
                Some(slot) => slot.1 = value,
                None => members.push((key.to_string(), value)),
            }
        }
    }

    pub fn remove(&mut self, key: &str) {
        if let Value::Obj(members) = self {
            members.retain(|(k, _)| k != key);
        }
    }

    pub fn as_str(&self) -> Option<&str> {
        match self {
            Value::Str(text) => Some(text),
            _ => None,
        }
    }

    pub fn as_arr(&self) -> Option<&Vec<Value>> {
        match self {
            Value::Arr(items) => Some(items),
            _ => None,
        }
    }

    pub fn is_obj(&self) -> bool {
        matches!(self, Value::Obj(_))
    }

    /// The number as a whole one within JavaScript's safe range, else `None`.
    pub fn safe_int(&self) -> Option<i64> {
        let Value::Num(text) = self else { return None };
        let value: f64 = text.parse().ok()?;
        (value.is_finite() && value.fract() == 0.0 && value.abs() <= MAX_SAFE).then_some(value as i64)
    }

    /// A string member, or `""`.
    pub fn s(&self, key: &str) -> &str {
        self.get(key).and_then(Value::as_str).unwrap_or("")
    }

    /// A whole-number member, or 0.
    pub fn n(&self, key: &str) -> i64 {
        self.get(key).and_then(Value::safe_int).unwrap_or(0)
    }

    /// Compact JSON, escaped as JavaScript's `JSON.stringify` escapes.
    pub fn write(&self) -> String {
        let mut out = String::new();
        self.write_into(&mut out);
        out
    }

    fn write_into(&self, out: &mut String) {
        match self {
            Value::Null => out.push_str("null"),
            Value::Bool(flag) => out.push_str(if *flag { "true" } else { "false" }),
            Value::Num(text) => out.push_str(text),
            Value::Str(text) => quote(out, text),
            Value::Arr(items) => {
                out.push('[');
                for (i, item) in items.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    item.write_into(out);
                }
                out.push(']');
            }
            Value::Obj(members) => {
                out.push('{');
                for (i, (key, value)) in members.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    quote(out, key);
                    out.push(':');
                    value.write_into(out);
                }
                out.push('}');
            }
        }
    }
}

fn quote(out: &mut String, text: &str) {
    out.push('"');
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

/// Parses JSON text; `Err` names what was wrong.
pub fn parse(text: &str) -> Result<Value, &'static str> {
    let mut reader = Reader { bytes: text.as_bytes(), at: 0 };
    reader.space();
    let value = reader.value(0)?;
    reader.space();
    if reader.at < reader.bytes.len() {
        return Err("Unexpected text after the value");
    }
    Ok(value)
}

struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl Reader<'_> {
    fn space(&mut self) {
        while self.at < self.bytes.len() && matches!(self.bytes[self.at], b' ' | b'\t' | b'\n' | b'\r') {
            self.at += 1;
        }
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.at).copied()
    }

    fn next(&mut self) -> Result<u8, &'static str> {
        let byte = self.peek().ok_or("Unexpected end")?;
        self.at += 1;
        Ok(byte)
    }

    fn word(&mut self, word: &[u8], value: Value) -> Result<Value, &'static str> {
        if self.bytes[self.at..].starts_with(word) {
            self.at += word.len();
            Ok(value)
        } else {
            Err("Unexpected character")
        }
    }

    fn value(&mut self, depth: usize) -> Result<Value, &'static str> {
        if depth > 256 {
            return Err("Nested too deep");
        }
        match self.peek().ok_or("Unexpected end")? {
            b'{' => self.object(depth),
            b'[' => self.array(depth),
            b'"' => Ok(Value::Str(self.string()?)),
            b't' => self.word(b"true", Value::Bool(true)),
            b'f' => self.word(b"false", Value::Bool(false)),
            b'n' => self.word(b"null", Value::Null),
            _ => self.number(),
        }
    }

    fn object(&mut self, depth: usize) -> Result<Value, &'static str> {
        let mut out = Value::Obj(Vec::new());
        self.at += 1;
        self.space();
        if self.peek() == Some(b'}') {
            self.at += 1;
            return Ok(out);
        }
        loop {
            self.space();
            if self.peek() != Some(b'"') {
                return Err("Expected a key");
            }
            let key = self.string()?;
            self.space();
            if self.next()? != b':' {
                return Err("Expected a colon");
            }
            self.space();
            let value = self.value(depth + 1)?;
            // A repeated key keeps its first place and its last value, as JSON.parse does.
            out.set(&key, value);
            self.space();
            match self.next()? {
                b'}' => return Ok(out),
                b',' => {}
                _ => return Err("Expected , or }"),
            }
        }
    }

    fn array(&mut self, depth: usize) -> Result<Value, &'static str> {
        let mut out = Vec::new();
        self.at += 1;
        self.space();
        if self.peek() == Some(b']') {
            self.at += 1;
            return Ok(Value::Arr(out));
        }
        loop {
            self.space();
            out.push(self.value(depth + 1)?);
            self.space();
            match self.next()? {
                b']' => return Ok(Value::Arr(out)),
                b',' => {}
                _ => return Err("Expected , or ]"),
            }
        }
    }

    fn hex4(&mut self) -> Result<u32, &'static str> {
        let digits = self.bytes.get(self.at..self.at + 4).ok_or("A short \\u escape")?;
        let text = std::str::from_utf8(digits).map_err(|_| "A bad \\u escape")?;
        let value = u32::from_str_radix(text, 16).map_err(|_| "A bad \\u escape")?;
        self.at += 4;
        Ok(value)
    }

    fn string(&mut self) -> Result<String, &'static str> {
        self.at += 1;
        let mut out = String::new();
        loop {
            let start = self.at;
            while self.at < self.bytes.len() && !matches!(self.bytes[self.at], b'"' | b'\\' | 0..=0x1f) {
                self.at += 1;
            }
            // The input is a &str, so this run of bytes is whole characters.
            out.push_str(std::str::from_utf8(&self.bytes[start..self.at]).map_err(|_| "Bad UTF-8")?);
            match self.next()? {
                b'"' => return Ok(out),
                b'\\' => {}
                _ => return Err("A control character in a string"),
            }
            match self.next()? {
                b'"' => out.push('"'),
                b'\\' => out.push('\\'),
                b'/' => out.push('/'),
                b'b' => out.push('\u{8}'),
                b'f' => out.push('\u{c}'),
                b'n' => out.push('\n'),
                b'r' => out.push('\r'),
                b't' => out.push('\t'),
                b'u' => {
                    let first = self.hex4()?;
                    let code = if (0xd800..0xdc00).contains(&first) && self.bytes[self.at..].starts_with(b"\\u") {
                        let back = self.at;
                        self.at += 2;
                        let second = self.hex4()?;
                        if (0xdc00..0xe000).contains(&second) {
                            0x10000 + ((first - 0xd800) << 10) + (second - 0xdc00)
                        } else {
                            self.at = back;
                            first
                        }
                    } else {
                        first
                    };
                    // A lone surrogate has no UTF-8 form: it reads as U+FFFD.
                    out.push(char::from_u32(code).unwrap_or('\u{fffd}'));
                }
                _ => return Err("A bad escape"),
            }
        }
    }

    fn digits(&mut self) -> usize {
        let start = self.at;
        while self.peek().is_some_and(|b| b.is_ascii_digit()) {
            self.at += 1;
        }
        self.at - start
    }

    fn number(&mut self) -> Result<Value, &'static str> {
        let start = self.at;
        if self.peek() == Some(b'-') {
            self.at += 1;
        }
        let first = self.at;
        let whole = self.digits();
        if whole == 0 || (self.bytes[first] == b'0' && whole > 1) {
            return Err("A bad number");
        }
        if self.peek() == Some(b'.') {
            self.at += 1;
            if self.digits() == 0 {
                return Err("A bad number");
            }
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            self.at += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.at += 1;
            }
            if self.digits() == 0 {
                return Err("A bad number");
            }
        }
        let text = std::str::from_utf8(&self.bytes[start..self.at]).map_err(|_| "A bad number")?;
        Ok(Value::Num(text.to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_and_keeps_number_text() {
        let text = r#"{"a":[1,2.50,-3e2,true,null],"b":"x\"\n\u0001é😀"}"#;
        let value = parse(text).unwrap();
        assert_eq!(value.write(), "{\"a\":[1,2.50,-3e2,true,null],\"b\":\"x\\\"\\n\\u0001é😀\"}");
    }

    #[test]
    fn refuses_what_json_parse_refuses() {
        for bad in ["", "01", "1.", "[1,]", "{\"a\":1,}", "'x'", "NaN", "\"\t\"", "[1] 2"] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn safe_ints() {
        assert_eq!(Value::Num("1.0".into()).safe_int(), Some(1));
        assert_eq!(Value::Num("1.5".into()).safe_int(), None);
        assert_eq!(Value::Num("9007199254740992".into()).safe_int(), None);
    }
}
