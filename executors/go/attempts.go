package main

// Jobs and how they run: the handlers, the store of fences and remembered
// attempts, one attempt's run, and the streams that carry its events.

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ── Handlers ─────────────────────────────────────────────────────────────

// Job is what a handler gets: the job, and the way to report on it.
type Job struct {
	ID      string
	Name    string
	Data    any
	HasData bool
	Attempt int64

	mu       sync.Mutex
	over     bool
	logs     []any
	progress any
	heard    func() []*watch
}

// Log adds a line to the job's log: streamed at once on http-stream, sent with the outcome on http.
func (job *Job) Log(line string) {
	job.mu.Lock()
	if job.over {
		job.mu.Unlock()
		return
	}
	at := nowMs()
	job.logs = append(job.logs, Object{{"at", at}, {"line", line}})
	job.mu.Unlock()
	for _, w := range job.heard() {
		w.log(at, line)
	}
}

// Progress sets the job's progress, any JSON.
func (job *Job) Progress(value any) {
	job.mu.Lock()
	if job.over {
		job.mu.Unlock()
		return
	}
	job.progress = value
	job.mu.Unlock()
	for _, w := range job.heard() {
		w.progressed(value)
	}
}

// Field is a member of the job's data when the data is an object.
func (job *Job) Field(key string) (any, bool) {
	object, ok := asObject(job.Data)
	if !ok {
		return nil, false
	}
	value, ok := object[key]
	return value, ok
}

// Cancel is an attempt's cancellation: Done closes when the gateway cancels
// it or its time runs out, and Reason says which.
type Cancel struct {
	once   sync.Once
	done   chan struct{}
	reason error
}

func newCancel() *Cancel { return &Cancel{done: make(chan struct{})} }

// Done closes once the attempt is cancelled.
func (c *Cancel) Done() <-chan struct{} { return c.done }

// Reason is why it was cancelled, or nil.
func (c *Cancel) Reason() error {
	select {
	case <-c.done:
		return c.reason
	default:
		return nil
	}
}

func (c *Cancel) abort(reason error) {
	c.once.Do(func() {
		c.reason = reason
		close(c.done)
	})
}

// Sleep waits d, or returns the cancellation's reason once it is cancelled.
func (c *Cancel) Sleep(d time.Duration) error {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-timer.C:
		return nil
	case <-c.done:
		return c.reason
	}
}

// Handler runs one job: it returns the result, any JSON (or Undefined for
// none), or an error. Return the Cancel's reason when it is cancelled.
type Handler func(job *Job, cancel *Cancel) (any, error)

// Undefined is a handler's "no result": the outcome then has no result member.
var Undefined = &struct{ undefined bool }{true}

// NamedError is an error with a name, as the protocol carries one.
type NamedError struct {
	Name    string
	Message string
}

func (e *NamedError) Error() string { return e.Message }

// Unrecoverable fails a job for good: it is never retried.
func Unrecoverable(message string) error {
	return &NamedError{Name: "UnrecoverableJobError", Message: message}
}

// handlerNames are the handlers' names in the order the handshake lists them.
var handlerNames = []string{"echo", "progress", "fail", "fatal", "slow"}

// handlers are the job handlers, by name: replace them with your own.
var handlers = map[string]Handler{
	"echo": func(job *Job, _ *Cancel) (any, error) {
		if !job.HasData {
			return Undefined, nil
		}
		return job.Data, nil
	},
	"progress": func(job *Job, _ *Cancel) (any, error) {
		job.Progress(50)
		job.Log("half way")
		return Object{{"done", true}}, nil
	},
	"fail": func(job *Job, _ *Cancel) (any, error) {
		message := "failed"
		if value, ok := job.Field("message"); ok && value != nil {
			message = jsString(value)
		}
		return nil, errors.New(message)
	},
	"fatal": func(*Job, *Cancel) (any, error) {
		return nil, Unrecoverable("this job cannot succeed")
	},
	"slow": func(job *Job, cancel *Cancel) (any, error) {
		slept, given := job.Field("ms")
		if !given || slept == nil {
			slept = 60_000
		}
		ms := numberField(job, "ms", 60_000)
		every, stepped := job.Field("everyMs")
		everyMs := ms
		if stepped && every != nil {
			everyMs = numberField(job, "everyMs", ms)
		} else {
			stepped = false
		}
		end := float64(nowMs()) + ms
		step := 0
		for float64(nowMs()) < end {
			wait := math.Min(everyMs, math.Max(0, end-float64(nowMs())))
			if err := cancel.Sleep(time.Duration(wait * float64(time.Millisecond))); err != nil {
				return nil, err
			}
			if stepped && float64(nowMs()) < end {
				step++
				job.Progress(step)
			}
		}
		return Object{{"slept", slept}}, nil
	},
}

