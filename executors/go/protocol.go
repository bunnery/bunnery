package main

// The protocol's pieces that do not depend on a transport: signing and
// verifying, the replay cache, stream frames, the stream negotiation, and
// the messages' validation.

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"unicode/utf8"
)

// The signature's replay window, either way, in ms.
const windowMs = 300_000

var (
	// An id the answer may echo, and the pattern a bodyless request's id has.
	idPattern        = regexp.MustCompile(`^[\w.:~-]{1,200}$`)
	tPattern         = regexp.MustCompile(`^\d{1,12}$`)
	v1Pattern        = regexp.MustCompile(`^[\da-fA-F]{64}$`)
	elementPattern   = regexp.MustCompile(`^[a-z][a-z0-9]*$`)
	fencePattern     = regexp.MustCompile(`^\S+:\d{1,16}$`)
	lastEventPattern = regexp.MustCompile(`^(?:0|[1-9]\d{0,15})$`)
)

// hmacSHA256 is HMAC-SHA256 of payload under key.
func hmacSHA256(key string, payload []byte) []byte {
	mac := hmac.New(sha256.New, []byte(key))
	mac.Write(payload)
	return mac.Sum(nil)
}

// payloadOf is `t "." label "." body`: what a signature covers.
func payloadOf(t, label string, body []byte) []byte {
	out := make([]byte, 0, len(t)+len(label)+2+len(body))
	out = append(out, t...)
	out = append(out, '.')
	out = append(out, label...)
	out = append(out, '.')
	return append(out, body...)
}

// labelOf is the signature's label for a direction: q for a request, r for a response.
func labelOf(direction string) string {
	if direction == "request" {
		return "q"
	}
	return "r"
}

// isIDToken reports whether a body is nothing but an id token, which a bodyless request could also sign.
func isIDToken(body []byte) bool {
	return len(body) > 0 && len(body) <= 200 && idPattern.Match(body)
}

// sign signs a body or, with body nil, a bodyless request's id, as a
// request or a response, at nowMs. The first secret signs.
func sign(body []byte, direction string, secrets []string, nowMs int64, id string) string {
	t := strconv.FormatInt(floorDiv(nowMs, 1000), 10)
	signed := body
	if body == nil {
		signed = []byte(id)
	}
	mac := hmacSHA256(secrets[0], payloadOf(t, labelOf(direction), signed))
	return "t=" + t + ",v1=" + hex.EncodeToString(mac)
}

// floorDiv is a / b rounded down, as Math.floor does.
func floorDiv(a, b int64) int64 {
	q := a / b
	if (a%b != 0) && ((a < 0) != (b < 0)) {
		q--
	}
	return q
}

// signature is a parsed bun-jobs-signature header.
type signature struct {
	t    string
	macs [][]byte
}

// parseSignature reads a signature header, or answers false when it does not parse.
func parseSignature(header string, present bool) (signature, bool) {
	var parsed signature
	if !present || len(header) > 1024 {
		return parsed, false
	}
	seenT := false
	for _, element := range strings.Split(header, ",") {
		equals := strings.Index(element, "=")
		if equals < 0 {
			return parsed, false
		}
		name := strings.TrimSpace(element[:equals])
		value := strings.TrimSpace(element[equals+1:])
		switch {
		case name == "t":
			if seenT || !tPattern.MatchString(value) {
				return parsed, false
			}
			seenT = true
			parsed.t = value
		case name == "v1":
			if !v1Pattern.MatchString(value) || len(parsed.macs) == 8 {
				return parsed, false
			}
			mac, _ := hex.DecodeString(value)
			parsed.macs = append(parsed.macs, mac)
		case !elementPattern.MatchString(name):
			return parsed, false
		}
		// Another scheme's element (`v2=`) is skipped.
	}
	return parsed, seenT && len(parsed.macs) > 0
}

