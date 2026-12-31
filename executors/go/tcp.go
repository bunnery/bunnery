package main

// The tcp binding: one session per connection, in binary frames, over TLS
// (EXECUTOR_TLS_CERT and EXECUTOR_TLS_KEY), a Unix socket (EXECUTOR_UNIX)
// or plain TCP. A plain session from another host is sealed with
// AES-256-GCM; a loopback one only when the hello asks. A dropped session
// is not resumed: the worker asks `status` on its next.

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/signal"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	// tcpPreface is what each side sends first on a connection.
	tcpPreface = "BJRP/1\r\n"
	// alpn is the protocol a TLS connection agrees on.
	alpn          = "bun-jobs/1"
	headerBytes   = 48
	macBytes      = 32
	aeadTagBytes  = 16
	flagSequenced = 0x01
	flagSealed    = 0x02
	flagHandshake = 0x04
	flagReset     = 0x08
	knownFlags    = 0x0f
	// minFrameBytes is a header, a byte of payload and the shorter tag.
	minFrameBytes = headerBytes + 1 + aeadTagBytes
	// minLength is the smallest length a connection may announce.
	minLength = 64
	// ackDelayMs is how long a bare `ack` waits by default; maxAckDelayMs at most.
	ackDelayMs    = 50
	maxAckDelayMs = 1_000
	// maxCounter is 2^53 - 1, the largest pn, seq or ack.
	maxCounter = 9_007_199_254_740_991
)

// noncePattern is a frame nonce: 16 random bytes, base64url without padding.
var noncePattern = regexp.MustCompile(`^[\w-]{22}$`)

// maxFrameBytes is the largest length a connection may announce.
func maxFrameBytes() int { return int(config.maxBodyBytes) + headerBytes + macBytes }

// unsequenced is whether an op is sent with seq 0.
func unsequenced(op string) bool { return op == "hello" || op == "welcome" || op == "ack" }

// isRefusal is whether a frame is a refusal: a `close` at seq 0, sent in the
// `welcome`'s place for a `hello` that verified, MAC'd with its nonce.
func isRefusal(op string, seq int64) bool { return op == "close" && seq == 0 }

// seqFits: seq is 0 exactly for `hello`, `welcome`, `ack` and a refusal.
func seqFits(op string, seq int64) bool { return (seq == 0) == (unsequenced(op) || isRefusal(op, seq)) }

// isHandshake is whether a frame carries HANDSHAKE: `hello`, `welcome` and a refusal.
func isHandshake(op string, seq int64) bool {
	return op == "hello" || op == "welcome" || isRefusal(op, seq)
}

// frameFits is sidFits, and a refusal is MAC'd with a nonce alone.
func frameFits(op string, seq int64, sid string) bool {
	if isRefusal(op, seq) {
		return noncePattern.MatchString(sid)
	}
	return sidFits(op, sid)
}

// frameRefused is a frame refused: reason is too-large, malformed, mac or context.
type frameRefused struct{ reason, detail string }

func (e *frameRefused) Error() string { return e.detail }

func refused(reason, detail string) error { return &frameRefused{reason, detail} }

// binaryPrefix is what a frame's MAC or AAD starts with.
func binaryPrefix(sid, dir string) []byte { return []byte("BJ1b\n" + sid + "\n" + dir + "\n") }

// sidFits: a `hello` is MAC'd with `-`, a `welcome` with a nonce, nothing else with `-`.
func sidFits(op, sid string) bool {
	switch op {
	case "hello":
		return sid == "-"
	case "welcome":
		return noncePattern.MatchString(sid)
	}
	return sid != "-"
}

// aeadNonce is the AES-GCM nonce: the sender's direction constant, then its pn.
func aeadNonce(dir string, pn int64) []byte {
	nonce := make([]byte, 12)
	constant := uint32(0x65)
	if dir == "g" {
		constant = 0x67
	}
	binary.BigEndian.PutUint32(nonce, constant)
	binary.BigEndian.PutUint64(nonce[4:], uint64(pn))
	return nonce
}

// hkdf32 is HKDF-SHA256 (RFC 5869) of 32 bytes: one expand block.
func hkdf32(ikm, salt []byte, info string) []byte {
	extract := hmac.New(sha256.New, salt)
	extract.Write(ikm)
	expand := hmac.New(sha256.New, extract.Sum(nil))
	expand.Write([]byte(info))
	expand.Write([]byte{1})
	return expand.Sum(nil)
}