// numberField is a numeric member of the job's data, or fallback when it is absent or null.
func numberField(job *Job, key string, fallback float64) float64 {
	value, ok := job.Field(key)
	if !ok || value == nil {
		return fallback
	}
	if number, isNumber := value.(json.Number); isNumber {
		if float, err := strconv.ParseFloat(string(number), 64); err == nil {
			return float
		}
	}
	return math.NaN()
}

// jsString is a value as JavaScript's String() would write it, for a message.
func jsString(value any) string {
	if text, ok := value.(string); ok {
		return text
	}
	return string(mustMarshal(value))
}

// ── The store: fences, remembered attempts, and the status aliases ───────

// mu guards everything below: the store, the counters and the maps of attempts.
var mu sync.Mutex

type storeEntry struct {
	value     any
	expiresAt int64
}

var store = map[string]storeEntry{}

func storeGet(key string, now int64) (any, bool) {
	entry, ok := store[key]
	if !ok || entry.expiresAt <= now {
		delete(store, key)
		return nil, false
	}
	return entry.value, true
}

func storeSet(key string, value any, expiresAt int64) {
	store[key] = storeEntry{value, expiresAt}
}

// sweepStore drops the expired records now and then, so the map does not grow for good.
func sweepStore() {
	for range time.Tick(time.Minute) {
		mu.Lock()
		now := nowMs()
		for key, entry := range store {
			if entry.expiresAt <= now {
				delete(store, key)
			}
		}
		mu.Unlock()
	}
}

// done is a remembered outcome; running marks an attempt in progress.
type done struct{ outcome Object }
type running struct{}

// fenceAt is the instant in a fence, `<token>:<claimedAt>`.
func fenceAt(fence string) int64 {
	value, _ := strconv.ParseInt(fence[strings.LastIndex(fence, ":")+1:], 10, 64)
	return value
}

// compareFences orders two fences: negative when a is the older claim; false when they cannot be ordered.
func compareFences(a, b string) (int64, bool) {
	if a == b {
		return 0, true
	}
	left, right := fenceAt(a), fenceAt(b)
	if left == right {
		return 0, false
	}
	return left - right, true
}

// ── Attempts ─────────────────────────────────────────────────────────────

var (
	inFlight int
	draining bool
	// controllers are the running attempts' cancellations, by attempt id.
	controllers = map[string]*Cancel{}
	// inProgress are the attempts in progress, by idempotency key: a redelivery joins one.
	inProgress = map[string]*pending{}
	// watchers hear an attempt's progress and logs as they happen, by attempt id.
	watchers = map[string]*watchSet{}
)

// pending is an attempt in progress that a redelivery can wait on.
type pending struct {
	done    chan struct{}
	outcome Object
}

// watch hears one attempt's start and events, for a stream.
type watch struct {
	started    func(duplicate bool)
	progressed func(value any)
	log        func(at int64, line string)
}

// watchSet is the watches of one attempt.
type watchSet struct {
	list []*watch
}

func (s *watchSet) add(w *watch) { s.list = append(s.list, w) }

func (s *watchSet) remove(w *watch) {
	for i, entry := range s.list {
		if entry == w {
			s.list = append(s.list[:i:i], s.list[i+1:]...)
			return
		}
	}
}

func (s *watchSet) snapshot() []*watch {
	mu.Lock()
	defer mu.Unlock()
	return append([]*watch(nil), s.list...)
}

// Envelope is the part of an invoke an attempt reads.
type Envelope struct {
	ID         string
	Namespace  string
	Queue      string
	Kind       string
	Now        int64
	DeadlineAt int64
	Jobs       []map[string]any
}

