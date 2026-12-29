package main

import (
	"bytes"
	"encoding/json"
)

// Field is one member of an Object.
type Field struct {
	Key   string
	Value any
}

// Object is a JSON object that keeps its members in the order they were
// written, so an answer reads as the protocol's transcripts do ("op" first).
type Object []Field

// MarshalJSON writes the members in order.
func (o Object) MarshalJSON() ([]byte, error) {
	var buf bytes.Buffer
	buf.WriteByte('{')
	for i, field := range o {
		if i > 0 {
			buf.WriteByte(',')
		}
		key, err := marshal(field.Key)
		if err != nil {
			return nil, err
		}
		buf.Write(key)
		buf.WriteByte(':')
		value, err := marshal(field.Value)
		if err != nil {
			return nil, err
		}
		buf.Write(value)
	}
	buf.WriteByte('}')
	return buf.Bytes(), nil
}

// With is the object with key set to value: replaced where it is, or added at the end.
func (o Object) With(key string, value any) Object {
	out := make(Object, 0, len(o)+1)
	found := false
	for _, field := range o {
		if field.Key == key {
			out = append(out, Field{key, value})
			found = true
		} else {
			out = append(out, field)
		}
	}
	if !found {
		out = append(out, Field{key, value})
	}
	return out
}

// Without is the object without key.
func (o Object) Without(key string) Object {
	out := make(Object, 0, len(o))
	for _, field := range o {
		if field.Key != key {
			out = append(out, field)
		}
	}
	return out
}

// Get is the value at key, and whether it is there.
func (o Object) Get(key string) (any, bool) {
	for _, field := range o {
		if field.Key == key {
			return field.Value, true
		}
	}
	return nil, false
}

// marshal writes JSON without escaping <, > and &, which nothing here needs.
func marshal(value any) ([]byte, error) {
	var buf bytes.Buffer
	encoder := json.NewEncoder(&buf)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(value); err != nil {
		return nil, err
	}
	return bytes.TrimRight(buf.Bytes(), "\n"), nil
}

// mustMarshal is marshal for values this program built, which always encode.
func mustMarshal(value any) []byte {
	out, err := marshal(value)
	if err != nil {
		panic(err)
	}
	return out
}