// sessionKeys is a sealed session's two direction keys, over its two nonces.
func sessionKeys(key, sid string) (map[string][]byte, error) {
	parts := strings.Split(sid, ".")
	if len(parts) != 2 || !noncePattern.MatchString(parts[0]) || !noncePattern.MatchString(parts[1]) {
		return nil, errors.New("A sealed session's sid is its two 22-character nonces, joined by a dot")
	}
	dialler, _ := base64.RawURLEncoding.DecodeString(parts[0])
	dialled, _ := base64.RawURLEncoding.DecodeString(parts[1])
	salt := append(dialler, dialled...)
	return map[string][]byte{
		"g": hkdf32([]byte(key), salt, "bun-jobs/1 aead g"),
		"e": hkdf32([]byte(key), salt, "bun-jobs/1 aead e"),
	}, nil
}

func gcmOf(key []byte) cipher.AEAD {
	block, err := aes.NewCipher(key)
	if err != nil {
		panic(err)
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		panic(err)
	}
	return aead
}

// encodeBinary is one binary frame around a message's JSON: the flags
// follow its op and seq; MAC'd with key, or sealed with sealKey (the
// sender's direction key).
func encodeBinary(text, sid, dir string, pn, seq, ack int64, key string, sealKey []byte) ([]byte, error) {
	parsed, _ := parseJSON([]byte(text))
	object, _ := asObject(parsed)
	op, _ := asString(object["op"])
	if !seqFits(op, seq) || !frameFits(op, seq, sid) {
		return nil, fmt.Errorf(`"%s" cannot be sent with seq %d under sid %s`, op, seq, sid)
	}
	flags := byte(0)
	if seq > 0 {
		flags |= flagSequenced
	}
	if isHandshake(op, seq) {
		flags |= flagHandshake
	}
	if sealKey != nil {
		flags |= flagSealed
	}
	header := make([]byte, headerBytes)
	header[0], header[1], header[2], header[3] = 'B', 'J', 1, flags
	binary.BigEndian.PutUint64(header[12:], uint64(pn))
	binary.BigEndian.PutUint64(header[20:], uint64(seq))
	binary.BigEndian.PutUint64(header[28:], uint64(ack))
	binary.BigEndian.PutUint16(header[46:], 1)
	prefix := binaryPrefix(sid, dir)
	if sealKey != nil {
		aad := append(append([]byte{}, prefix...), header...)
		return gcmOf(sealKey).Seal(header, aeadNonce(dir, pn), []byte(text), aad), nil
	}
	mac := hmac.New(sha256.New, []byte(key))
	mac.Write(prefix)
	mac.Write(header)
	mac.Write([]byte(text))
	return mac.Sum(append(header, text...)), nil
}

// readCounter is a header counter, or -1 above 2^53 - 1.
func readCounter(b []byte, offset int) int64 {
	value := binary.BigEndian.Uint64(b[offset:])
	if value > maxCounter {
		return -1
	}
	return int64(value)
}

// openedFrame is a frame that passed every check.
type openedFrame struct {
	pn, seq, ack int64
	message      map[string]any
	json         string
	key          int
}

