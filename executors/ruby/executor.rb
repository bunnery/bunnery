# frozen_string_literal: true

# A reference remote executor for @bunnery/jobs in Ruby: protocol version 1
# over HTTP (`http` and `http-stream`) and, with EXECUTOR_BINDING=tcp, the
# `tcp` binding (lib/tcp.rb), on the standard library alone.
#
#   EXECUTOR_SECRET=change-me-to-a-long-random-secret ruby executor.rb
#
# Read it top to bottom: configuration and handlers, the store, attempts,
# streams, the answers and routes, then the server. lib/protocol.rb holds
# what does not depend on HTTP; lib/http.rb is the HTTP/1.1 server; lib/tcp.rb
# the tcp binding.

require "monitor"
require_relative "lib/protocol"
require_relative "lib/http"
require_relative "lib/tcp"

module BunJobs
  P = Protocol

  # ── Configuration ──────────────────────────────────────────────────────

  # One whole-number environment variable, or its default.
  def self.integer(name, fallback, minimum, maximum)
    raw = ENV.fetch(name, "")
    return fallback if raw.empty?

    value = Integer(raw.strip, 10, exception: false)
    if value.nil? || value < minimum || value > maximum
      warn "#{name} must be a whole number from #{minimum} to #{maximum}"
      exit 2
    end
    value
  end

  SECRETS = ENV.fetch("EXECUTOR_SECRET", "").split(",").reject(&:empty?).freeze
  NAME = ENV.fetch("EXECUTOR_NAME", "ruby")
  HOST = ENV.fetch("EXECUTOR_HOST", "127.0.0.1")
  PORT = integer("EXECUTOR_PORT", 0, 0, 65_535)
  MOUNT = ENV.fetch("EXECUTOR_PATH", "/bun-jobs").sub(%r{/+\z}, "")
  HEARTBEAT_MS = integer("EXECUTOR_HEARTBEAT_MS", 5_000, 1_000, 60_000)
  MAX_CONCURRENCY = integer("EXECUTOR_MAX_CONCURRENCY", 64, 1, 100_000)
  MAX_BATCH = integer("EXECUTOR_MAX_BATCH", 1, 1, 1_000)
  MAX_DURATION_MS = integer("EXECUTOR_MAX_DURATION_MS", 300_000, 1, 86_400_000)
  MAX_BODY_BYTES = integer("EXECUTOR_MAX_BODY_BYTES", 1_048_576, 1_024, 1_073_741_824)
  DRAIN_GRACE_MS = integer("EXECUTOR_DRAIN_GRACE_MS", 30_000, 0, 3_600_000)

  SDK = "bunnery-reference-ruby/1"
  IDEMPOTENCY_TTL_MS = 600_000
  RETRY_AFTER_MS = 1_000
  STREAM_HEARTBEAT_CAP_MS = 8_000
  RUNNING_GRACE_MS = 30_000
  STREAM_LINGER_MS = 60_000
  STREAM_RETAINED_BYTES = 1_048_576
  CANARY = "bun-jobs:canary"

  # Raised by a handler to fail its job for good: never retried.
  class UnrecoverableJobError < StandardError; end

  # An attempt that ran out of time.
  class JobTimeoutError < StandardError; end

  # An attempt the gateway cancelled.
  class AbortError < StandardError; end

  # A handler's "no result": the outcome then has no result member.
  UNDEFINED = Object.new.freeze

  # A value to come, which one thread sets and others wait for.
  class Future
    def initialize
      @lock = Mutex.new
      @ready = ConditionVariable.new
      @done = false
    end

    # Sets the value (or the error) once; false when it was already set.
    def settle(value = nil, error = nil)
      @lock.synchronize do
        return false if @done

        @done = true
        @value = value
        @error = error
        @ready.broadcast
        true
      end
    end

    def value
      @lock.synchronize { @ready.wait(@lock) until @done }
      raise @error if @error

      @value
    end
  end

  # An attempt's cancellation: aborted once cancelled or out of time, with its reason.
  class Cancel
    attr_reader :reason

    def initialize
      @lock = Mutex.new
      @changed = ConditionVariable.new
      @listeners = []
      @reason = nil
    end

    def aborted?
      !@reason.nil?
    end

    # Sleeps up to seconds; true when aborted meanwhile (then raise reason).
    def wait(seconds)
      deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + seconds
      @lock.synchronize do
        until aborted?
          left = deadline - Process.clock_gettime(Process::CLOCK_MONOTONIC)
          break if left <= 0

          @changed.wait(@lock, left)
        end
        aborted?
      end
    end

    # Sleeps up to seconds, or raises the reason once it aborts.
    def sleep(seconds)
      raise @reason if wait(seconds)
    end

    def abort(reason)
      listeners = @lock.synchronize do
        return if aborted?

        @reason = reason
        @changed.broadcast
        @listeners.tap { @listeners = [] }
      end
      listeners.each(&:call)
    end

    def on_abort(&listener)
      @lock.synchronize do
        unless aborted?
          @listeners << listener
          return
        end
      end
      listener.call
    end
  end

  # What a handler gets: id, name, data, attempt, field, log and progress.
  class Job
    attr_reader :id, :name, :data, :attempt

    def initialize(job, on_log, on_progress)
      @id = job["id"]
      @name = job["name"]
      @data = job["data"]
      @attempt = job["attempt"]
      @has_data = job.key?("data")
      @on_log = on_log
      @on_progress = on_progress
    end

    # Whether the job has data at all (a null is data).
    def data?
      @has_data
    end

    # A member of the job's data when the data is an object.
    def field(key)
      @data.is_a?(Hash) ? @data[key] : nil
    end

    # Adds a line to the job's log: streamed at once on http-stream, sent with the outcome on http.
    def log(line)
      @on_log.call(line.to_s)
    end

    # Sets the job's progress, any JSON.
    def progress(value)
      @on_progress.call(value)
    end
  end

  # The handlers, by job name: each takes the job and its cancellation, and
  # returns the result (any JSON; UNDEFINED for none) or raises. Replace them
  # with your own.
  HANDLERS = {
    "echo" => ->(job, _cancel) { job.data? ? job.data : UNDEFINED },
    "progress" => lambda do |job, _cancel|
      job.progress(50)
      job.log("half way")
      { "done" => true }
    end,
    "fail" => lambda do |job, _cancel|
      message = job.field("message")
      raise StandardError, message.nil? ? "failed" : (message.is_a?(String) ? message : P.dumps(message))
    end,
    "fatal" => ->(_job, _cancel) { raise UnrecoverableJobError, "this job cannot succeed" },
    "slow" => lambda do |job, cancel|
      ms = job.field("ms") || 60_000
      every = job.field("everyMs")
      finish = P.now_ms + ms
      step = 0
      while P.now_ms < finish
        cancel.sleep([every || ms, [0, finish - P.now_ms].max].min / 1000.0)
        if every && P.now_ms < finish
          step += 1
          job.progress(step)
        end
      end
      { "slept" => ms }
    end,
  }.freeze

  # ── State: the store, the attempts and the streams ─────────────────────

  # One lock for the decisions that must not interleave: slots, fences, records.
  LOCK = Monitor.new
  STORE = {}
  REPLAY = P::ReplayCache.new
  CONTROLLERS = {}
  IN_PROGRESS = {}
  WATCHERS = {}
  STREAMS = {}
  STATE = { in_flight: 0, draining: false, open: 0 }
  OUT = Mutex.new

  module_function

  # One JSON line on standard output, for whoever runs this.
  def report(line)
    OUT.synchronize { $stdout.write("#{P.dumps(line)}\n") }
  end

  def store_get(key, now = nil)
    entry = STORE[key]
    if entry.nil? || entry[1] <= (now || P.now_ms)
      STORE.delete(key)
      return nil
    end
    entry[0]
  end

  def store_set(key, value, expires_at)
    STORE[key] = [value, expires_at]
  end

  def attempt_id(ns, queue, job, attempt)
    P.dumps([ns, queue, job, attempt])
  end

  def fence_at(fence)
    fence[(fence.rindex(":") + 1)..].to_i
  end

  # Negative when a is the older claim; nil when two claims at one instant cannot be ordered.
  def compare_fences(a, b)
    return 0 if a == b

    left = fence_at(a)
    right = fence_at(b)
    left == right ? nil : left - right
  end

  def capacity
    {
      "inFlight" => STATE[:in_flight],
      "max" => MAX_CONCURRENCY,
      "accepting" => !STATE[:draining] && STATE[:in_flight] < MAX_CONCURRENCY,
    }
  end

  def rejected(job, code, retry_after = nil)
    out = { "op" => "rejected", "job" => job["id"], "attempt" => job["attempt"], "fence" => job["fence"], "code" => code }
    out["retryAfterMs"] = retry_after unless retry_after.nil?
    out
  end

  def serialize_error(error)
    name = error.class.name.split("::").last
    # A plain error is an Error, as the other languages name it.
    name = "Error" if %w[StandardError RuntimeError].include?(name)
    { "name" => name, "message" => error.message }
  end

  # The least of the executor's limit, the job's timeout, and the gateway's deadline less its own now.
  def budget_of(envelope, job)
    budget = MAX_DURATION_MS
    timeout = job["timeoutMs"]
    budget = timeout.to_i if !timeout.nil? && timeout.positive? && timeout < budget
    [0, [budget, (envelope["deadlineAt"] - envelope["now"]).to_i].min].max
  end

  # Frees one slot, once.
  def releaser
    released = false
    lambda do
      LOCK.synchronize do
        next if released

        released = true
        STATE[:in_flight] -= 1
      end
    end
  end

  # Runs one attempt in a reserved slot; answers at the first of its return, its time, or a cancel.
  def execute(envelope, job, handler, release)
    ref = attempt_id(envelope["namespace"], envelope["queue"], job["id"], job["attempt"])
    cancel = Cancel.new
    heard = LOCK.synchronize do
      CONTROLLERS[ref] = cancel
      WATCHERS[ref] ||= []
    end
    heard.dup.each { |watch| watch.started(false) }
    started = P.now_ms
    logs = []
    state = { over: false }
    report({ "ran" => job["name"], "job" => job["id"], "attempt" => job["attempt"], "at" => started })

    on_log = lambda do |line|
      next if state[:over]

      entry = { "at" => P.now_ms, "line" => line }
      logs << entry
      heard.dup.each { |watch| watch.log(entry) }
    end
    on_progress = lambda do |value|
      next if state[:over]

      state[:progress] = value
      state[:has_progress] = true
      heard.dup.each { |watch| watch.progressed(value) }
    end
    base = lambda do
      out = { "job" => job["id"], "attempt" => job["attempt"], "fence" => job["fence"], "durationMs" => P.now_ms - started }
      out["progress"] = state[:progress] if state[:has_progress]
      out["logs"] = logs.dup unless logs.empty?
      out
    end
    failure = lambda do |error|
      status = error.is_a?(UnrecoverableJobError) ? "failed-fatal" : "failed"
      { "op" => "fail" }.merge(base.call).merge("status" => status, "error" => serialize_error(error))
    end
    settled = Future.new
    settle = lambda do |outcome|
      LOCK.synchronize do
        state[:over] = true if settled.settle(outcome)
      end
    end

    ms = budget_of(envelope, job)
    cancel.abort(JobTimeoutError.new("Timed out after 0ms")) if ms <= 0
    cancel.on_abort { settle.call(failure.call(cancel.reason)) }
    timer = Thread.new do
      Kernel.sleep(ms / 1000.0)
      cancel.abort(JobTimeoutError.new("Timed out after #{ms}ms"))
    end

    api = Job.new(job, on_log, on_progress)
    Thread.new do
      unless cancel.aborted?
        result = handler.call(api, cancel)
        out = { "op" => "result" }.merge(base.call).merge("status" => "completed")
        out["result"] = P.loads(P.dumps(result)) unless result.equal?(UNDEFINED)
        settle.call(out)
      end
    rescue Exception => e # rubocop:disable Lint/RescueException -- a handler's failure is the job's
      settle.call(failure.call(e))
    ensure
      release.call
      LOCK.synchronize { CONTROLLERS.delete(ref) if CONTROLLERS[ref].equal?(cancel) }
    end
    outcome = settled.value
    timer.kill
    LOCK.synchronize { WATCHERS.delete(ref) if WATCHERS[ref].equal?(heard) }
    outcome
  end

  # The protocol's canary: steps progress values stepMs apart, one log line, its nonce back.
  def canary(job, cancel)
    data = job.data.is_a?(Hash) ? job.data : {}
    bounded = lambda do |key, fallback, maximum|
      next fallback unless data.key?(key)

      value = data[key]
      P.int?(value, 0) && value <= maximum ? value.to_i : nil
    end
    steps = bounded.call("steps", 3, 10)
    step_ms = bounded.call("stepMs", 100, 1_000)
    nonce = data["nonce"]
    if !job.data.is_a?(Hash) || !nonce.is_a?(String) || P.units(nonce) > 128 || steps.nil? || step_ms.nil?
      raise UnrecoverableJobError, "A canary's data is { nonce: string (≤ 128), steps?: 0–10, stepMs?: 0–1000 }"
    end

    (1..steps).each do |step|
      cancel.wait(step_ms / 1000.0)
      job.progress(P.js_round(step.to_f / steps * 100))
    end
    job.log("canary #{nonce}")
    { "nonce" => nonce, "checks" => [] }
  end

  # One job of an invoke: refused, joined, answered from memory, or run.
  def run_job(envelope, job, watch = nil)
    is_canary = job["name"] == CANARY
    is_run = envelope["kind"] == "run"
    handler = is_run ? nil : (is_canary ? method(:canary) : HANDLERS[job["name"]])
    if handler.nil?
      what = is_run ? "run handler for runner \"#{job['name']}\"" : "handler for \"#{job['name']}\""
      return {
        "op" => "fail", "job" => job["id"], "attempt" => job["attempt"], "fence" => job["fence"],
        "status" => "handler-not-found",
        "error" => { "name" => "HandlerNotFoundError", "message" => "No #{what} on this executor" },
      }
    end
    ref = attempt_id(envelope["namespace"], envelope["queue"], job["id"], job["attempt"])
    key = job["idempotencyKey"]
    joined = nil
    heard = nil
    pending = nil
    refusal = LOCK.synchronize do
      joined = is_canary ? nil : IN_PROGRESS[key]
      if joined
        heard = watch && WATCHERS[ref]
        heard&.push(watch)
        nil
      elsif STATE[:draining]
        rejected(job, "DRAINING", 0)
      elsif STATE[:in_flight] >= MAX_CONCURRENCY
        rejected(job, "BUSY", RETRY_AFTER_MS)
      else
        STATE[:in_flight] += 1
        pending = Future.new
        IN_PROGRESS[key] = pending unless is_canary
        nil
      end
    end
    return refusal if refusal

    if joined
      # A redelivery of an attempt in progress here joins it, holding no slot.
      watch&.started(true)
      begin
        return joined.value.merge("job" => job["id"], "attempt" => job["attempt"])
      ensure
        LOCK.synchronize { heard&.delete(watch) }
      end
    end
    begin
      outcome = run_reserved(envelope, job, handler, releaser, watch, ref, is_canary)
      pending.settle(outcome)
      outcome
    rescue Exception => e # rubocop:disable Lint/RescueException -- passed on to the joined
      pending.settle(nil, e)
      raise
    ensure
      LOCK.synchronize { IN_PROGRESS.delete(key) if IN_PROGRESS[key].equal?(pending) }
    end
  end

  def run_reserved(envelope, job, handler, release, watch, ref, is_canary)
    subscribe = -> { LOCK.synchronize { (WATCHERS[ref] ||= []) << watch } if watch }
    # The canary writes nothing durable, so it is neither fenced nor remembered.
    if is_canary
      subscribe.call
      return execute(envelope, job, handler, release)
    end

    now = P.now_ms
    fence_key = "f:#{P.dumps([envelope['namespace'], envelope['queue'], job['id']])}"
    attempt_key = "a:#{job['idempotencyKey']}"
    early = LOCK.synchronize do
      stored = store_get(fence_key, now)
      order = stored.nil? ? nil : compare_fences(job["fence"], stored)
      if !order.nil? && order.negative?
        release.call
        next rejected(job, "STALE_FENCE")
      end
      # Two claims at one instant cannot be ordered: let through, never stored.
      store_set(fence_key, job["fence"], now + IDEMPOTENCY_TTL_MS) if stored.nil? || !order.nil?
      before = store_get(attempt_key, now)
      if before && before["kind"] == "done"
        release.call
        next before["outcome"].merge("job" => job["id"], "attempt" => job["attempt"])
      end
      running_until = now + budget_of(envelope, job) + RUNNING_GRACE_MS
      store_set(attempt_key, { "kind" => "running" }, running_until)
      store_set("s:#{ref}", job["idempotencyKey"], [running_until, now + IDEMPOTENCY_TTL_MS].max)
      nil
    end
    return early if early

    subscribe.call
    outcome = execute(envelope, job, handler, release)
    at = P.now_ms
    retained = outcome.except("job", "attempt")
    LOCK.synchronize do
      store_set(attempt_key, { "kind" => "done", "outcome" => retained }, at + IDEMPOTENCY_TTL_MS)
      store_set("s:#{ref}", job["idempotencyKey"], at + IDEMPOTENCY_TTL_MS)
    end
    outcome
  end

  def ref_head(ref)
    { "queue" => { "ns" => ref["queue"]["ns"], "queue" => ref["queue"]["queue"] }, "job" => ref["job"], "attempt" => ref["attempt"] }
  end

  def status_of(ref)
    out = ref_head(ref)
    key = attempt_id(ref["queue"]["ns"], ref["queue"]["queue"], ref["job"], ref["attempt"])
    record, running = LOCK.synchronize do
      alias_key = store_get("s:#{key}")
      [alias_key && store_get("a:#{alias_key}"), CONTROLLERS.key?(key)]
    end
    return out.merge("state" => "done", "outcome" => record["outcome"]) if record && record["kind"] == "done"
    return out.merge("state" => "running") if (record && record["kind"] == "running") || running

    out.merge("state" => "unknown")
  end

  def cancel_jobs(refs, reason)
    refs.map do |ref|
      cancel = LOCK.synchronize { CONTROLLERS[attempt_id(ref["queue"]["ns"], ref["queue"]["queue"], ref["job"], ref["attempt"])] }
      cancelled = !cancel.nil? && !cancel.aborted?
      cancel.abort(AbortError.new(reason ? "Cancelled by the gateway (#{reason})" : "Cancelled by the gateway")) if cancelled
      ref_head(ref).merge("cancelled" => cancelled)
    end
  end

  # ── Streams ────────────────────────────────────────────────────────────

  # One answer a stream writes to.
  class StreamReader
    attr_reader :format

    def initialize(response, format)
      @response = response
      @format = format
      @dead = false
    end

    def dead?
      @dead
    end

    def write(text)
      return if @dead

      @response.write(text)
    rescue Http::Gone
      @dead = true
    end
  end

  # One streamed invoke's frames, numbered and MAC'd, kept a minute for a re-attach.
  class StreamLog
    attr_reader :seq, :ended_at

    def initialize(sid)
      @sid = sid
      @seq = 0
      @frames = []
      @bytes = 0
      @dropped = 0
      @readers = []
      @ended_at = nil
      @lock = Monitor.new
      @ended = @lock.new_cond
    end

    def write(message)
      @lock.synchronize do
        return unless @ended_at.nil?

        @seq += 1
        line = P.frame(@sid, @seq, P.dumps(message), SECRETS[0])
        @frames << [@seq, message["op"], line]
        @bytes += line.bytesize
        while @bytes > STREAM_RETAINED_BYTES && @frames.length > 1
          gone = @frames.shift
          @bytes -= gone[2].bytesize
          @dropped = gone[0]
        end
        @readers.each { |reader| reader.write(P.stream_chunk(reader.format, @seq, message["op"], line)) }
      end
    end

    def end_stream
      @lock.synchronize do
        @ended_at ||= P.now_ms
        @ended.broadcast
      end
    end

    # Sends the frames after `after`, then the live ones; false when it cannot.
    def attach(reader, after)
      @lock.synchronize do
        return false if after > @seq || after < @dropped

        reader.write(": open\n\n") if reader.format == "sse"
        @frames.each { |seq, op, line| reader.write(P.stream_chunk(reader.format, seq, op, line)) if seq > after }
        @readers << reader if @ended_at.nil?
        true
      end
    end

    # Holds the answer open until the stream ends or its reader goes.
    def follow(reader)
      @lock.synchronize do
        @ended.wait(0.2) while @ended_at.nil? && !reader.dead?
        @readers.delete(reader)
      end
    end

    def detach(reader)
      @lock.synchronize { @readers.delete(reader) }
    end
  end

  def sweep_streams
    now = P.now_ms
    LOCK.synchronize { STREAMS.delete_if { |_, log| log.ended_at && now - log.ended_at > STREAM_LINGER_MS } }
  end

  # Hears one attempt's start and events, for a stream.
  class Watch
    def initialize(started, progressed, logged)
      @started = started
      @progressed = progressed
      @logged = logged
    end

    def started(duplicate)
      @started.call(duplicate)
    end

    def progressed(value)
      @progressed.call(value)
    end

    def log(entry)
      @logged.call(entry)
    end
  end

  def stream_invoke(response, envelope, format, reply)
    sweep_streams
    log = StreamLog.new(envelope["id"])
    LOCK.synchronize { STREAMS[envelope["id"]] = log }
    response.head(200, stream_headers(format, reply))
    reader = StreamReader.new(response, format)
    log.attach(reader, 0)
    running = {}
    beat = Thread.new do
      loop do
        Kernel.sleep([HEARTBEAT_MS, STREAM_HEARTBEAT_CAP_MS].min / 1000.0)
        log.write({ "op" => "heartbeat", "running" => running.values, "capacity" => capacity, "at" => P.now_ms })
      end
    end
    threads = envelope["jobs"].each_with_index.map do |job, index|
      Thread.new do
        pseq = 0
        streamed = false
        watch = Watch.new(
          lambda do |duplicate|
            streamed = true
            running[job["id"]] = { "job" => job["id"], "attempt" => job["attempt"], "since" => P.now_ms }
            message = { "op" => "accepted", "job" => job["id"], "attempt" => job["attempt"], "fence" => job["fence"] }
            message["duplicate"] = true if duplicate
            log.write(message.merge("at" => P.now_ms))
          end,
          lambda do |value|
            pseq += 1
            log.write({ "op" => "progress", "job" => job["id"], "attempt" => job["attempt"], "pseq" => pseq, "progress" => value, "at" => P.now_ms })
          end,
          lambda do |entry|
            log.write({ "op" => "log", "job" => job["id"], "attempt" => job["attempt"], "level" => "info", "message" => entry["line"], "at" => entry["at"] })
          end,
        )
        outcome = index < MAX_BATCH ? run_job(envelope, job, watch) : rejected(job, "BUSY", 0)
        running.delete(job["id"])
        # Lines already sent as frames are not sent twice.
        outcome = outcome.except("logs") if streamed
        log.write(outcome.merge("at" => P.now_ms))
      end
    end
    threads.each(&:join)
    beat.kill
    log.write({ "op" => "close", "code" => "COMPLETE", "at" => P.now_ms })
    log.end_stream
    log.detach(reader)
    response.finish
  end

  def stream_headers(format, reply)
    headers = {
      "content-type" => format == "sse" ? "text/event-stream; charset=utf-8" : "application/x-ndjson; charset=utf-8",
      "cache-control" => "no-cache, no-transform",
      "x-accel-buffering" => "no",
      "bun-jobs-protocol" => "1",
    }
    headers["bun-jobs-id"] = reply unless reply.empty?
    headers
  end

  # ── Answers ────────────────────────────────────────────────────────────

  # Sends JSON; signed as a response once `signed` is the authenticated
  # request's id (or ""). A request not yet authenticated gets no signature,
  # so nobody obtains one over bytes they chose.
  def send_json(response, status, body, signed, content_type = "application/json", extra = {})
    text = P.dumps(body)
    headers = {
      "content-type" => content_type,
      "cache-control" => "no-store",
      "bun-jobs-protocol" => "1",
      "content-length" => text.bytesize.to_s,
    }.merge(extra)
    unless signed.nil?
      headers["bun-jobs-signature"] = P.sign(text, direction: "response", secrets: SECRETS)
      headers["bun-jobs-id"] = signed unless signed.empty?
    end
    response.head(status, headers)
    response.finish(text)
  end

  def problem(response, status, code, signed, extras = {}, headers = {})
    send_json(response, status, P.problem_body(status, code, extras), signed, "application/problem+json", headers)
  end

  # An id worth echoing, or "".
  def echoable(value)
    value.is_a?(String) && value.match?(P::ID_PATTERN) ? value : ""
  end

  # ── Routes ─────────────────────────────────────────────────────────────

  ROOT_PROBES = %w[/healthz /readyz].freeze

  def route(request, response)
    path = request.path
    unless MOUNT.empty? || path == MOUNT || path.start_with?("#{MOUNT}/") || ROOT_PROBES.include?(path)
      send_json(response, 404, {
        "type" => "about:blank", "title" => "Not Found", "status" => 404,
        "detail" => "The remote executor is mounted at #{MOUNT.empty? ? '/' : MOUNT}",
      }, nil, "application/problem+json")
      return
    end
    method = request.method.upcase
    if %w[GET HEAD].include?(method)
      segment = path.sub(%r{/+\z}, "").split("/").last.to_s
      query = request.query
      if query.key?("stream")
        reattach(request, response, query["stream"])
      elsif segment == "healthz"
        send_json(response, 200, { "ok" => true }, nil)
      elsif segment == "readyz"
        if STATE[:draining]
          send_json(response, 503, { "ready" => false, "reason" => "draining" }, nil)
        elsif STATE[:in_flight] >= MAX_CONCURRENCY
          send_json(response, 503, { "ready" => false, "reason" => "busy" }, nil)
        else
          send_json(response, 200, { "ready" => true }, nil)
        end
      else
        handshake(request, response)
      end
      return
    end
    if method != "POST"
      problem(response, 405, "UNSUPPORTED_OP", nil, { "detail" => "GET answers the handshake; every other operation is a POST" }, { "allow" => "GET, HEAD, POST" })
      return
    end
    post(request, response)
  end

  def handshake(request, response)
    header = request["bun-jobs-signature"]
    request_id = request["bun-jobs-id"]
    authenticated = nil
    authenticated = P.verify(nil, header, direction: "request", secrets: SECRETS, id: request_id, replay: REPLAY)[:ok] unless header.nil?
    document = {
      "v" => 1, "op" => "handshake", "protocols" => P::PROTOCOLS, "authenticated" => authenticated,
      "maxBatch" => MAX_BATCH, "maxDurationMs" => MAX_DURATION_MS, "now" => P.now_ms,
    }
    unless authenticated == true
      send_json(response, 200, document, nil)
      return
    end
    features = %w[cancel health canary replay-protection progress-stream stream-resume idempotency fencing attempt-status]
    send_json(response, 200, document.merge(
      "name" => NAME,
      "runtime" => "ruby/#{RUBY_VERSION}",
      "sdk" => SDK,
      "names" => HANDLERS.keys,
      "maxBodyBytes" => MAX_BODY_BYTES,
      "features" => features.to_h { |name| [name, "v1"] },
      "secretHash" => P.secret_hash(SECRETS[0]),
    ), echoable(request_id))
  end

  def reattach(request, response, sid)
    request_id = request["bun-jobs-id"]
    after = request["last-event-id"].to_s.strip
    if !request_id.is_a?(String) || !request_id.match?(P::ID_PATTERN)
      problem(response, 401, "SIGNATURE_MISSING", nil, { "detail" => "A re-attach needs a bun-jobs-id" })
      return
    end
    from = after.empty? ? "0" : after
    verified = P.verify("BJ1-REATTACH\n#{sid}\n#{from}\n#{request_id}", request["bun-jobs-signature"], direction: "request", secrets: SECRETS, replay: REPLAY)
    unless verified[:ok]
      problem(response, 401, verified[:code], nil, { "detail" => verified[:detail] })
      return
    end
    sweep_streams
    log = LOCK.synchronize { STREAMS[sid] }
    format = P.negotiate_stream(request["accept"]) || "sse"
    if log.nil? || !from.match?(/\A(?:0|[1-9][0-9]{0,15})\z/) || from.to_i > log.seq
      problem(response, 404, "ATTEMPT_UNKNOWN", request_id, { "detail" => "This executor does not hold that stream from there" })
      return
    end
    response.head(200, stream_headers(format, request_id))
    reader = StreamReader.new(response, format)
    log.follow(reader) if log.attach(reader, from.to_i)
    response.finish
  end

  # The protocol header, the size, the signature, JSON, the version, the schema, then the op.
  def post(request, response)
    version = request["bun-jobs-protocol"]
    unsupported = { "detail" => "This executor speaks protocol 1", "supported" => P::PROTOCOLS }
    if !version.nil? && !P::PROTOCOLS.map(&:to_s).include?(version.strip)
      problem(response, 400, "UNSUPPORTED_PROTOCOL", nil, unsupported)
      return
    end
    if request.too_large?
      problem(response, 413, "TOO_LARGE", nil, { "detail" => "The body is larger than #{MAX_BODY_BYTES} bytes" }, { "connection" => "close" })
      return
    end
    raw = request.body
    verified = P.verify(raw, request["bun-jobs-signature"], direction: "request", secrets: SECRETS, replay: REPLAY)
    unless verified[:ok]
      extras = { "detail" => verified[:detail] }
      extras["context"] = { "skewMs" => verified[:skewMs] } if verified.key?(:skewMs)
      problem(response, 401, verified[:code], nil, extras)
      return
    end
    signed = echoable(request["bun-jobs-id"])
    begin
      message = P.loads(raw)
    rescue P::NotJson
      problem(response, 400, "VALIDATION", signed, {
        "detail" => "The body is not UTF-8 JSON",
        "issues" => [{ "target" => "body", "path" => "", "message" => "Not valid JSON" }],
      })
      return
    end
    v = message.is_a?(Hash) ? message["v"] : nil
    if v.is_a?(Numeric) && !P::PROTOCOLS.include?(v)
      problem(response, 400, "UNSUPPORTED_PROTOCOL", signed, unsupported)
      return
    end
    unless message.is_a?(Hash)
      problem(response, 400, "VALIDATION", signed, {
        "detail" => "The message is not an object",
        "issues" => [{ "target" => "body", "path" => "", "message" => "Expected an object" }],
      })
      return
    end
    op = message["op"]
    unless P::REQUEST_OPS.include?(op)
      what = op.is_a?(String) ? "\"#{op}\"" : "a message without an op"
      problem(response, 400, "UNSUPPORTED_OP", signed, { "detail" => "This executor does not accept #{what}" })
      return
    end
    issues = P.validate(message)
    unless issues.empty?
      problem(response, 400, "VALIDATION", signed, { "detail" => "The message does not match its op's schema", "issues" => issues })
      return
    end
    reply = echoable(message["id"])
    dispatch(request, response, message, reply.empty? ? signed : reply)
  end

  def dispatch(request, response, message, reply)
    case message["op"]
    when "invoke"
      seen = {}
      issues = []
      message["jobs"].each_with_index do |job, index|
        issues << { "target" => "body", "path" => "jobs.#{index}.id", "message" => "A job id may appear once per invoke" } if seen.key?(job["id"])
        seen[job["id"]] = true
      end
      unless issues.empty?
        problem(response, 400, "VALIDATION", reply, { "issues" => issues })
        return
      end
      format = P.negotiate_stream(request["accept"])
      unless format.nil?
        stream_invoke(response, message, format, reply)
        return
      end
      threads = message["jobs"].each_with_index.map do |job, index|
        Thread.new { index < MAX_BATCH ? run_job(message, job) : rejected(job, "BUSY", 0) }
      end
      send_json(response, 200, { "v" => 1, "op" => "invoke-result", "id" => message["id"], "now" => P.now_ms, "outcomes" => threads.map(&:value), "capacity" => capacity }, reply)
    when "cancel"
      send_json(response, 200, { "v" => 1, "op" => "cancel-result", "id" => message["id"], "jobs" => cancel_jobs(message["jobs"], message["reason"]), "at" => P.now_ms }, reply)
    when "ping"
      send_json(response, 200, { "v" => 1, "op" => "pong", "id" => message["id"], "capacity" => capacity, "at" => P.now_ms }, reply)
    when "health"
      current = capacity
      send_json(response, 200, { "v" => 1, "op" => "health-result", "id" => message["id"], "ok" => current["accepting"], "capacity" => current, "checks" => [], "at" => P.now_ms }, reply)
    else
      send_json(response, 200, { "v" => 1, "op" => "status-result", "id" => message["id"], "jobs" => message["jobs"].map { |ref| status_of(ref) }, "at" => P.now_ms }, reply)
    end
  end

  # ── The self-test and the server ───────────────────────────────────────

  # Answers the conformance kit's signing and frame inputs from standard input.
  def self_test
    input = P.loads($stdin.binmode.read)
    answer = {
      "sign" => input["sign"].map { |v| P.sign(v["body"], direction: v["direction"], secrets: v["secrets"], now: v["t"] * 1000, id: v["id"]) },
      "verify" => input["verify"].map do |v|
        result = P.verify(v["body"], v["header"], direction: v["direction"], secrets: v["secrets"], now: v["nowMs"], id: v["id"])
        result[:ok] ? "OK" : result[:code]
      end,
      "secretHash" => input["secretHash"].map { |secret| P.secret_hash(secret) },
      "frames" => input["frames"].map { |v| P.frame(v["sid"], v["seq"], v["json"], v["secret"], v["dir"], v["ack"]) },
    }
    answer.merge!(Tcp.self_test(input)) if input.key?("binary")
    report(answer)
  end

  def serve
    if SECRETS.empty?
      warn "EXECUTOR_SECRET is required: the secret shared with the workers"
      exit 2
    end
    if SECRETS.any? { |key| key.bytesize < 32 }
      warn "EXECUTOR_SECRET: each key must be at least 32 bytes"
      exit 2
    end
    Tcp.serve if ENV.fetch("EXECUTOR_BINDING", "http") == "tcp"
    done = Queue.new
    _server, port = Http.listen(HOST, PORT, MAX_BODY_BYTES) do |request, response|
      LOCK.synchronize { STATE[:open] += 1 }
      begin
        route(request, response)
      rescue Http::Gone
        raise
      rescue StandardError => e
        warn "request failed: #{e.full_message}"
        problem(response, 500, "INTERNAL", nil, { "detail" => "The executor failed to answer" }) unless response.started?
      ensure
        LOCK.synchronize { STATE[:open] -= 1 }
      end
    end
    host = HOST.include?(":") ? "[#{HOST}]" : HOST
    report({ "listening" => "http://#{host}:#{port}#{MOUNT.empty? ? '/' : MOUNT}", "pid" => Process.pid })

    # SIGTERM: stop taking work, finish what runs (at most the grace), exit 0.
    Signal.trap("TERM") do
      Thread.new do
        LOCK.synchronize { STATE[:draining] = true }
        deadline = P.now_ms + DRAIN_GRACE_MS
        # Every attempt finished and every answer sent, its stream's included.
        Kernel.sleep(0.01) until (STATE[:in_flight].zero? && STATE[:open].zero?) || P.now_ms >= deadline
        LOCK.synchronize { STREAMS.each_value(&:end_stream) }
        done.push(true)
      end
    end
    done.pop
    exit 0
  end
end

$stdout.sync = true
if ARGV.include?("--self-test")
  BunJobs.self_test
else
  BunJobs.serve
end