// envelopeOf reads a validated invoke.
func envelopeOf(message map[string]any) *Envelope {
	envelope := &Envelope{Kind: "job"}
	envelope.ID, _ = asString(message["id"])
	envelope.Namespace, _ = asString(message["namespace"])
	envelope.Queue, _ = asString(message["queue"])
	if kind, ok := asString(message["kind"]); ok {
		envelope.Kind = kind
	}
	envelope.Now, _ = asInt(message["now"])
	envelope.DeadlineAt, _ = asInt(message["deadlineAt"])
	for _, entry := range message["jobs"].([]any) {
		job, _ := asObject(entry)
		envelope.Jobs = append(envelope.Jobs, job)
	}
	return envelope
}

// spec is the part of one job of an invoke an attempt reads.
type spec struct {
	id, name, fence, idempotencyKey string
	attempt                         int64
	timeoutMs                       *int64
	data                            any
	hasData                         bool
}

func specOf(job map[string]any) spec {
	var s spec
	s.id, _ = asString(job["id"])
	s.name, _ = asString(job["name"])
	s.fence, _ = asString(job["fence"])
	s.idempotencyKey, _ = asString(job["idempotencyKey"])
	s.attempt, _ = asInt(job["attempt"])
	if timeout, ok := asInt(job["timeoutMs"]); ok {
		s.timeoutMs = &timeout
	}
	s.data, s.hasData = job["data"]
	return s
}

// attemptID is an attempt's identity across queues.
func attemptID(ns, queue, job string, attempt int64) string {
	return string(mustMarshal([]any{ns, queue, job, attempt}))
}

// capacity is what the executor can take now. Call it with mu held.
func capacity() Object {
	return Object{
		{"inFlight", inFlight},
		{"max", config.maxConcurrency},
		{"accepting", !draining && inFlight < config.maxConcurrency},
	}
}

func rejected(job spec, code string, retryAfterMs *int64) Object {
	out := Object{{"op", "rejected"}, {"job", job.id}, {"attempt", job.attempt}, {"fence", job.fence}, {"code", code}}
	if retryAfterMs != nil {
		out = append(out, Field{"retryAfterMs", *retryAfterMs})
	}
	return out
}

func ms(value int64) *int64 { return &value }

// serializeError is an error as the protocol carries it.
func serializeError(err error) Object {
	var named *NamedError
	if errors.As(err, &named) {
		return Object{{"name", named.Name}, {"message", named.Message}}
	}
	return Object{{"name", "Error"}, {"message", err.Error()}}
}

// budgetOf is the attempt's time: the least of the executor's limit, the job's timeout, and the gateway's deadline less its own now.
func budgetOf(envelope *Envelope, job spec) int64 {
	budget := config.maxDurationMs
	if job.timeoutMs != nil && *job.timeoutMs > 0 && *job.timeoutMs < budget {
		budget = *job.timeoutMs
	}
	return max(0, min(budget, envelope.DeadlineAt-envelope.Now))
}

func timeoutError(ms int64) error {
	return &NamedError{Name: "JobTimeoutError", Message: fmt.Sprintf("Timed out after %dms", ms)}
}

// stdoutMu keeps the lines written on standard output whole.
var stdoutMu sync.Mutex

// emit writes one JSON line on standard output, for whoever runs this.
func emit(line Object) {
	stdoutMu.Lock()
	defer stdoutMu.Unlock()
	os.Stdout.Write(append(mustMarshal(line), '\n'))
}