// openBinary checks a frame in the protocol's order (its size, its shape,
// its tag, then its message). openKey is the sender's direction key on a
// sealed session, which then refuses a frame that is not sealed.
func openBinary(b []byte, sid, dir string, keys []string, openKey []byte, maxBytes int) (openedFrame, error) {
	var none openedFrame
	if maxBytes > 0 && len(b) > maxBytes {
		return none, refused("too-large", fmt.Sprintf("The frame is over %d bytes", maxBytes))
	}
	if len(b) < minFrameBytes {
		return none, refused("malformed", "The frame is shorter than a header and a tag")
	}
	flags := b[3]
	pn, seq, ack := readCounter(b, 12), readCounter(b, 20), readCounter(b, 28)
	fragIndex, fragCount := binary.BigEndian.Uint16(b[44:]), binary.BigEndian.Uint16(b[46:])
	if b[0] != 'B' || b[1] != 'J' {
		return none, refused("malformed", `A binary frame starts "BJ"`)
	}
	if b[2] != 1 {
		return none, refused("malformed", fmt.Sprintf("A binary frame of version %d, and this side reads version 1", b[2]))
	}
	if flags&^knownFlags != 0 {
		return none, refused("malformed", "The frame sets a flag version 1 does not define")
	}
	if pn < 0 || seq < 0 || ack < 0 {
		return none, refused("malformed", "pn, seq and ack are at most 2^53 - 1")
	}
	if (seq > 0) != (flags&flagSequenced != 0) {
		return none, refused("malformed", "SEQUENCED is set exactly when seq is above 0")
	}
	if fragCount < 1 || fragIndex >= fragCount {
		return none, refused("malformed", "fragIndex is below fragCount, at least 1")
	}
	sealed := flags&flagSealed != 0
	tagBytes := macBytes
	if sealed {
		tagBytes = aeadTagBytes
	}
	if len(b) < headerBytes+tagBytes+1 {
		return none, refused("malformed", "The frame has no payload")
	}
	if sealed != (openKey != nil) {
		if sealed {
			return none, refused("context", "A sealed frame on a session that is not sealed")
		}
		return none, refused("context", "A frame that is not sealed on a sealed session")
	}
	header := b[:headerBytes]
	prefix := binaryPrefix(sid, dir)
	var payload []byte
	keyIndex := -1
	if openKey != nil {
		aad := append(append([]byte{}, prefix...), header...)
		opened, err := gcmOf(openKey).Open(nil, aeadNonce(dir, pn), b[headerBytes:], aad)
		if err != nil {
			return none, refused("mac", "The frame does not open under this session's key for this sender")
		}
		payload = opened
	} else {
		body := b[headerBytes : len(b)-tagBytes]
		tag := b[len(b)-tagBytes:]
		for index, key := range keys {
			mac := hmac.New(sha256.New, []byte(key))
			mac.Write(prefix)
			mac.Write(header)
			mac.Write(body)
			if hmac.Equal(mac.Sum(nil), tag) && keyIndex < 0 {
				keyIndex = index
			}
		}
		if keyIndex < 0 {
			return none, refused("mac", "The frame's MAC matches no key for this session and sender")
		}
		payload = body
	}
	if fragCount != 1 {
		return none, refused("context", "A fragment, where whole frames are carried")
	}
	if flags&flagReset != 0 {
		return none, refused("context", "A reset frame, where none is carried")
	}
	text := string(payload)
	parsed, ok := parseJSON(payload)
	if !ok {
		return none, refused("malformed", "The frame's message is not JSON")
	}
	message, isObject := asObject(parsed)
	op, isString := asString(message["op"])
	if !isObject || !isString {
		return none, refused("malformed", "The frame's message is not an object with a string op")
	}
	if !seqFits(op, seq) {
		return none, refused("context", fmt.Sprintf(`seq %d cannot carry "%s": 0 is for hello, welcome, ack and a refusal's close`, seq, op))
	}
	if isHandshake(op, seq) != (flags&flagHandshake != 0) {
		return none, refused("context", "HANDSHAKE is set exactly on hello, welcome and a refusal's close")
	}
	if !frameFits(op, seq, sid) {
		return none, refused("context", fmt.Sprintf(`"%s" cannot be MAC'd with this sid`, op))
	}
	return openedFrame{pn, seq, ack, message, text, keyIndex}, nil
}

// helloNonces are the `hello` nonces seen, each until its `t` leaves the window.
var (
	helloMu     sync.Mutex
	helloNonces = map[string]int64{}
)

// rememberNonce is false when nonce was seen within the window.
func rememberNonce(nonce string, until, now int64) bool {
	helloMu.Lock()
	defer helloMu.Unlock()
	for seen, expires := range helloNonces {
		if expires <= now {
			delete(helloNonces, seen)
		}
	}
	if _, seen := helloNonces[nonce]; seen {
		return false
	}
	helloNonces[nonce] = until
	return true
}

// closed ends a session with the code its `close` carries ("": none).
type closed struct{ code string }

func (c *closed) Error() string { return "closed " + c.code }

// sessions are the sessions open, told when the executor drains.
var (
	sessionsMu sync.Mutex
	sessions   = map[*session]bool{}
)

// session is one connection: the preface and the handshake, then messages both ways.
type session struct {
	conn         net.Conn
	confidential bool
	mu           sync.Mutex
	key          string
	sid          string
	sealKey      []byte
	openKey      []byte
	pn           int64
	sent         int64
	received     int64
	acked        int64
	peerPn       int64
	ended        bool
	draining     bool
	worker       any
	running      []Object
	heartbeatMs  int64
	ackDelay     int64
	ackPending   bool
	stop         chan struct{}
}