// verdict is what verify decided: ok, or a code with its detail.
type verdict struct {
	ok     bool
	code   string
	detail string
	// skewMs is set for SIGNATURE_TIMESTAMP.
	skewMs *int64
}

// replayCache holds each accepted signature's MAC until its t leaves the window.
type replayCache struct {
	mu   sync.Mutex
	seen map[string]int64
}

var seen = &replayCache{seen: map[string]int64{}}

// verify checks a signature over a body or, with body nil, a bodyless
// request's id. With cache set, an accepted signature is remembered and its
// second use refused as REPLAYED.
func verify(body []byte, header string, present bool, direction string, secrets []string, nowMs int64, id string, cache *replayCache) verdict {
	parsed, ok := parseSignature(header, present)
	if !ok {
		return verdict{code: "SIGNATURE_MISSING", detail: "No bun-jobs-signature header, or one that does not parse"}
	}
	signed := body
	if body == nil {
		if !idPattern.MatchString(id) {
			return verdict{code: "SIGNATURE_MISSING", detail: "A bodyless request is signed over its bun-jobs-id, and it has none"}
		}
		signed = []byte(id)
	} else if isIDToken(signed) {
		return verdict{code: "SIGNATURE_INVALID", detail: "A body that is a bare id token is refused"}
	}
	payload := payloadOf(parsed.t, labelOf(direction), signed)
	matched := false
	nonce := ""
	for index, key := range secrets {
		expected := hmacSHA256(key, payload)
		if index == 0 {
			nonce = hex.EncodeToString(expected)
		}
		for _, sent := range parsed.macs {
			if hmac.Equal(expected, sent) {
				matched = true
			}
		}
		if matched {
			break
		}
	}
	if !matched {
		return verdict{code: "SIGNATURE_INVALID", detail: "The signature matches no configured key"}
	}
	t, _ := strconv.ParseInt(parsed.t, 10, 64)
	skewMs := nowMs - t*1000
	if skewMs > windowMs || skewMs < -windowMs {
		return verdict{
			code:   "SIGNATURE_TIMESTAMP",
			detail: fmt.Sprintf("The signature is %d s from this clock", jsRound(float64(skewMs)/1000)),
			skewMs: &skewMs,
		}
	}
	if cache != nil {
		cache.mu.Lock()
		defer cache.mu.Unlock()
		for key, until := range cache.seen {
			if until <= nowMs {
				delete(cache.seen, key)
			}
		}
		if _, replayed := cache.seen[nonce]; replayed {
			return verdict{code: "REPLAYED", detail: "This signature was already used"}
		}
		cache.seen[nonce] = t*1000 + windowMs + 1
	}
	return verdict{ok: true}
}

// jsRound rounds as JavaScript's Math.round does: halves up.
func jsRound(value float64) int64 {
	return int64(math.Floor(value + 0.5))
}

// secretHash is the handshake's secretHash: SHA-256 of the first secret, in hex.
func secretHash(secret string) string {
	sum := sha256.Sum256([]byte(secret))
	return hex.EncodeToString(sum[:])
}

// frame is one http-stream frame line, `BJ1 seq ack mac json`, MAC'd under sid in direction dir.
func frame(sid string, seq int64, json string, secret string, dir string, ack int64) string {
	base := fmt.Sprintf("BJ1\n%s\n%s\n%d\n%d\n%s", sid, dir, seq, ack, json)
	mac := base64.RawURLEncoding.EncodeToString(hmacSHA256(secret, []byte(base)))
	return fmt.Sprintf("BJ1 %d %d %s %s", seq, ack, mac, json)
}

// streamChunk is one frame as the format writes it.
func streamChunk(format string, seq int64, op string, line string) string {
	if format == "sse" {
		return fmt.Sprintf("id: %d\nevent: %s\ndata: %s\n\n", seq, op, line)
	}
	return line + "\n"
}