// execute runs one attempt in a slot already taken; release frees it once
// the handler itself returns. It answers the outcome at the first of: the
// handler's return or error, its time running out, or a cancel.
func execute(envelope *Envelope, job spec, handler Handler, release func()) Object {
	id := attemptID(envelope.Namespace, envelope.Queue, job.id, job.attempt)
	cancel := newCancel()
	mu.Lock()
	controllers[id] = cancel
	heard, ok := watchers[id]
	if !ok {
		heard = &watchSet{}
		watchers[id] = heard
	}
	mu.Unlock()
	for _, w := range heard.snapshot() {
		w.started(false)
	}
	started := nowMs()
	emit(Object{{"ran", job.name}, {"job", job.id}, {"attempt", job.attempt}, {"at", started}})
	api := &Job{ID: job.id, Name: job.name, Data: job.data, HasData: job.hasData, Attempt: job.attempt, heard: heard.snapshot}
	base := func() Object {
		api.mu.Lock()
		defer api.mu.Unlock()
		out := Object{{"job", job.id}, {"attempt", job.attempt}, {"fence", job.fence}, {"durationMs", nowMs() - started}}
		if api.progress != nil {
			out = append(out, Field{"progress", api.progress})
		}
		if len(api.logs) > 0 {
			out = append(out, Field{"logs", append([]any(nil), api.logs...)})
		}
		return out
	}
	failure := func(err error) Object {
		status := "failed"
		var named *NamedError
		if errors.As(err, &named) && named.Name == "UnrecoverableJobError" {
			status = "failed-fatal"
		}
		return append(Object{{"op", "fail"}}, append(base(), Field{"status", status}, Field{"error", serializeError(err)})...)
	}
	budget := budgetOf(envelope, job)
	if budget <= 0 {
		cancel.abort(timeoutError(0))
	}
	handled := make(chan Object, 1)
	go func() {
		defer func() {
			if recovered := recover(); recovered != nil {
				handled <- failure(fmt.Errorf("%v", recovered))
			}
			release()
			mu.Lock()
			if controllers[id] == cancel {
				delete(controllers, id)
			}
			mu.Unlock()
		}()
		if reason := cancel.Reason(); reason != nil {
			handled <- failure(reason)
			return
		}
		result, err := handler(api, cancel)
		switch {
		case err != nil:
			handled <- failure(err)
		case result == Undefined:
			handled <- append(Object{{"op", "result"}}, append(base(), Field{"status", "completed"})...)
		default:
			handled <- append(Object{{"op", "result"}}, append(base(), Field{"status", "completed"}, Field{"result", result})...)
		}
	}()
	timer := time.AfterFunc(time.Duration(budget)*time.Millisecond, func() { cancel.abort(timeoutError(budget)) })
	var outcome Object
	select {
	case outcome = <-handled:
	case <-cancel.Done():
		outcome = failure(cancel.Reason())
	}
	api.mu.Lock()
	api.over = true
	api.mu.Unlock()
	timer.Stop()
	mu.Lock()
	if watchers[id] == heard {
		delete(watchers, id)
	}
	mu.Unlock()
	return outcome
}

// canaryName is the canary's job name.
const canaryName = "bun-jobs:canary"

// canary is the canary: steps progress values stepMs apart, one log line, and its nonce back.
func canary(job *Job, cancel *Cancel) (any, error) {
	data, _ := asObject(job.Data)
	bounded := func(key string, fallback, max int64) (int64, bool) {
		value, present := data[key]
		if !present {
			return fallback, true
		}
		n, ok := asInt(value)
		return n, ok && n >= 0 && n <= max
	}
	steps, stepsOK := bounded("steps", 3, 10)
	stepMs, stepMsOK := bounded("stepMs", 100, 1_000)
	nonce, nonceOK := asString(data["nonce"])
	if !nonceOK || units(nonce) > 128 || !stepsOK || !stepMsOK {
		return nil, Unrecoverable("A canary's data is { nonce: string (≤ 128), steps?: 0–10, stepMs?: 0–1000 }")
	}
	for step := int64(1); step <= steps; step++ {
		_ = cancel.Sleep(time.Duration(stepMs) * time.Millisecond)
		job.Progress(jsRound(float64(step) / float64(steps) * 100))
	}
	job.Log("canary " + nonce)
	return Object{{"nonce", nonce}, {"checks", []any{}}}, nil
}