// send sends one message: numbered when sequenced, carrying what was received, behind its length.
func (s *session) send(message Object, sid string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ended {
		return
	}
	if sid == "" {
		sid = s.sid
	}
	opValue, _ := message.Get("op")
	op, _ := opValue.(string)
	seq := int64(0)
	if !unsequenced(op) {
		s.sent++
		seq = s.sent
	}
	sealKey := s.sealKey
	if op == "welcome" {
		sealKey = nil
	}
	frame, err := encodeBinary(string(mustMarshal(message)), sid, "e", s.pn, seq, s.received, s.key, sealKey)
	if err != nil {
		panic(err)
	}
	s.pn++
	s.acked = s.received
	length := make([]byte, 4)
	binary.BigEndian.PutUint32(length, uint32(len(frame)))
	_, _ = s.conn.Write(append(length, frame...))
}

// refuse refuses a `hello` whose MAC verified: a `close` naming code in the
// `welcome`'s place, at seq 0 with HANDSHAKE, MAC'd with the `hello`'s nonce
// under the key that verified it, since TCP carries no close reason. A
// `hello` with no usable nonce gets none. It answers the error that closes.
func (s *session) refuse(code, nonce string, extra ...Field) error {
	if noncePattern.MatchString(nonce) {
		message := append(Object{{"op", "close"}, {"code", code}}, extra...)
		message = append(message, Field{"at", nowMs()})
		s.mu.Lock()
		frame, err := encodeBinary(string(mustMarshal(message)), nonce, "e", s.pn, 0, 0, s.key, nil)
		if err == nil {
			s.pn++
			length := make([]byte, 4)
			binary.BigEndian.PutUint32(length, uint32(len(frame)))
			_, _ = s.conn.Write(append(length, frame...))
		}
		s.mu.Unlock()
	}
	return &closed{}
}

// serve reads the connection's frames in turn until it ends.
func (s *session) serve() {
	defer s.finish()
	preface := make([]byte, len(tcpPreface))
	_, _ = s.conn.Write([]byte(tcpPreface))
	if _, err := io.ReadFull(s.conn, preface); err != nil || string(preface) != tcpPreface {
		s.end("")
		return
	}
	length := make([]byte, 4)
	for {
		if _, err := io.ReadFull(s.conn, length); err != nil {
			return
		}
		size := int(binary.BigEndian.Uint32(length))
		if size < minLength || size > maxFrameBytes() {
			// The protocol closes the connection: no frame can say why.
			s.end("")
			return
		}
		frame := make([]byte, size)
		if _, err := io.ReadFull(s.conn, frame); err != nil {
			return
		}
		var err error
		if s.sid == "" {
			err = s.handshake(frame)
		} else {
			err = s.frame(frame)
		}
		var end *closed
		if errors.As(err, &end) {
			s.end(end.code)
			return
		}
	}
}