// negotiateStream is the stream format an accept header asks for: sse, ndjson, or "" for a plain answer.
func negotiateStream(accept string) string {
	if accept == "" {
		return ""
	}
	weights := map[string]float64{"text/event-stream": 0, "application/x-ndjson": 0, "application/json": 0}
	for _, part := range strings.Split(accept, ",") {
		pieces := strings.Split(part, ";")
		q := 1.0
		for _, param := range pieces[1:] {
			pair := strings.Split(param, "=")
			if strings.ToLower(strings.TrimSpace(pair[0])) != "q" {
				continue
			}
			q = math.NaN()
			if len(pair) > 1 {
				q = jsNumber(strings.TrimSpace(pair[1]))
			}
			if math.IsNaN(q) || q < 0 || q > 1 {
				q = 0
			}
		}
		key := strings.ToLower(strings.TrimSpace(pieces[0]))
		if weight, known := weights[key]; known {
			weights[key] = math.Max(weight, q)
		}
	}
	sse, ndjson, plain := weights["text/event-stream"], weights["application/x-ndjson"], weights["application/json"]
	if sse > 0 && sse >= ndjson && sse > plain {
		return "sse"
	}
	if ndjson > 0 && ndjson > plain {
		return "ndjson"
	}
	return ""
}

// jsNumber reads a number as JavaScript's Number() does for the forms a header holds: "" is 0, junk NaN.
func jsNumber(text string) float64 {
	if text == "" {
		return 0
	}
	value, err := strconv.ParseFloat(text, 64)
	if err != nil {
		return math.NaN()
	}
	return value
}

// ── JSON in ──────────────────────────────────────────────────────────────

