// A reference remote executor for @bunnery/jobs in Go: protocol version 1
// over HTTP (`http` and `http-stream`), on the standard library alone.
//
//	EXECUTOR_SECRET=change-me-to-a-long-random-secret bin/bunjobs-executor
//
// main.go is the configuration, the routes and the server; protocol.go the
// signing, frames and validation; attempts.go the handlers (replace them
// with your own), the store, attempts and streams.
package main

import (
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"os"
	"os/signal"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// ── Configuration ────────────────────────────────────────────────────────

const (
	// sdk is what the handshake says this is.
	sdk = "bunnery-reference-go/1"
	// idempotencyTTLMs is how long a remembered attempt and a fence are kept.
	idempotencyTTLMs = 600_000
	// retryAfterMs is a refused job's suggested wait when the executor is busy.
	retryAfterMs = 1_000
	// streamHeartbeatCapMs: a stream's heartbeat never comes further apart than this.
	streamHeartbeatCapMs = 8_000
	// runningGraceMs is how long an attempt is held as running past its budget.
	runningGraceMs = 30_000
	// streamLingerMs is how long a finished stream's frames are kept for a re-attach.
	streamLingerMs = 60_000
	// streamRetainedBytes is the most frame bytes a stream keeps for a re-attach.
	streamRetainedBytes = 1_048_576
)

// settings is the executor's configuration, from the EXECUTOR_* variables.
type settings struct {
	secrets        []string
	name           string
	host           string
	port           int64
	path           string
	heartbeatMs    int64
	maxConcurrency int
	maxBatch       int64
	maxDurationMs  int64
	maxBodyBytes   int64
	drainGraceMs   int64
}

var config settings

// integer is one whole-number environment variable, or its default.
func integer(name string, fallback, min, max int64) int64 {
	raw, ok := os.LookupEnv(name)
	if !ok || raw == "" {
		return fallback
	}
	value := jsNumber(strings.TrimSpace(raw))
	if math.IsNaN(value) || math.Trunc(value) != value || value < float64(min) || value > float64(max) {
		fatal(fmt.Sprintf("%s must be a whole number from %d to %d", name, min, max))
	}
	return int64(value)
}

func text(name, fallback string) string {
	if value, ok := os.LookupEnv(name); ok {
		return value
	}
	return fallback
}

func fatal(message string) {
	fmt.Fprintln(os.Stderr, message)
	os.Exit(2)
}

func loadConfig() settings {
	var secrets []string
	for _, key := range strings.Split(os.Getenv("EXECUTOR_SECRET"), ",") {
		if key != "" {
			secrets = append(secrets, key)
		}
	}
	return settings{
		secrets:        secrets,
		name:           text("EXECUTOR_NAME", "go"),
		host:           text("EXECUTOR_HOST", "127.0.0.1"),
		port:           integer("EXECUTOR_PORT", 0, 0, 65_535),
		path:           strings.TrimRight(text("EXECUTOR_PATH", "/bun-jobs"), "/"),
		heartbeatMs:    integer("EXECUTOR_HEARTBEAT_MS", 5_000, 1_000, 60_000),
		maxConcurrency: int(integer("EXECUTOR_MAX_CONCURRENCY", 64, 1, 100_000)),
		maxBatch:       integer("EXECUTOR_MAX_BATCH", 1, 1, 1_000),
		maxDurationMs:  integer("EXECUTOR_MAX_DURATION_MS", 300_000, 1, 86_400_000),
		maxBodyBytes:   integer("EXECUTOR_MAX_BODY_BYTES", 1_048_576, 1_024, 1_073_741_824),
		drainGraceMs:   integer("EXECUTOR_DRAIN_GRACE_MS", 30_000, 0, 3_600_000),
	}
}

func nowMs() int64 { return time.Now().UnixMilli() }

// ── Answers ──────────────────────────────────────────────────────────────

var titles = map[string]string{
	"UNSUPPORTED_OP":       "Unsupported operation",
	"UNSUPPORTED_PROTOCOL": "Unsupported protocol version",
	"SIGNATURE_MISSING":    "Signature missing or malformed",
	"SIGNATURE_INVALID":    "Signature invalid",
	"SIGNATURE_TIMESTAMP":  "Signature outside the replay window",
	"REPLAYED":             "Request replayed",
	"TOO_LARGE":            "Message too large",
	"VALIDATION":           "Message validation failed",
	"ATTEMPT_UNKNOWN":      "Attempt unknown",
	"INTERNAL":             "Internal executor error",
}

// unsigned marks an answer to a request not authenticated: it gets no
// signature, so nobody unauthenticated obtains one over bytes they chose.
var unsigned *string

// signedAs is an authenticated answer, echoing id when it is not "".
func signedAs(id string) *string { return &id }

// send writes body as JSON.
func send(w http.ResponseWriter, status int, body any, signed *string, contentType string, extra map[string]string) {
	text := mustMarshal(body)
	header := w.Header()
	header.Set("content-type", contentType)
	header.Set("cache-control", "no-store")
	header.Set("bun-jobs-protocol", "1")
	header.Set("content-length", strconv.Itoa(len(text)))
	for name, value := range extra {
		header.Set(name, value)
	}
	if signed != nil {
		header.Set("bun-jobs-signature", sign(text, "response", config.secrets, nowMs(), ""))
		if *signed != "" {
			header.Set("bun-jobs-id", *signed)
		}
	}
	w.WriteHeader(status)
	_, _ = w.Write(text)
}

// problem sends an RFC 9457 problem.
func problem(w http.ResponseWriter, status int, code string, extras Object, signed *string, extra map[string]string) {
	title, ok := titles[code]
	if !ok {
		title = code
	}
	body := append(Object{{"type", "urn:bun-jobs:error:" + code}, {"title", title}, {"status", status}, {"code", code}}, extras...)
	send(w, status, body, signed, "application/problem+json", extra)
}

// echoable is an id worth echoing, or "".
func echoable(id string) string {
	if idPattern.MatchString(id) {
		return id
	}
	return ""
}

// ── Routes ───────────────────────────────────────────────────────────────

// handshake answers a GET: the public document, or the full one for a signed request.
func handshake(w http.ResponseWriter, req *http.Request) {
	header, present := lookup(req, "bun-jobs-signature")
	id := req.Header.Get("bun-jobs-id")
	var authenticated any
	if present {
		authenticated = verify(nil, header, true, "request", config.secrets, nowMs(), id, seen).ok
	}
	document := Object{
		{"v", 1}, {"op", "handshake"}, {"protocols", []int{1}}, {"authenticated", authenticated},
		{"maxBatch", config.maxBatch}, {"maxDurationMs", config.maxDurationMs}, {"now", nowMs()},
	}
	if authenticated != true {
		send(w, 200, document, unsigned, "application/json", nil)
		return
	}
	features := Object{}
	for _, name := range []string{"cancel", "health", "canary", "replay-protection", "progress-stream", "stream-resume", "idempotency", "fencing", "attempt-status"} {
		features = append(features, Field{name, "v1"})
	}
	send(w, 200, append(document,
		Field{"name", config.name},
		Field{"runtime", "go/" + strings.TrimPrefix(runtime.Version(), "go")},
		Field{"sdk", sdk},
		Field{"names", handlerNames},
		Field{"maxBodyBytes", config.maxBodyBytes},
		Field{"features", features},
		Field{"secretHash", secretHash(config.secrets[0])},
	), signedAs(echoable(id)), "application/json", nil)
}

// lookup is a request header and whether it was sent at all.
func lookup(req *http.Request, name string) (string, bool) {
	values, ok := req.Header[http.CanonicalHeaderKey(name)]
	if !ok || len(values) == 0 {
		return "", false
	}
	return strings.Join(values, ", "), true
}

// reattach answers a re-attach: the frames of a stream after last-event-id.
func reattach(w http.ResponseWriter, req *http.Request, sid string) {
	id := req.Header.Get("bun-jobs-id")
	after := strings.TrimSpace(req.Header.Get("last-event-id"))
	if !idPattern.MatchString(id) {
		problem(w, 401, "SIGNATURE_MISSING", Object{{"detail", "A re-attach needs a bun-jobs-id"}}, unsigned, nil)
		return
	}
	from := after
	if from == "" {
		from = "0"
	}
	base := []byte("BJ1-REATTACH\n" + sid + "\n" + from + "\n" + id)
	header, present := lookup(req, "bun-jobs-signature")
	if verified := verify(base, header, present, "request", config.secrets, nowMs(), "", seen); !verified.ok {
		problem(w, 401, verified.code, Object{{"detail", verified.detail}}, unsigned, nil)
		return
	}
	sweepStreams()
	streamsMu.Lock()
	log := streams[sid]
	streamsMu.Unlock()
	format := negotiateStream(req.Header.Get("accept"))
	if format == "" {
		format = "sse"
	}
	if log != nil && lastEventPattern.MatchString(from) {
		position, _ := strconv.ParseInt(from, 10, 64)
		if log.open(w, req, format, position, id) {
			return
		}
	}
	problem(w, 404, "ATTEMPT_UNKNOWN", Object{{"detail", "This executor does not hold that stream from there"}}, signedAs(id), nil)
}

// post answers a POST: the protocol header, the size, the signature, JSON, the version, the schema, then the op.
func post(w http.ResponseWriter, req *http.Request) {
	unsupported := Object{{"detail", "This executor speaks protocol 1"}, {"supported", []int{1}}}
	if version, present := lookup(req, "bun-jobs-protocol"); present && strings.TrimSpace(version) != "1" {
		problem(w, 400, "UNSUPPORTED_PROTOCOL", unsupported, unsigned, nil)
		return
	}
	tooLarge := func() {
		problem(w, 413, "TOO_LARGE", Object{{"detail", fmt.Sprintf("The body is larger than %d bytes", config.maxBodyBytes)}}, unsigned, map[string]string{"connection": "close"})
	}
	if req.ContentLength > config.maxBodyBytes {
		tooLarge()
		return
	}
	raw, err := io.ReadAll(io.LimitReader(req.Body, config.maxBodyBytes+1))
	if err != nil {
		return
	}
	if int64(len(raw)) > config.maxBodyBytes {
		tooLarge()
		return
	}
	header, present := lookup(req, "bun-jobs-signature")
	if verified := verify(raw, header, present, "request", config.secrets, nowMs(), "", seen); !verified.ok {
		extras := Object{{"detail", verified.detail}}
		if verified.skewMs != nil {
			extras = append(extras, Field{"context", Object{{"skewMs", *verified.skewMs}}})
		}
		problem(w, 401, verified.code, extras, unsigned, nil)
		return
	}
	signed := signedAs(echoable(req.Header.Get("bun-jobs-id")))
	parsed, ok := parseJSON(raw)
	if !ok {
		problem(w, 400, "VALIDATION", Object{
			{"detail", "The body is not UTF-8 JSON"},
			{"issues", []any{Object{{"target", "body"}, {"path", ""}, {"message", "Not valid JSON"}}}},
		}, signed, nil)
		return
	}
	message, isObject := asObject(parsed)
	if isObject {
		if version, isNumber := message["v"].(interface{ Float64() (float64, error) }); isNumber {
			if value, _ := version.Float64(); value != 1 {
				problem(w, 400, "UNSUPPORTED_PROTOCOL", unsupported, signed, nil)
				return
			}
		}
	}
	if !isObject {
		problem(w, 400, "VALIDATION", Object{
			{"detail", "The message is not an object"},
			{"issues", []any{Object{{"target", "body"}, {"path", ""}, {"message", "Expected an object"}}}},
		}, signed, nil)
		return
	}
	switch message["op"] {
	case "invoke", "cancel", "ping", "health", "status":
	default:
		op := "a message without an op"
		if name, isString := asString(message["op"]); isString {
			op = `"` + name + `"`
		}
		problem(w, 400, "UNSUPPORTED_OP", Object{{"detail", "This executor does not accept " + op}}, signed, nil)
		return
	}
	if issues := validate(message); len(issues) > 0 {
		problem(w, 400, "VALIDATION", Object{{"detail", "The message does not match its op's schema"}, {"issues", issues}}, signed, nil)
		return
	}
	reply := signed
	if id, _ := asString(message["id"]); echoable(id) != "" {
		reply = signedAs(id)
	}
	dispatch(w, req, message, reply)
}

// dispatch answers an authenticated, valid message.
func dispatch(w http.ResponseWriter, req *http.Request, message map[string]any, reply *string) {
	id := message["id"]
	answer := func(body Object) { send(w, 200, body, reply, "application/json", nil) }
	switch message["op"] {
	case "invoke":
		envelope := envelopeOf(message)
		seenIDs := map[string]bool{}
		var issues []any
		for index, job := range envelope.Jobs {
			jobID, _ := asString(job["id"])
			if seenIDs[jobID] {
				issues = append(issues, Object{{"target", "body"}, {"path", fmt.Sprintf("jobs.%d.id", index)}, {"message", "A job id may appear once per invoke"}})
			}
			seenIDs[jobID] = true
		}
		if len(issues) > 0 {
			problem(w, 400, "VALIDATION", Object{{"issues", issues}}, reply, nil)
			return
		}
		if format := negotiateStream(req.Header.Get("accept")); format != "" {
			streamInvoke(w, req, envelope, format, *reply)
			return
		}
		outcomes := make([]any, len(envelope.Jobs))
		finished := make(chan struct{}, len(envelope.Jobs))
		for index, entry := range envelope.Jobs {
			go func() {
				job := specOf(entry)
				if int64(index) < config.maxBatch {
					outcomes[index] = runJob(envelope, job, nil)
				} else {
					outcomes[index] = rejected(job, "BUSY", ms(0))
				}
				finished <- struct{}{}
			}()
		}
		for range envelope.Jobs {
			<-finished
		}
		mu.Lock()
		current := capacity()
		mu.Unlock()
		answer(Object{{"v", 1}, {"op", "invoke-result"}, {"id", id}, {"now", nowMs()}, {"outcomes", outcomes}, {"capacity", current}})
	case "cancel":
		reason, _ := asString(message["reason"])
		answer(Object{{"v", 1}, {"op", "cancel-result"}, {"id", id}, {"jobs", cancelJobs(refsOf(message), reason)}, {"at", nowMs()}})
	case "ping":
		mu.Lock()
		current := capacity()
		mu.Unlock()
		answer(Object{{"v", 1}, {"op", "pong"}, {"id", id}, {"capacity", current}, {"at", nowMs()}})
	case "health":
		mu.Lock()
		current := capacity()
		mu.Unlock()
		accepting, _ := current.Get("accepting")
		answer(Object{{"v", 1}, {"op", "health-result"}, {"id", id}, {"ok", accepting}, {"capacity", current}, {"checks", []any{}}, {"at", nowMs()}})
	case "status":
		jobs := []any{}
		for _, r := range refsOf(message) {
			jobs = append(jobs, statusOf(r))
		}
		answer(Object{{"v", 1}, {"op", "status-result"}, {"id", id}, {"jobs", jobs}, {"at", nowMs()}})
	}
}

// readyz answers /readyz: taking work, and not draining.
func readyz(w http.ResponseWriter) {
	mu.Lock()
	isDraining, busy := draining, inFlight >= config.maxConcurrency
	mu.Unlock()
	switch {
	case isDraining:
		send(w, 503, Object{{"ready", false}, {"reason", "draining"}}, unsigned, "application/json", nil)
	case busy:
		send(w, 503, Object{{"ready", false}, {"reason", "busy"}}, unsigned, "application/json", nil)
	default:
		send(w, 200, Object{{"ready", true}}, unsigned, "application/json", nil)
	}
}

// route routes one request.
func route(w http.ResponseWriter, req *http.Request) {
	path := req.URL.Path
	mounted := config.path == "" || path == config.path || strings.HasPrefix(path, config.path+"/") ||
		path == "/healthz" || path == "/readyz"
	if !mounted {
		mount := config.path
		if mount == "" {
			mount = "/"
		}
		send(w, 404, Object{{"type", "about:blank"}, {"title", "Not Found"}, {"status", 404}, {"detail", "The remote executor is mounted at " + mount}}, unsigned, "application/problem+json", nil)
		return
	}
	method := strings.ToUpper(req.Method)
	if method == "GET" || method == "HEAD" {
		// Go's server leaves out the body of an answer to HEAD by itself.
		trimmed := strings.TrimRight(path, "/")
		segment := trimmed[strings.LastIndex(trimmed, "/")+1:]
		query := req.URL.Query()
		switch {
		case query.Has("stream"):
			reattach(w, req, query.Get("stream"))
		case segment == "healthz":
			send(w, 200, Object{{"ok", true}}, unsigned, "application/json", nil)
		case segment == "readyz":
			readyz(w)
		default:
			handshake(w, req)
		}
		return
	}
	if method != "POST" {
		problem(w, 405, "UNSUPPORTED_OP", Object{{"detail", "GET answers the handshake; every other operation is a POST"}}, unsigned, map[string]string{"allow": "GET, HEAD, POST"})
		return
	}
	post(w, req)
}

// ── The self-test ────────────────────────────────────────────────────────

// selfTest answers the conformance kit's signing and frame inputs from standard input.
func selfTest() {
	raw, err := io.ReadAll(os.Stdin)
	if err != nil {
		fatal(err.Error())
	}
	parsed, ok := parseJSON(raw)
	input, isObject := asObject(parsed)
	if !ok || !isObject {
		fatal("--self-test reads one JSON object on standard input")
	}
	list := func(key string) []map[string]any {
		var out []map[string]any
		entries, _ := input[key].([]any)
		for _, entry := range entries {
			object, _ := asObject(entry)
			out = append(out, object)
		}
		return out
	}
	bodyOf := func(vector map[string]any) []byte {
		if text, isString := asString(vector["body"]); isString {
			return []byte(text)
		}
		return nil
	}
	secretsOf := func(vector map[string]any) []string {
		var out []string
		entries, _ := vector["secrets"].([]any)
		for _, entry := range entries {
			key, _ := asString(entry)
			out = append(out, key)
		}
		return out
	}
	field := func(vector map[string]any, key string) string {
		value, _ := asString(vector[key])
		return value
	}
	number := func(vector map[string]any, key string) int64 {
		value, _ := asInt(vector[key])
		return value
	}
	signs, verifies, hashes, frames := []any{}, []any{}, []any{}, []any{}
	for _, vector := range list("sign") {
		signs = append(signs, sign(bodyOf(vector), field(vector, "direction"), secretsOf(vector), number(vector, "t")*1000, field(vector, "id")))
	}
	for _, vector := range list("verify") {
		header, present := asString(vector["header"])
		result := verify(bodyOf(vector), header, present, field(vector, "direction"), secretsOf(vector), number(vector, "nowMs"), field(vector, "id"), nil)
		if result.ok {
			verifies = append(verifies, "OK")
		} else {
			verifies = append(verifies, result.code)
		}
	}
	hashed, _ := input["secretHash"].([]any)
	for _, entry := range hashed {
		key, _ := asString(entry)
		hashes = append(hashes, secretHash(key))
	}
	for _, vector := range list("frames") {
		frames = append(frames, frame(field(vector, "sid"), number(vector, "seq"), field(vector, "json"), field(vector, "secret"), field(vector, "dir"), number(vector, "ack")))
	}
	result := Object{{"sign", signs}, {"verify", verifies}, {"secretHash", hashes}, {"frames", frames}}
	if _, has := input["binary"]; has {
		result = append(result, binarySelfTest(list)...)
	}
	emit(result)
}

// ── The server ───────────────────────────────────────────────────────────

// open counts the requests not yet answered, so a drain waits for their answers too.
var open int

// tracked is a ResponseWriter that knows whether it has started an answer.
type tracked struct {
	http.ResponseWriter
	wrote bool
}

func (t *tracked) WriteHeader(status int) {
	t.wrote = true
	t.ResponseWriter.WriteHeader(status)
}

func (t *tracked) Write(data []byte) (int, error) {
	t.wrote = true
	return t.ResponseWriter.Write(data)
}

func (t *tracked) Flush() {
	if flusher, ok := t.ResponseWriter.(http.Flusher); ok {
		flusher.Flush()
	}
}

func serve() {
	if len(config.secrets) == 0 {
		fatal("EXECUTOR_SECRET is required: the secret shared with the workers")
	}
	for _, key := range config.secrets {
		if len(key) < 32 {
			fatal("EXECUTOR_SECRET: each key must be at least 32 bytes")
		}
	}
	go sweepStore()
	listener, err := net.Listen("tcp", net.JoinHostPort(config.host, strconv.FormatInt(config.port, 10)))
	if err != nil {
		fatal(err.Error())
	}
	server := &http.Server{
		Handler: http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			mu.Lock()
			open++
			mu.Unlock()
			out := &tracked{ResponseWriter: w}
			defer func() {
				mu.Lock()
				open--
				mu.Unlock()
				if recovered := recover(); recovered != nil {
					fmt.Fprintf(os.Stderr, "request failed: %v\n", recovered)
					if out.wrote {
						panic(http.ErrAbortHandler)
					}
					problem(out, 500, "INTERNAL", Object{{"detail", "The executor failed to answer"}}, unsigned, nil)
				}
			}()
			route(out, req)
		}),
		// No timeouts: an attempt may run for minutes, and so may its answer.
	}
	host := config.host
	if strings.Contains(host, ":") {
		host = "[" + host + "]"
	}
	mount := config.path
	if mount == "" {
		mount = "/"
	}
	port := listener.Addr().(*net.TCPAddr).Port
	emit(Object{{"listening", fmt.Sprintf("http://%s:%d%s", host, port, mount)}, {"pid", os.Getpid()}})
	go drainOnTerm(server)
	if err := server.Serve(listener); err != nil && err != http.ErrServerClosed {
		fatal(err.Error())
	}
	select {}
}

// drainOnTerm drains on SIGTERM: no new attempts, every running one and
// every answer finished (or the grace run out), then exits 0.
func drainOnTerm(server *http.Server) {
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGTERM)
	<-signals
	mu.Lock()
	draining = true
	mu.Unlock()
	deadline := time.Now().Add(time.Duration(config.drainGraceMs) * time.Millisecond)
	for time.Now().Before(deadline) {
		mu.Lock()
		idle := inFlight == 0 && open == 0
		mu.Unlock()
		if idle {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	streamsMu.Lock()
	for _, log := range streams {
		log.end()
	}
	streamsMu.Unlock()
	_ = server.Close()
	os.Exit(0)
}

func main() {
	config = loadConfig()
	for _, arg := range os.Args[1:] {
		if arg == "--self-test" {
			selfTest()
			return
		}
	}
	if os.Getenv("EXECUTOR_BINDING") == "tcp" {
		serveTCP()
		return
	}
	serve()
}