// handshake answers a valid `hello` with `welcome`. One that does not verify
// is refused by closing with no answer: nothing is signed for a stranger.
func (s *session) handshake(b []byte) error {
	opened, err := openBinary(b, "-", "g", config.secrets, nil, maxFrameBytes())
	if err != nil {
		return &closed{} // SIGNATURE_INVALID, or not a frame at all.
	}
	// It verified: from here on, a refusal is signed with the key that did.
	s.key = config.secrets[opened.key]
	hello := opened.message
	now := nowMs()
	nonce, _ := asString(hello["nonce"])
	if hello["op"] != "hello" || hello["role"] != "gateway" || !noncePattern.MatchString(nonce) {
		return s.refuse("VALIDATION", nonce)
	}
	t, ok := asInt(hello["t"])
	if !ok || t < 0 || now-t*1000 > windowMs || t*1000-now > windowMs {
		return s.refuse("SIGNATURE_TIMESTAMP", nonce)
	}
	if !rememberNonce(nonce, t*1000+windowMs+1, now) {
		return s.refuse("REPLAYED", nonce)
	}
	speaks := false
	protocols, _ := hello["protocols"].([]any)
	for _, entry := range protocols {
		if n, isInt := asInt(entry); isInt && n == 1 {
			speaks = true
		}
	}
	if !speaks {
		return s.refuse("UNSUPPORTED_PROTOCOL", nonce, Field{"supported", []int{1}})
	}
	s.peerPn = opened.pn
	if worker, isObject := asObject(hello["worker"]); isObject {
		s.worker = worker
	}
	want, _ := asObject(hello["want"])
	asked, askedOK := asInt(want["heartbeatMs"])
	if !askedOK {
		asked, askedOK = asInt(want["keepaliveMs"])
	}
	if askedOK && asked >= 1 && asked > s.heartbeatMs {
		s.heartbeatMs = asked
	}
	if delay, isInt := asInt(want["ackDelayMs"]); isInt && delay >= 0 {
		s.ackDelay = min(delay, maxAckDelayMs)
	}
	random := make([]byte, 16)
	_, _ = rand.Read(random)
	own := base64.RawURLEncoding.EncodeToString(random)
	// Sealed when the gateway asks, or when nothing else hides the frames.
	seal := hello["seal"] == true || !s.confidential
	timing := Object{}
	if keepalive, isInt := asInt(want["keepaliveMs"]); isInt && keepalive >= 1 {
		timing = append(timing, Field{"keepaliveMs", keepalive})
	}
	timing = append(timing, Field{"heartbeatMs", s.heartbeatMs})
	mu.Lock()
	current := capacity()
	mu.Unlock()
	stamp := nowMs()
	welcome := Object{
		{"op", "welcome"}, {"v", 1}, {"protocol", 1}, {"role", "executor"}, {"nonce", own},
		{"name", config.name}, {"runtime", "go/" + strings.TrimPrefix(runtime.Version(), "go")}, {"sdk", sdk},
		{"names", handlerNames}, {"maxBatch", config.maxBatch}, {"maxDurationMs", config.maxDurationMs},
		{"maxMessageBytes", config.maxBodyBytes},
		{"features", Object{
			{"cancel", "v1"}, {"health", "v1"}, {"canary", "v1"}, {"replay-protection", "v1"},
			{"idempotency", "v1"}, {"fencing", "v1"}, {"attempt-status", "v1"}, {"session", "v1"},
		}},
		{"timing", timing}, {"capacity", current}, {"resumed", nil},
	}
	if seal {
		welcome = append(welcome, Field{"seal", true})
	}
	welcome = append(welcome, Field{"now", stamp}, Field{"at", stamp})
	s.send(welcome, nonce)
	sid := nonce + "." + own
	if seal {
		keys, err := sessionKeys(s.key, sid)
		if err != nil {
			return &closed{"INTERNAL"}
		}
		s.mu.Lock()
		s.sealKey, s.openKey = keys["e"], keys["g"]
		s.mu.Unlock()
	}
	s.mu.Lock()
	s.sid = sid
	s.mu.Unlock()
	sessionsMu.Lock()
	sessions[s] = true
	sessionsMu.Unlock()
	go s.heartbeats()
	mu.Lock()
	isDraining := draining
	mu.Unlock()
	if isDraining {
		s.drain()
	}
	return nil
}

func (s *session) heartbeats() {
	beat := time.NewTicker(time.Duration(s.heartbeatMs) * time.Millisecond)
	defer beat.Stop()
	for {
		select {
		case <-s.stop:
			return
		case <-beat.C:
			s.mu.Lock()
			list := make([]any, 0, len(s.running))
			for _, entry := range s.running {
				list = append(list, entry)
			}
			s.mu.Unlock()
			mu.Lock()
			current := capacity()
			mu.Unlock()
			s.send(Object{{"op", "heartbeat"}, {"running", list}, {"capacity", current}, {"at", nowMs()}}, "")
		}
	}
}

// frame is one frame of the session, after the handshake.
func (s *session) frame(b []byte) error {
	opened, err := openBinary(b, s.sid, "g", []string{s.key}, s.openKey, maxFrameBytes())
	if err != nil {
		var refusal *frameRefused
		if errors.As(err, &refusal) && refusal.reason == "mac" {
			return &closed{"SIGNATURE_INVALID"}
		}
		return &closed{"VALIDATION"}
	}
	if opened.pn <= s.peerPn {
		return &closed{"VALIDATION"} // Sent again by someone else: a stream never reorders.
	}
	s.peerPn = opened.pn
	s.mu.Lock()
	sent := s.sent
	s.mu.Unlock()
	if opened.ack > sent {
		return &closed{"VALIDATION"} // An acknowledgement of a frame never sent.
	}
	if opened.seq != 0 {
		s.mu.Lock()
		received := s.received
		s.mu.Unlock()
		if opened.seq <= received {
			return nil // A duplicate.
		}
		if opened.seq != received+1 {
			return &closed{"SEQUENCE_GAP"}
		}
		s.mu.Lock()
		s.received = opened.seq
		s.mu.Unlock()
		s.scheduleAck()
	}
	return s.dispatch(opened.message)
}