// parseJSON reads one UTF-8 JSON value, keeping numbers as their text.
func parseJSON(raw []byte) (any, bool) {
	if !utf8.Valid(raw) {
		return nil, false
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var value any
	if err := decoder.Decode(&value); err != nil {
		return nil, false
	}
	if _, err := decoder.Token(); err != io.EOF {
		return nil, false
	}
	return value, true
}

// asObject is value as a JSON object, when it is one.
func asObject(value any) (map[string]any, bool) {
	object, ok := value.(map[string]any)
	return object, ok
}

// asInt is value as a safe integer (as Number.isSafeInteger reads it), when it is one.
func asInt(value any) (int64, bool) {
	number, ok := value.(json.Number)
	if !ok {
		return 0, false
	}
	float, err := strconv.ParseFloat(string(number), 64)
	if err != nil || math.Trunc(float) != float || math.Abs(float) > 9_007_199_254_740_991 {
		return 0, false
	}
	return int64(float), true
}

// asString is value as a string, when it is one.
func asString(value any) (string, bool) {
	text, ok := value.(string)
	return text, ok
}

// units is a string's length as JavaScript counts it, in UTF-16 code units.
func units(text string) int {
	count := 0
	for _, r := range text {
		if r > 0xFFFF {
			count += 2
		} else {
			count++
		}
	}
	return count
}

// ── Validation ───────────────────────────────────────────────────────────

// validator collects a message's issues.
type validator struct {
	issues []any
}

func (v *validator) fail(path, message string) {
	v.issues = append(v.issues, Object{{"target", "body"}, {"path", path}, {"message", message}})
}

// ident checks a non-empty string of at most max UTF-16 units (max 0: no limit).
func (v *validator) ident(value any, path string, max int) {
	text, ok := asString(value)
	if !ok || text == "" || (max > 0 && units(text) > max) {
		v.fail(path, "Expected a non-empty string")
	}
}

// number checks a safe integer of at least min.
func (v *validator) number(value any, path string, min int64) {
	if n, ok := asInt(value); !ok || n < min {
		v.fail(path, fmt.Sprintf("Expected a whole number of at least %d", min))
	}
}

// optional runs check when key is in object.
func optional(object map[string]any, key string, check func(value any)) {
	if value, ok := object[key]; ok {
		check(value)
	}
}

func (v *validator) jobRefs(value any, path string) {
	list, ok := value.([]any)
	if !ok || len(list) == 0 {
		v.fail(path, "Expected a non-empty array")
		return
	}
	for index, entry := range list {
		at := fmt.Sprintf("%s.%d", path, index)
		ref, ok := asObject(entry)
		queue, queueOK := asObject(ref["queue"])
		if !ok || !queueOK {
			v.fail(at, "Expected { queue: { ns, queue }, job, attempt }")
			continue
		}
		v.ident(queue["ns"], at+".queue.ns", 0)
		v.ident(queue["queue"], at+".queue.queue", 0)
		v.ident(ref["job"], at+".job", 191)
		v.number(ref["attempt"], at+".attempt", 1)
	}
}

// validate checks a message against its op's schema; it answers the issues, empty when it fits.
func validate(message map[string]any) []any {
	v := &validator{}
	if n, ok := asInt(message["v"]); !ok || n != 1 {
		v.fail("v", "Expected 1")
	}
	v.ident(message["id"], "id", 0)
	optional(message, "at", func(value any) { v.number(value, "at", 0) })
	switch message["op"] {
	case "invoke":
		v.number(message["now"], "now", 0)
		v.number(message["deadlineAt"], "deadlineAt", 0)
		v.ident(message["namespace"], "namespace", 0)
		v.ident(message["queue"], "queue", 0)
		if worker, ok := asObject(message["worker"]); !ok {
			v.fail("worker", "Expected { id, key }")
		} else {
			v.ident(worker["id"], "worker.id", 0)
			v.ident(worker["key"], "worker.key", 0)
		}
		optional(message, "kind", func(value any) {
			if value != "job" && value != "run" {
				v.fail("kind", `Expected "job" or "run"`)
			}
		})
		jobs, ok := message["jobs"].([]any)
		if !ok || len(jobs) == 0 {
			v.fail("jobs", "Expected a non-empty array")
			break
		}
		for index, entry := range jobs {
			at := fmt.Sprintf("jobs.%d", index)
			job, ok := asObject(entry)
			if !ok {
				v.fail(at, "Expected an object")
				continue
			}
			v.ident(job["id"], at+".id", 191)
			v.ident(job["name"], at+".name", 0)
			v.number(job["attempt"], at+".attempt", 1)
			v.number(job["delivery"], at+".delivery", 1)
			v.ident(job["idempotencyKey"], at+".idempotencyKey", 0)
			if fence, ok := asString(job["fence"]); !ok || units(fence) > 256 || !fencePattern.MatchString(fence) {
				v.fail(at+".fence", "Expected <token>:<claimedAt>")
			}
			optional(job, "maxAttempts", func(value any) { v.number(value, at+".maxAttempts", 1) })
			optional(job, "createdAt", func(value any) { v.number(value, at+".createdAt", 0) })
			optional(job, "timeoutMs", func(value any) { v.number(value, at+".timeoutMs", 0) })
			optional(job, "priority", func(value any) {
				if _, ok := asInt(value); !ok {
					v.fail(at+".priority", "Expected a whole number")
				}
			})
			optional(job, "repeatKey", func(value any) {
				if _, ok := asString(value); value != nil && !ok {
					v.fail(at+".repeatKey", "Expected a string or null")
				}
			})
			optional(job, "parent", func(value any) {
				parent, ok := asObject(value)
				_, queueOK := asString(parent["queue"])
				_, idOK := asString(parent["id"])
				if value != nil && !(ok && queueOK && idOK) {
					v.fail(at+".parent", "Expected { queue, id } or null")
				}
			})
		}
	case "cancel":
		v.jobRefs(message["jobs"], "jobs")
		optional(message, "reason", func(value any) {
			switch value {
			case "timeout", "lock-lost", "closing", "cancelled":
			default:
				v.fail("reason", "Expected timeout, lock-lost, closing or cancelled")
			}
		})
	case "status":
		v.jobRefs(message["jobs"], "jobs")
	}
	return v.issues
}