// runJob is one job of an invoke: refused, joined, answered from memory, or
// run. w hears it start and its events, for a stream.
func runJob(envelope *Envelope, job spec, w *watch) Object {
	isCanary := job.name == canaryName
	var handler Handler
	if envelope.Kind != "run" {
		if isCanary {
			handler = canary
		} else {
			handler = handlers[job.name]
		}
	}
	if handler == nil {
		message := fmt.Sprintf(`No handler for "%s" on this executor`, job.name)
		if envelope.Kind == "run" {
			message = fmt.Sprintf(`No run handler for runner "%s" on this executor`, job.name)
		}
		return Object{
			{"op", "fail"}, {"job", job.id}, {"attempt", job.attempt}, {"fence", job.fence},
			{"status", "handler-not-found"},
			{"error", Object{{"name", "HandlerNotFoundError"}, {"message", message}}},
		}
	}
	id := attemptID(envelope.Namespace, envelope.Queue, job.id, job.attempt)
	mu.Lock()
	// A redelivery of an attempt in progress here joins it, holding no slot.
	if joined, ok := inProgress[job.idempotencyKey]; ok && !isCanary {
		heard := watchers[id]
		if heard != nil && w != nil {
			heard.add(w)
		}
		mu.Unlock()
		if w != nil {
			w.started(true)
		}
		<-joined.done
		if heard != nil && w != nil {
			mu.Lock()
			heard.remove(w)
			mu.Unlock()
		}
		return joined.outcome.With("job", job.id).With("attempt", job.attempt)
	}
	if draining {
		mu.Unlock()
		return rejected(job, "DRAINING", ms(0))
	}
	if inFlight >= config.maxConcurrency {
		mu.Unlock()
		return rejected(job, "BUSY", ms(retryAfterMs))
	}
	inFlight++
	var releaseOnce sync.Once
	release := func() {
		releaseOnce.Do(func() {
			mu.Lock()
			inFlight--
			mu.Unlock()
		})
	}
	subscribe := func() {
		if w == nil {
			return
		}
		mu.Lock()
		heard, ok := watchers[id]
		if !ok {
			heard = &watchSet{}
			watchers[id] = heard
		}
		heard.add(w)
		mu.Unlock()
	}
	// The canary writes nothing durable, so it is neither fenced nor remembered.
	if isCanary {
		mu.Unlock()
		subscribe()
		return execute(envelope, job, handler, release)
	}
	attempt := &pending{done: make(chan struct{})}
	inProgress[job.idempotencyKey] = attempt
	mu.Unlock()
	attempt.outcome = func() Object {
		now := nowMs()
		fenceKey := "f:" + string(mustMarshal([]any{envelope.Namespace, envelope.Queue, job.id}))
		attemptKey := "a:" + job.idempotencyKey
		aliasKey := "s:" + id
		mu.Lock()
		// Fencing: refuse a claim older than one already seen for this job.
		stored, known := storeGet(fenceKey, now)
		order, ordered := int64(0), false
		if known {
			order, ordered = compareFences(job.fence, stored.(string))
		}
		if known && ordered && order < 0 {
			mu.Unlock()
			release()
			return rejected(job, "STALE_FENCE", nil)
		}
		// Two claims at one instant cannot be ordered: let through, never stored.
		if !known || ordered {
			storeSet(fenceKey, job.fence, now+idempotencyTTLMs)
		}
		if before, ok := storeGet(attemptKey, now); ok {
			if remembered, isDone := before.(done); isDone {
				mu.Unlock()
				release()
				return remembered.outcome.With("job", job.id).With("attempt", job.attempt)
			}
		}
		runningUntil := now + budgetOf(envelope, job) + runningGraceMs
		storeSet(attemptKey, running{}, runningUntil)
		storeSet(aliasKey, job.idempotencyKey, max(runningUntil, now+idempotencyTTLMs))
		mu.Unlock()
		subscribe()
		outcome := execute(envelope, job, handler, release)
		at := nowMs()
		retained := outcome.Without("job").Without("attempt")
		mu.Lock()
		storeSet(attemptKey, done{retained}, at+idempotencyTTLMs)
		storeSet(aliasKey, job.idempotencyKey, at+idempotencyTTLMs)
		mu.Unlock()
		return outcome
	}()
	mu.Lock()
	if inProgress[job.idempotencyKey] == attempt {
		delete(inProgress, job.idempotencyKey)
	}
	mu.Unlock()
	close(attempt.done)
	return attempt.outcome
}

// ref is a job reference of a cancel or a status.
type ref struct {
	ns, queue, job string
	attempt        int64
}

func refsOf(message map[string]any) []ref {
	var out []ref
	for _, entry := range message["jobs"].([]any) {
		object, _ := asObject(entry)
		queue, _ := asObject(object["queue"])
		var r ref
		r.ns, _ = asString(queue["ns"])
		r.queue, _ = asString(queue["queue"])
		r.job, _ = asString(object["job"])
		r.attempt, _ = asInt(object["attempt"])
		out = append(out, r)
	}
	return out
}

func (r ref) head() Object {
	return Object{{"queue", Object{{"ns", r.ns}, {"queue", r.queue}}}, {"job", r.job}, {"attempt", r.attempt}}
}