// scheduleAck: what was received is acknowledged by the next frame sent, or by a bare `ack` after the delay.
func (s *session) scheduleAck() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ackPending {
		return
	}
	s.ackPending = true
	time.AfterFunc(time.Duration(s.ackDelay)*time.Millisecond, func() {
		s.mu.Lock()
		s.ackPending = false
		behind := s.acked < s.received
		s.mu.Unlock()
		if behind {
			s.send(Object{{"op", "ack"}}, "")
		}
	})
}

// drain tells the worker to send this session's next attempts elsewhere; what runs is still answered.
func (s *session) drain() {
	s.mu.Lock()
	already := s.draining
	s.draining = true
	s.mu.Unlock()
	if !already {
		s.send(Object{{"op", "close"}, {"code", "DRAINING"}, {"drain", true}, {"at", nowMs()}}, "")
	}
}

func (s *session) problem(code, detail string) {
	s.send(Object{
		{"op", "problem"},
		{"problem", Object{{"type", "urn:bun-jobs:error:" + code}, {"title", titles[code]}, {"status", 400}, {"code", code}, {"detail", detail}}},
		{"fatal", false}, {"at", nowMs()},
	}, "")
}

func (s *session) dispatch(received map[string]any) error {
	op, _ := asString(received["op"])
	message := received
	if op == "invoke" || op == "cancel" || op == "status" {
		// A session's messages carry no envelope version, and an invoke may leave its worker to the hello.
		message = make(map[string]any, len(received)+2)
		for key, value := range received {
			message[key] = value
		}
		message["v"] = json.Number("1")
		if _, has := message["id"]; !has {
			message["id"] = "session"
		}
		if _, has := message["worker"]; op == "invoke" && !has && s.worker != nil {
			message["worker"] = s.worker
		}
		if len(validate(message)) > 0 {
			s.problem("VALIDATION", "The message does not match its op's schema")
			return nil
		}
	}
	id := message["id"]
	mu.Lock()
	current := capacity()
	mu.Unlock()
	switch op {
	case "invoke":
		s.invoke(envelopeOf(message))
	case "cancel":
		reason, _ := asString(message["reason"])
		cancelJobs(refsOf(message), reason)
	case "status":
		jobs := []any{}
		for _, r := range refsOf(message) {
			jobs = append(jobs, statusOf(r))
		}
		s.send(Object{{"op", "status-result"}, {"jobs", jobs}, {"at", nowMs()}}, "")
	case "ping":
		s.send(Object{{"op", "pong"}, {"id", id}, {"capacity", current}, {"at", nowMs()}}, "")
	case "health":
		accepting, _ := current.Get("accepting")
		s.mu.Lock()
		ok := accepting == true && !s.draining
		s.mu.Unlock()
		s.send(Object{{"op", "health-result"}, {"id", id}, {"ok", ok}, {"capacity", current}, {"checks", []any{}}, {"at", nowMs()}}, "")
	case "close":
		return &closed{}
	case "ack", "problem":
	default:
		s.problem("UNSUPPORTED_OP", fmt.Sprintf(`An executor does not take "%s"`, op))
	}
	return nil
}

func (s *session) invoke(envelope *Envelope) {
	seen := map[string]bool{}
	for index, entry := range envelope.Jobs {
		job := specOf(entry)
		if seen[job.id] {
			continue
		}
		seen[job.id] = true
		s.mu.Lock()
		sessionDraining := s.draining
		s.mu.Unlock()
		mu.Lock()
		isDraining := draining || sessionDraining
		mu.Unlock()
		if isDraining || int64(index) >= config.maxBatch {
			code := "BUSY"
			if isDraining {
				code = "DRAINING"
			}
			s.send(rejected(job, code, ms(0)).With("at", nowMs()), "")
			continue
		}
		go s.one(envelope, job)
	}
}

// setRunning puts a job in the heartbeats' running list, or with entry nil takes it out.
func (s *session) setRunning(key string, entry Object) {
	s.mu.Lock()
	defer s.mu.Unlock()
	kept := s.running[:0:0]
	for _, item := range s.running {
		if value, _ := item.Get("key"); value != key {
			kept = append(kept, item)
		}
	}
	if entry != nil {
		kept = append(kept, entry)
	}
	s.running = kept
}

