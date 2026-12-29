# frozen_string_literal: true

# The pieces of @bunnery/jobs' remote-worker protocol, version 1, that do not
# depend on a transport: the HTTP signature and the replay cache, the stream
# frame and its negotiation, strict JSON, and the messages' validation.
# Standard library only: json, openssl, digest (no base64, which leaves
# the default gems in Ruby 3.4).

require "json"
require "openssl"
require "digest"

module BunJobs
  module Protocol
    # The protocol versions spoken.
    PROTOCOLS = [1].freeze
    # The signature's replay window, either way, in ms.
    WINDOW_MS = 300_000
    # An id an answer may echo, and the shape of a bodyless request's id.
    ID_PATTERN = /\A[A-Za-z0-9_.:~-]{1,200}\z/
    # A fence: a token without whitespace, a colon, and the claim's epoch ms.
    FENCE_PATTERN = /\A\S+:[0-9]{1,16}\z/
    # The longest job id the queue allows.
    MAX_JOB_ID_LENGTH = 191
    # The largest whole number JavaScript holds exactly.
    MAX_SAFE_INTEGER = 9_007_199_254_740_991
    # The request ops a POST may carry.
    REQUEST_OPS = %w[invoke cancel ping health status].freeze

    TITLES = {
      "UNSUPPORTED_OP" => "Unsupported operation",
      "UNSUPPORTED_PROTOCOL" => "Unsupported protocol version",
      "SIGNATURE_MISSING" => "Signature missing or malformed",
      "SIGNATURE_INVALID" => "Signature invalid",
      "SIGNATURE_TIMESTAMP" => "Signature outside the replay window",
      "REPLAYED" => "Request replayed",
      "TOO_LARGE" => "Message too large",
      "VALIDATION" => "Message validation failed",
      "ATTEMPT_UNKNOWN" => "Attempt unknown",
      "INTERNAL" => "Internal executor error",
    }.freeze

    # The body is not JSON.
    class NotJson < StandardError; end

    module_function

    # This machine's clock, in epoch ms.
    def now_ms
      Process.clock_gettime(Process::CLOCK_REALTIME, :millisecond)
    end

    # Rounds as JavaScript's Math.round does: halves up.
    def js_round(value)
      (value + 0.5).floor
    end

    # A string's length as JavaScript counts it, in UTF-16 code units.
    def units(text)
      text.encode("UTF-16LE").bytesize / 2
    end

    # JSON as the protocol sends it: compact, UTF-8.
    def dumps(value)
      JSON.generate(value)
    end

    # Strict JSON from UTF-8 bytes. Ruby's parser takes /* */ and // comments,
    # which JSON has not, so a "/" outside a string refuses the text first.
    def loads(raw)
      text = raw.dup.force_encoding(Encoding::UTF_8)
      raise NotJson, "not UTF-8" unless text.valid_encoding?

      in_string = false
      escaped = false
      text.each_byte do |byte|
        if in_string
          if escaped
            escaped = false
          elsif byte == 0x5C
            escaped = true
          elsif byte == 0x22
            in_string = false
          end
        elsif byte == 0x22
          in_string = true
        elsif byte == 0x2F
          raise NotJson, "a comment"
        end
      end
      JSON.parse(text)
    rescue JSON::ParserError, EncodingError => error
      raise NotJson, error.message
    end

    # A safe whole number (5.0 included, as JSON has one number type), at least minimum.
    def int?(value, minimum = nil)
      value = value.to_i if value.is_a?(Float) && value.finite? && value == value.floor
      value.is_a?(Integer) && value.abs <= MAX_SAFE_INTEGER && (minimum.nil? || value >= minimum)
    end

    # ── The HTTP signature ───────────────────────────────────────────────

    def mac(key, payload)
      OpenSSL::HMAC.digest("SHA256", key.b, payload.b)
    end

    def payload(t, direction, body)
      "#{t}.#{direction == 'request' ? 'q' : 'r'}.".b + body.b
    end

    # Whether a body is nothing but an id token, which a bodyless request could also sign.
    def id_token?(body)
      !body.empty? && body.bytesize <= 200 && body.b.match?(/\A[A-Za-z0-9_.:~-]+\z/n)
    end

    # Signs a body or, with body nil, a bodyless request's id. The first secret signs.
    def sign(body, direction:, secrets:, now: nil, id: nil)
      t = ((now || now_ms) / 1000).floor.to_s
      signed = body.nil? ? id.to_s : body
      "t=#{t},v1=#{mac(secrets[0], payload(t, direction, signed)).unpack1('H*')}"
    end

    # [t, macs], or nil when the header does not parse.
    def parse_signature(header)
      return nil if !header.is_a?(String) || header.length > 1024

      t = nil
      macs = []
      header.split(",", -1).each do |element|
        name, equals, value = element.partition("=")
        return nil if equals.empty?

        name = name.strip
        value = value.strip
        if name == "t"
          return nil if !t.nil? || !value.match?(/\A[0-9]{1,12}\z/)

          t = value
        elsif name == "v1"
          return nil if !value.match?(/\A[0-9a-fA-F]{64}\z/) || macs.length == 8

          macs << [value].pack("H*")
        elsif !name.match?(/\A[a-z][a-z0-9]*\z/)
          return nil
        end
        # Another scheme's element (v2=) is skipped.
      end
      t.nil? || macs.empty? ? nil : [t, macs]
    end

    # Each accepted signature's MAC, held until its t leaves the window.
    class ReplayCache
      def initialize
        @seen = {}
        @lock = Mutex.new
      end

      # Records nonce; false when it was already there.
      def remember(nonce, until_ms, now)
        @lock.synchronize do
          @seen.delete_if { |_, expiry| expiry <= now }
          return false if @seen.key?(nonce)

          @seen[nonce] = until_ms
          true
        end
      end
    end

    # { ok: true }, or { ok: false, code:, detail: (, skewMs:) }, checked in the protocol's order.
    def verify(body, header, direction:, secrets:, now: nil, id: nil, replay: nil)
      clock = now || now_ms
      parsed = parse_signature(header)
      if parsed.nil?
        return { ok: false, code: "SIGNATURE_MISSING", detail: "No bun-jobs-signature header, or one that does not parse" }
      end

      t, macs = parsed
      if body.nil?
        if !id.is_a?(String) || !id.match?(ID_PATTERN)
          return { ok: false, code: "SIGNATURE_MISSING", detail: "A bodyless request is signed over its bun-jobs-id, and it has none" }
        end

        signed = id
      else
        signed = body
        return { ok: false, code: "SIGNATURE_INVALID", detail: "A body that is a bare id token is refused" } if id_token?(signed)
      end
      bytes = payload(t, direction, signed)
      matched = false
      nonce = ""
      secrets.each_with_index do |key, index|
        expected = mac(key, bytes)
        nonce = expected.unpack1("H*") if index.zero?
        if macs.any? { |sent| OpenSSL.fixed_length_secure_compare(expected, sent) }
          matched = true
          break
        end
      end
      return { ok: false, code: "SIGNATURE_INVALID", detail: "The signature matches no configured key" } unless matched

      skew = clock - (t.to_i * 1000)
      if skew.abs > WINDOW_MS
        return { ok: false, code: "SIGNATURE_TIMESTAMP", detail: "The signature is #{js_round(skew / 1000.0)} s from this clock", skewMs: skew }
      end
      if replay && !replay.remember(nonce, (t.to_i * 1000) + WINDOW_MS + 1, clock)
        return { ok: false, code: "REPLAYED", detail: "This signature was already used" }
      end

      { ok: true }
    end

    # The handshake's secretHash: hex SHA-256 of the first secret.
    def secret_hash(secret)
      Digest::SHA256.hexdigest(secret)
    end

    # ── The stream frame ─────────────────────────────────────────────────

    # One frame line, "BJ1 seq ack mac json", MAC'd under the stream's id and the sender's role.
    def frame(sid, seq, json_text, secret, direction = "e", ack = 0)
      tag = mac(secret, "BJ1\n#{sid}\n#{direction}\n#{seq}\n#{ack}\n#{json_text}")
      "BJ1 #{seq} #{ack} #{[tag].pack('m0').tr('+/', '-_').delete('=')} #{json_text}"
    end

    # A frame as its format writes it.
    def stream_chunk(format, seq, op, line)
      format == "sse" ? "id: #{seq}\nevent: #{op}\ndata: #{line}\n\n" : "#{line}\n"
    end

    # Reads a number as JavaScript's Number() does for a q value: "" is 0, junk nil.
    def js_number(text)
      return 0.0 if text.empty?

      Float(text)
    rescue ArgumentError
      nil
    end

    # The stream an accept header asks for: "sse", "ndjson", or nil for a plain answer.
    def negotiate_stream(accept)
      return nil if accept.nil? || accept.empty?

      weights = { "text/event-stream" => 0.0, "application/x-ndjson" => 0.0, "application/json" => 0.0 }
      accept.split(",").each do |item|
        media, *params = item.split(";").map(&:strip)
        q = 1.0
        params.each do |param|
          name, _, value = param.partition("=")
          next unless name.strip.downcase == "q"

          q = js_number(value.strip)
          q = 0.0 if q.nil? || q.nan? || q.negative? || q > 1
        end
        key = media.to_s.downcase
        weights[key] = [weights[key], q].max if weights.key?(key)
      end
      sse, ndjson, plain = weights.values
      return "sse" if sse.positive? && sse >= ndjson && sse > plain

      ndjson.positive? && ndjson > plain ? "ndjson" : nil
    end

    # ── The messages' schemas ────────────────────────────────────────────

    # The issues with a request message, empty when it fits its op's schema.
    def validate(message)
      issues = []
      fail_at = ->(path, text) { issues << { "target" => "body", "path" => path, "message" => text } }
      ident = lambda do |value, path, maximum = nil|
        if !value.is_a?(String) || value.empty? || (maximum && units(value) > maximum)
          fail_at.call(path, "Expected a non-empty string")
        end
      end
      number = ->(value, path, minimum) { fail_at.call(path, "Expected a whole number of at least #{minimum}") unless int?(value, minimum) }
      refs = lambda do |value, path|
        if !value.is_a?(Array) || value.empty?
          fail_at.call(path, "Expected a non-empty array")
          next
        end
        value.each_with_index do |ref, index|
          at = "#{path}.#{index}"
          if !ref.is_a?(Hash) || !ref["queue"].is_a?(Hash)
            fail_at.call(at, "Expected { queue: { ns, queue }, job, attempt }")
            next
          end
          ident.call(ref["queue"]["ns"], "#{at}.queue.ns")
          ident.call(ref["queue"]["queue"], "#{at}.queue.queue")
          ident.call(ref["job"], "#{at}.job", MAX_JOB_ID_LENGTH)
          number.call(ref["attempt"], "#{at}.attempt", 1)
        end
      end

      fail_at.call("v", "Expected 1") unless int?(message["v"]) && message["v"] == 1
      ident.call(message["id"], "id")
      number.call(message["at"], "at", 0) if message.key?("at")
      case message["op"]
      when "invoke"
        number.call(message["now"], "now", 0)
        number.call(message["deadlineAt"], "deadlineAt", 0)
        ident.call(message["namespace"], "namespace")
        ident.call(message["queue"], "queue")
        worker = message["worker"]
        if worker.is_a?(Hash)
          ident.call(worker["id"], "worker.id")
          ident.call(worker["key"], "worker.key")
        else
          fail_at.call("worker", "Expected { id, key }")
        end
        fail_at.call("kind", 'Expected "job" or "run"') if message.key?("kind") && !%w[job run].include?(message["kind"])
        jobs = message["jobs"]
        if !jobs.is_a?(Array) || jobs.empty?
          fail_at.call("jobs", "Expected a non-empty array")
          return issues
        end
        jobs.each_with_index do |job, index|
          at = "jobs.#{index}"
          unless job.is_a?(Hash)
            fail_at.call(at, "Expected an object")
            next
          end
          ident.call(job["id"], "#{at}.id", MAX_JOB_ID_LENGTH)
          ident.call(job["name"], "#{at}.name")
          number.call(job["attempt"], "#{at}.attempt", 1)
          number.call(job["delivery"], "#{at}.delivery", 1)
          ident.call(job["idempotencyKey"], "#{at}.idempotencyKey")
          fence = job["fence"]
          if !fence.is_a?(String) || units(fence) > 256 || !fence.match?(FENCE_PATTERN)
            fail_at.call("#{at}.fence", "Expected <token>:<claimedAt>")
          end
          [["maxAttempts", 1], ["createdAt", 0], ["timeoutMs", 0]].each do |key, minimum|
            number.call(job[key], "#{at}.#{key}", minimum) if job.key?(key)
          end
          fail_at.call("#{at}.priority", "Expected a whole number") if job.key?("priority") && !int?(job["priority"])
          if job.key?("repeatKey") && !job["repeatKey"].nil? && !job["repeatKey"].is_a?(String)
            fail_at.call("#{at}.repeatKey", "Expected a string or null")
          end
          parent = job["parent"]
          if job.key?("parent") && !parent.nil? && !(parent.is_a?(Hash) && parent["queue"].is_a?(String) && parent["id"].is_a?(String))
            fail_at.call("#{at}.parent", "Expected { queue, id } or null")
          end
        end
      when "cancel"
        refs.call(message["jobs"], "jobs")
        if message.key?("reason") && !%w[timeout lock-lost closing cancelled].include?(message["reason"])
          fail_at.call("reason", "Expected timeout, lock-lost, closing or cancelled")
        end
      when "status"
        refs.call(message["jobs"], "jobs")
      end
      issues
    end

    # An RFC 9457 problem document for a protocol code.
    def problem_body(status, code, extras = {})
      { "type" => "urn:bun-jobs:error:#{code}", "title" => TITLES.fetch(code, code), "status" => status, "code" => code }.merge(extras)
    end
  end
end