// statusOf is what the executor knows of one attempt.
func statusOf(r ref) Object {
	out := r.head()
	id := attemptID(r.ns, r.queue, r.job, r.attempt)
	mu.Lock()
	defer mu.Unlock()
	now := nowMs()
	var record any
	if key, ok := storeGet("s:"+id, now); ok {
		record, _ = storeGet("a:"+key.(string), now)
	}
	if remembered, isDone := record.(done); isDone {
		return append(out, Field{"state", "done"}, Field{"outcome", remembered.outcome})
	}
	_, isRunning := record.(running)
	if _, live := controllers[id]; isRunning || live {
		return append(out, Field{"state", "running"})
	}
	return append(out, Field{"state", "unknown"})
}

// cancelJobs aborts the named attempts running here.
func cancelJobs(refs []ref, reason string) []any {
	out := []any{}
	for _, r := range refs {
		mu.Lock()
		cancel := controllers[attemptID(r.ns, r.queue, r.job, r.attempt)]
		mu.Unlock()
		cancelled := cancel != nil && cancel.Reason() == nil
		if cancelled {
			message := "Cancelled by the gateway"
			if reason != "" {
				message += " (" + reason + ")"
			}
			cancel.abort(&NamedError{Name: "AbortError", Message: message})
		}
		out = append(out, append(r.head(), Field{"cancelled", cancelled}))
	}
	return out
}

// ── Streams ──────────────────────────────────────────────────────────────

// streamsMu guards streams.
var streamsMu sync.Mutex

// streams are the streams kept for a re-attach, by invoke id.
var streams = map[string]*streamLog{}

// reader is one connection that hears a stream.
type reader struct {
	w      http.ResponseWriter
	format string
	ended  chan struct{}
}

// streamLog is one streamed invoke's frames, with the readers that hear them.
type streamLog struct {
	mu      sync.Mutex
	sid     string
	seq     int64
	frames  []streamFrame
	bytes   int
	dropped int64
	readers map[*reader]bool
	endedAt int64
}

type streamFrame struct {
	seq  int64
	op   string
	line string
}

func newStreamLog(sid string) *streamLog {
	return &streamLog{sid: sid, readers: map[*reader]bool{}}
}

func (s *streamLog) write(message Object) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.endedAt != 0 {
		return
	}
	s.seq++
	op, _ := message.Get("op")
	line := frame(s.sid, s.seq, string(mustMarshal(message)), config.secrets[0], "e", 0)
	s.frames = append(s.frames, streamFrame{s.seq, op.(string), line})
	s.bytes += len(line)
	for s.bytes > streamRetainedBytes && len(s.frames) > 1 {
		gone := s.frames[0]
		s.frames = s.frames[1:]
		s.bytes -= len(gone.line)
		s.dropped = gone.seq
	}
	for r := range s.readers {
		r.send(streamChunk(r.format, s.seq, op.(string), line))
	}
}

func (r *reader) send(text string) {
	_, _ = r.w.Write([]byte(text))
	if flusher, ok := r.w.(http.Flusher); ok {
		flusher.Flush()
	}
}

func (s *streamLog) end() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.endedAt == 0 {
		s.endedAt = nowMs()
	}
	for r := range s.readers {
		close(r.ended)
	}
	s.readers = map[*reader]bool{}
}

// open sends the frames after `after` to w, then the live ones until the
// stream ends or the reader goes; false when it cannot. id is echoed.
func (s *streamLog) open(w http.ResponseWriter, req *http.Request, format string, after int64, id string) bool {
	s.mu.Lock()
	if after > s.seq || after < s.dropped {
		s.mu.Unlock()
		return false
	}
	streamHeaders(w, format, id)
	w.WriteHeader(http.StatusOK)
	r := &reader{w: w, format: format, ended: make(chan struct{})}
	if format == "sse" {
		r.send(": open\n\n")
	}
	for _, entry := range s.frames {
		if entry.seq > after {
			r.send(streamChunk(format, entry.seq, entry.op, entry.line))
		}
	}
	if s.endedAt != 0 {
		s.mu.Unlock()
		return true
	}
	if flusher, ok := w.(http.Flusher); ok {
		flusher.Flush()
	}
	s.readers[r] = true
	s.mu.Unlock()
	select {
	case <-r.ended:
	case <-req.Context().Done():
		s.mu.Lock()
		delete(s.readers, r)
		s.mu.Unlock()
	}
	return true
}