func (s *session) one(envelope *Envelope, job spec) {
	key := fmt.Sprintf("%s#%d", job.id, job.attempt)
	var pseqMu sync.Mutex
	pseq := int64(0)
	streamed := false
	w := &watch{
		started: func(duplicate bool) {
			pseqMu.Lock()
			streamed = true
			pseqMu.Unlock()
			s.setRunning(key, Object{{"job", job.id}, {"attempt", job.attempt}, {"since", nowMs()}})
			accepted := Object{{"op", "accepted"}, {"job", job.id}, {"attempt", job.attempt}, {"fence", job.fence}}
			if duplicate {
				accepted = append(accepted, Field{"duplicate", true})
			}
			s.send(append(accepted, Field{"at", nowMs()}), "")
		},
		progressed: func(value any) {
			pseqMu.Lock()
			pseq++
			n := pseq
			pseqMu.Unlock()
			s.send(Object{{"op", "progress"}, {"job", job.id}, {"attempt", job.attempt}, {"pseq", n}, {"progress", value}, {"at", nowMs()}}, "")
		},
		log: func(at int64, line string) {
			s.send(Object{{"op", "log"}, {"job", job.id}, {"attempt", job.attempt}, {"level", "info"}, {"message", line}, {"at", at}}, "")
		},
	}
	outcome := runJob(envelope, job, w)
	s.setRunning(key, nil)
	pseqMu.Lock()
	wasStreamed := streamed
	pseqMu.Unlock()
	// Lines already sent as frames are not sent twice.
	if wasStreamed {
		outcome = outcome.Without("logs")
	}
	s.send(outcome.With("at", nowMs()), "")
}

// end sends `close` when there is a session to send it on, then half-closes: what was sent still arrives.
func (s *session) end(code string) {
	if code != "" && s.sid != "" {
		s.send(Object{{"op", "close"}, {"code", code}, {"at", nowMs()}}, "")
	}
	s.finish()
	if half, ok := s.conn.(interface{ CloseWrite() error }); ok {
		_ = half.CloseWrite()
		// Read what is left, so closing sends no reset over the frames still on their way.
		_ = s.conn.SetReadDeadline(time.Now().Add(time.Second))
		_, _ = io.Copy(io.Discard, s.conn)
	}
	_ = s.conn.Close()
}

// finish stops the session's timers; nothing more is sent.
func (s *session) finish() {
	s.mu.Lock()
	if !s.ended {
		s.ended = true
		close(s.stop)
	}
	s.mu.Unlock()
	sessionsMu.Lock()
	delete(sessions, s)
	sessionsMu.Unlock()
}

// isLoopback is whether a TCP peer is this machine.
func isLoopback(addr net.Addr) bool {
	tcp, ok := addr.(*net.TCPAddr)
	return ok && tcp.IP.IsLoopback()
}

func serveTCP() {
	if len(config.secrets) == 0 {
		fatal("EXECUTOR_SECRET is required: the secret shared with the workers")
	}
	for _, key := range config.secrets {
		if len(key) < 32 {
			fatal("EXECUTOR_SECRET: each key must be at least 32 bytes")
		}
	}
	unix := os.Getenv("EXECUTOR_UNIX")
	certFile, keyFile := os.Getenv("EXECUTOR_TLS_CERT"), os.Getenv("EXECUTOR_TLS_KEY")
	if (certFile == "") != (keyFile == "") {
		fatal("EXECUTOR_TLS_CERT and EXECUTOR_TLS_KEY are set together")
	}
	go sweepStore()
	var listener net.Listener
	var err error
	var url string
	switch {
	case unix != "":
		listener, err = net.Listen("unix", unix)
		url = "unix://" + unix
	default:
		listener, err = net.Listen("tcp", net.JoinHostPort(config.host, strconv.FormatInt(config.port, 10)))
		if err == nil {
			host := config.host
			if strings.Contains(host, ":") {
				host = "[" + host + "]"
			}
			scheme := "tcp"
			if certFile != "" {
				scheme = "tcp+tls"
			}
			url = fmt.Sprintf("%s://%s:%d", scheme, host, listener.Addr().(*net.TCPAddr).Port)
		}
	}
	if err != nil {
		fatal(err.Error())
	}
	if certFile != "" {
		certificate, err := tls.LoadX509KeyPair(certFile, keyFile)
		if err != nil {
			fatal(err.Error())
		}
		listener = tls.NewListener(listener, &tls.Config{Certificates: []tls.Certificate{certificate}, NextProtos: []string{alpn}})
	}
	emit(Object{{"listening", url}, {"pid", os.Getpid()}})
	go drainTCPOnTerm(listener, unix)
	for {
		conn, err := listener.Accept()
		if err != nil {
			select {}
		}
		if tcp, ok := conn.(*net.TCPConn); ok {
			// Small frames go out at once, and a dead peer is noticed even on a quiet session.
			_ = tcp.SetNoDelay(true)
			_ = tcp.SetKeepAlivePeriod(15 * time.Second)
		}
		confidential := unix != "" || certFile != "" || isLoopback(conn.RemoteAddr())
		s := &session{conn: conn, confidential: confidential, key: config.secrets[0], peerPn: -1, heartbeatMs: config.heartbeatMs, ackDelay: ackDelayMs, stop: make(chan struct{})}
		go s.serve()
	}
}

// drainTCPOnTerm drains on SIGTERM: every session told, no new attempts,
// every running one finished (or the grace run out), then exits 0.
func drainTCPOnTerm(listener net.Listener, unix string) {
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGTERM)
	<-signals
	mu.Lock()
	draining = true
	mu.Unlock()
	sessionsMu.Lock()
	open := make([]*session, 0, len(sessions))
	for s := range sessions {
		open = append(open, s)
	}
	sessionsMu.Unlock()
	for _, s := range open {
		s.drain()
	}
	deadline := time.Now().Add(time.Duration(config.drainGraceMs) * time.Millisecond)
	for time.Now().Before(deadline) {
		mu.Lock()
		idle := inFlight == 0
		mu.Unlock()
		if idle {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	// The outcomes are sent from their attempts' goroutines: a moment to write them.
	time.Sleep(100 * time.Millisecond)
	_ = listener.Close()
	sessionsMu.Lock()
	open = open[:0]
	for s := range sessions {
		open = append(open, s)
	}
	sessionsMu.Unlock()
	var wg sync.WaitGroup
	for _, s := range open {
		wg.Add(1)
		go func() {
			defer wg.Done()
			s.end("DRAINING")
		}()
	}
	wg.Wait()
	if unix != "" {
		_ = os.Remove(unix)
	}
	os.Exit(0)
}

// binarySelfTest is what the self-test's binary inputs give: frames built, frames opened, sealed keys.
func binarySelfTest(list func(key string) []map[string]any) Object {
	field := func(vector map[string]any, key string) string {
		value, _ := asString(vector[key])
		return value
	}
	number := func(vector map[string]any, key string) int64 {
		value, _ := asInt(vector[key])
		return value
	}
	keyFor := func(secret, sid, dir string) []byte {
		keys, err := sessionKeys(secret, sid)
		if err != nil {
			fatal(err.Error())
		}
		return keys[dir]
	}
	built, openedList, sealKeys := []any{}, []any{}, []any{}
	for _, vector := range list("binary") {
		var sealKey []byte
		if vector["seal"] == true {
			sealKey = keyFor(field(vector, "secret"), field(vector, "sid"), field(vector, "dir"))
		}
		frame, err := encodeBinary(field(vector, "json"), field(vector, "sid"), field(vector, "dir"), number(vector, "pn"), number(vector, "seq"), number(vector, "ack"), field(vector, "secret"), sealKey)
		if err != nil {
			fatal(err.Error())
		}
		built = append(built, hex.EncodeToString(frame))
	}
	for _, vector := range list("binaryOpen") {
		raw, err := hex.DecodeString(field(vector, "frameHex"))
		if err != nil {
			fatal(err.Error())
		}
		var openKey []byte
		if vector["sealed"] == true {
			openKey = keyFor(field(vector, "secret"), field(vector, "sid"), field(vector, "dir"))
		}
		opened, err := openBinary(raw, field(vector, "sid"), field(vector, "dir"), []string{field(vector, "secret")}, openKey, 0)
		var refusal *frameRefused
		switch {
		case err == nil:
			openedList = append(openedList, "OK "+opened.json)
		case errors.As(err, &refusal):
			openedList = append(openedList, refusal.reason)
		default:
			fatal(err.Error())
		}
	}
	for _, vector := range list("sealKeys") {
		keys, err := sessionKeys(field(vector, "secret"), field(vector, "sid"))
		if err != nil {
			fatal(err.Error())
		}
		sealKeys = append(sealKeys, Object{{"g", hex.EncodeToString(keys["g"])}, {"e", hex.EncodeToString(keys["e"])}})
	}
	return Object{{"binary", built}, {"binaryOpen", openedList}, {"sealKeys", sealKeys}}
}