// streamHeaders sets a stream's headers.
func streamHeaders(w http.ResponseWriter, format string, id string) {
	header := w.Header()
	if format == "sse" {
		header.Set("content-type", "text/event-stream; charset=utf-8")
	} else {
		header.Set("content-type", "application/x-ndjson; charset=utf-8")
	}
	header.Set("cache-control", "no-cache, no-transform")
	header.Set("x-accel-buffering", "no")
	header.Set("bun-jobs-protocol", "1")
	if id != "" {
		header.Set("bun-jobs-id", id)
	}
}

// sweepStreams drops the finished streams kept past their time.
func sweepStreams() {
	now := nowMs()
	streamsMu.Lock()
	defer streamsMu.Unlock()
	for sid, log := range streams {
		log.mu.Lock()
		ended := log.endedAt
		log.mu.Unlock()
		if ended != 0 && now-ended > streamLingerMs {
			delete(streams, sid)
		}
	}
}

// streamInvoke answers an invoke as a stream of frames, kept for a re-attach.
func streamInvoke(w http.ResponseWriter, req *http.Request, envelope *Envelope, format string, id string) {
	sweepStreams()
	log := newStreamLog(envelope.ID)
	streamsMu.Lock()
	streams[envelope.ID] = log
	streamsMu.Unlock()
	var runningMu sync.Mutex
	var runningJobs []Object
	setRunning := func(jobID string, entry Object) {
		runningMu.Lock()
		defer runningMu.Unlock()
		kept := runningJobs[:0:0]
		for _, item := range runningJobs {
			if value, _ := item.Get("job"); value != jobID {
				kept = append(kept, item)
			}
		}
		if entry != nil {
			kept = append(kept, entry)
		}
		runningJobs = kept
	}
	go func() {
		beat := time.NewTicker(time.Duration(min(config.heartbeatMs, streamHeartbeatCapMs)) * time.Millisecond)
		defer beat.Stop()
		var wg sync.WaitGroup
		for index, entry := range envelope.Jobs {
			job := specOf(entry)
			wg.Add(1)
			go func() {
				defer wg.Done()
				var pseqMu sync.Mutex
				pseq := int64(0)
				streamed := false
				w := &watch{
					started: func(duplicate bool) {
						pseqMu.Lock()
						streamed = true
						pseqMu.Unlock()
						setRunning(job.id, Object{{"job", job.id}, {"attempt", job.attempt}, {"since", nowMs()}})
						accepted := Object{{"op", "accepted"}, {"job", job.id}, {"attempt", job.attempt}, {"fence", job.fence}}
						if duplicate {
							accepted = append(accepted, Field{"duplicate", true})
						}
						log.write(append(accepted, Field{"at", nowMs()}))
					},
					progressed: func(value any) {
						pseqMu.Lock()
						pseq++
						n := pseq
						pseqMu.Unlock()
						log.write(Object{{"op", "progress"}, {"job", job.id}, {"attempt", job.attempt}, {"pseq", n}, {"progress", value}, {"at", nowMs()}})
					},
					log: func(at int64, line string) {
						log.write(Object{{"op", "log"}, {"job", job.id}, {"attempt", job.attempt}, {"level", "info"}, {"message", line}, {"at", at}})
					},
				}
				var outcome Object
				if int64(index) < config.maxBatch {
					outcome = runJob(envelope, job, w)
				} else {
					outcome = rejected(job, "BUSY", ms(0))
				}
				setRunning(job.id, nil)
				pseqMu.Lock()
				wasStreamed := streamed
				pseqMu.Unlock()
				// Lines already sent as frames are not sent twice.
				if wasStreamed {
					outcome = outcome.Without("logs")
				}
				log.write(outcome.With("at", nowMs()))
			}()
		}
		finished := make(chan struct{})
		go func() {
			wg.Wait()
			close(finished)
		}()
		for {
			select {
			case <-beat.C:
				runningMu.Lock()
				list := make([]any, 0, len(runningJobs))
				for _, item := range runningJobs {
					list = append(list, item)
				}
				runningMu.Unlock()
				mu.Lock()
				current := capacity()
				mu.Unlock()
				log.write(Object{{"op", "heartbeat"}, {"running", list}, {"capacity", current}, {"at", nowMs()}})
			case <-finished:
				log.write(Object{{"op", "close"}, {"code", "COMPLETE"}, {"at", nowMs()}})
				log.end()
				return
			}
		}
	}()
	log.open(w, req, format, 0, id)
}
