# frozen_string_literal: true

# The tcp binding: one session per connection, in binary frames, over TLS
# (EXECUTOR_TLS_CERT and EXECUTOR_TLS_KEY), a Unix socket (EXECUTOR_UNIX) or
# plain TCP. A plain session from another host is sealed with AES-256-GCM; a
# loopback one only when the hello asks. A dropped session is not resumed:
# the worker asks `status` on its next. Standard library only: socket,
# openssl, io/wait, monitor.

require "io/wait"
require "monitor"
require "socket"
require "openssl"

module BunJobs
  module Tcp
    # What each side sends first on a connection.
    PREFACE = "BJRP/1\r\n".b.freeze
    # The protocol a TLS connection agrees on.
    ALPN = "bun-jobs/1"
    HEADER_BYTES = 48
    MAC_BYTES = 32
    AEAD_TAG_BYTES = 16
    FLAG_SEQUENCED = 0x01
    FLAG_SEALED = 0x02
    FLAG_HANDSHAKE = 0x04
    FLAG_RESET = 0x08
    KNOWN_FLAGS = 0x0f
    # A header, a byte of payload and the shorter tag.
    MIN_FRAME_BYTES = HEADER_BYTES + 1 + AEAD_TAG_BYTES
    # The smallest length a connection may announce.
    MIN_LENGTH = 64
    ACK_DELAY_MS = 50
    MAX_ACK_DELAY_MS = 1_000
    MAX_COUNTER = 9_007_199_254_740_991
    # A frame nonce: 16 random bytes, base64url without padding.
    NONCE = /\A[A-Za-z0-9_-]{22}\z/

    # A frame refused, with its reason: too-large, malformed, mac or context.
    class Refused < StandardError
      attr_reader :reason

      def initialize(reason, detail)
        super(detail)
        @reason = reason
      end
    end

    # The session ends, with the code its close carries (nil: none).
    class Closed < StandardError
      attr_reader :code

      def initialize(code)
        super(code || "closed")
        @code = code
      end
    end

    # A frame that passed every check.
    Opened = Struct.new(:pn, :seq, :ack, :message, :json, :key)

    module_function

    def max_frame_bytes
      MAX_BODY_BYTES + HEADER_BYTES + MAC_BYTES
    end

    def unsequenced?(op)
      %w[hello welcome ack].include?(op)
    end

    def prefix(sid, dir)
      "BJ1b\n#{sid}\n#{dir}\n".b
    end

    # A hello is MAC'd with "-", a welcome with a nonce, nothing else with "-".
    def sid_fits?(op, sid)
      case op
      when "hello" then sid == "-"
      when "welcome" then NONCE.match?(sid)
      else sid != "-"
      end
    end

    # A refusal: a close at seq 0, sent in the welcome's place for a hello
    # that verified, MAC'd with its nonce.
    def refusal?(op, seq)
      op == "close" && seq.zero?
    end

    # seq is 0 exactly for hello, welcome, ack and a refusal.
    def seq_fits?(op, seq)
      seq.zero? == (unsequenced?(op) || refusal?(op, seq))
    end

    # HANDSHAKE is set on hello, welcome and a refusal.
    def handshake?(op, seq)
      %w[hello welcome].include?(op) || refusal?(op, seq)
    end

    # sid_fits?, and a refusal is MAC'd with a nonce alone.
    def frame_fits?(op, seq, sid)
      refusal?(op, seq) ? NONCE.match?(sid) : sid_fits?(op, sid)
    end

    # The AES-GCM nonce: the sender's direction constant, then its pn.
    def aead_nonce(dir, pn)
      [dir == "g" ? 0x67 : 0x65, pn].pack("NQ>")
    end

    def hmac(key, *parts)
      OpenSSL::HMAC.digest("SHA256", key, parts.join.b)
    end

    def base64url(bytes)
      [bytes].pack("m0").tr("+/", "-_").delete("=")
    end

    def from_base64url(text)
      "#{text.tr('-_', '+/')}#{'=' * ((4 - (text.length % 4)) % 4)}".unpack1("m0")
    end

    # A sealed session's two direction keys, over its two nonces: [g, e].
    def session_keys(key, sid)
      parts = sid.split(".", -1)
      unless parts.length == 2 && parts.all? { |part| NONCE.match?(part) }
        raise ArgumentError, "A sealed session's sid is its two 22-character nonces, joined by a dot"
      end

      salt = from_base64url(parts[0]) + from_base64url(parts[1])
      %w[g e].map { |dir| OpenSSL::KDF.hkdf(key.b, salt: salt, info: "bun-jobs/1 aead #{dir}", length: 32, hash: "SHA256") }
    end

    def gcm(mode, key, dir, pn)
      cipher = OpenSSL::Cipher.new("aes-256-gcm")
      mode == :encrypt ? cipher.encrypt : cipher.decrypt
      cipher.key = key
      cipher.iv = aead_nonce(dir, pn)
      cipher
    end

    def op_of(json)
      message = P.loads(json)
      return message["op"] if message.is_a?(Hash) && message["op"].is_a?(String)

      raise ArgumentError, "A frame carries a JSON object with a string op"
    rescue P::NotJson
      raise ArgumentError, "A frame carries a JSON object with a string op"
    end

    # One binary frame around a message's JSON: the flags follow its op and
    # seq; MAC'd with key, or sealed with seal_key (the sender's direction key).
    def encode(json, sid, dir, pn, seq, ack, key, seal_key)
      op = op_of(json)
      raise ArgumentError, "\"#{op}\" cannot be sent with seq #{seq} under sid #{sid}" unless seq_fits?(op, seq) && frame_fits?(op, seq, sid)

      flags = (seq.positive? ? FLAG_SEQUENCED : 0) | (handshake?(op, seq) ? FLAG_HANDSHAKE : 0) | (seal_key ? FLAG_SEALED : 0)
      head = ["BJ", 1, flags, "\0" * 8, pn, seq, ack, "\0" * 10, 1].pack("a2CCa8Q>Q>Q>a10n")
      payload = json.b
      pre = prefix(sid, dir)
      if seal_key
        cipher = gcm(:encrypt, seal_key, dir, pn)
        cipher.auth_data = pre + head
        sealed = payload.empty? ? cipher.final : cipher.update(payload) + cipher.final
        return head + sealed + cipher.auth_tag(AEAD_TAG_BYTES)
      end
      head + payload + hmac(key, pre, head, payload)
    end

    def counter(bytes, offset)
      value = bytes.byteslice(offset, 8).unpack1("Q>")
      value > MAX_COUNTER ? -1 : value
    end

    # Checks a frame in the protocol's order (its size, its shape, its tag,
    # then its message). open_key is the sender's direction key on a sealed
    # session, which then refuses a frame that is not sealed.
    def open(bytes, sid, dir, keys, open_key, max_bytes)
      bytes = bytes.b
      raise Refused.new("too-large", "The frame is over #{max_bytes} bytes") if max_bytes.positive? && bytes.bytesize > max_bytes
      raise Refused.new("malformed", "The frame is shorter than a header and a tag") if bytes.bytesize < MIN_FRAME_BYTES

      flags = bytes.getbyte(3)
      pn = counter(bytes, 12)
      seq = counter(bytes, 20)
      ack = counter(bytes, 28)
      frag_index, frag_count = bytes.byteslice(44, 4).unpack("nn")
      raise Refused.new("malformed", "A binary frame starts \"BJ\"") unless bytes.byteslice(0, 2) == "BJ"
      raise Refused.new("malformed", "A binary frame of version #{bytes.getbyte(2)}, and this side reads version 1") unless bytes.getbyte(2) == 1
      raise Refused.new("malformed", "The frame sets a flag version 1 does not define") unless (flags & ~KNOWN_FLAGS).zero?
      raise Refused.new("malformed", "pn, seq and ack are at most 2^53 - 1") if pn.negative? || seq.negative? || ack.negative?
      raise Refused.new("malformed", "SEQUENCED is set exactly when seq is above 0") if seq.positive? != (flags & FLAG_SEQUENCED).positive?
      raise Refused.new("malformed", "fragIndex is below fragCount, at least 1") if frag_count < 1 || frag_index >= frag_count

      sealed = (flags & FLAG_SEALED).positive?
      tag_bytes = sealed ? AEAD_TAG_BYTES : MAC_BYTES
      raise Refused.new("malformed", "The frame has no payload") if bytes.bytesize < HEADER_BYTES + tag_bytes + 1
      if sealed != !open_key.nil?
        raise Refused.new("context", sealed ? "A sealed frame on a session that is not sealed" : "A frame that is not sealed on a sealed session")
      end

      head = bytes.byteslice(0, HEADER_BYTES)
      pre = prefix(sid, dir)
      body = bytes.byteslice(HEADER_BYTES, bytes.bytesize - HEADER_BYTES - tag_bytes)
      tag = bytes.byteslice(bytes.bytesize - tag_bytes, tag_bytes)
      key_index = nil
      if open_key
        begin
          cipher = gcm(:decrypt, open_key, dir, pn)
          cipher.auth_tag = tag
          cipher.auth_data = pre + head
          payload = cipher.update(body) + cipher.final
        rescue OpenSSL::Cipher::CipherError
          raise Refused.new("mac", "The frame does not open under this session's key for this sender")
        end
      else
        payload = body
        keys.each_with_index do |candidate, index|
          key_index = index if key_index.nil? && OpenSSL.fixed_length_secure_compare(hmac(candidate, pre, head, payload), tag)
        end
        raise Refused.new("mac", "The frame's MAC matches no key for this session and sender") if key_index.nil?
      end
      raise Refused.new("context", "A fragment, where whole frames are carried") unless frag_count == 1
      raise Refused.new("context", "A reset frame, where none is carried") if (flags & FLAG_RESET).positive?

      json = payload.dup.force_encoding(Encoding::UTF_8)
      raise Refused.new("malformed", "The frame's payload is not UTF-8") unless json.valid_encoding?

      begin
        message = P.loads(payload)
      rescue P::NotJson
        raise Refused.new("malformed", "The frame's message is not JSON")
      end
      raise Refused.new("malformed", "The frame's message is not an object with a string op") unless message.is_a?(Hash) && message["op"].is_a?(String)

      op = message["op"]
      raise Refused.new("context", "seq #{seq} cannot carry \"#{op}\": 0 is for hello, welcome, ack and a refusal's close") unless seq_fits?(op, seq)
      raise Refused.new("context", "HANDSHAKE is set exactly on hello, welcome and a refusal's close") if handshake?(op, seq) != (flags & FLAG_HANDSHAKE).positive?
      raise Refused.new("context", "\"#{op}\" cannot be MAC'd with this sid") unless frame_fits?(op, seq, sid)

      Opened.new(pn, seq, ack, message, json, key_index || 0)
    end

    # A value as a safe whole number, or nil.
    def whole(value)
      return nil unless P.int?(value)

      value.to_i
    end

    # The hello nonces seen, each until its t leaves the window.
    HELLO_NONCES = {}
    HELLO_LOCK = Mutex.new

    # False when nonce was seen within the window.
    def remember_nonce(nonce, until_ms, at)
      HELLO_LOCK.synchronize do
        HELLO_NONCES.delete_if { |_, expires| expires <= at }
        return false if HELLO_NONCES.key?(nonce)

        HELLO_NONCES[nonce] = until_ms
        true
      end
    end

    # The sessions open, told when the executor drains.
    SESSIONS = {}
    SESSIONS_LOCK = Mutex.new

    # One connection: the preface and the handshake, then messages both ways.
    class Session
      def initialize(socket, io, confidential)
        @socket = socket
        @io = io
        @confidential = confidential
        @lock = Monitor.new
        @key = SECRETS[0]
        @sid = ""
        @seal_key = nil
        @open_key = nil
        @pn = 0
        @sent = 0
        @received = 0
        @acked = 0
        @peer_pn = -1
        @ended = false
        @draining = false
        @worker = nil
        @running = {}
        @heartbeat_ms = HEARTBEAT_MS
        @ack_delay_ms = ACK_DELAY_MS
        @ack_pending = false
        @beat = nil
      end

      # Sends one message: numbered when sequenced, carrying what was received, behind its length.
      def send_message(message, to = nil)
        @lock.synchronize do
          return if @ended

          op = message["op"]
          seq = Tcp.unsequenced?(op) ? 0 : (@sent += 1)
          frame = Tcp.encode(P.dumps(message), to || @sid, "e", @pn, seq, @received, @key, op == "welcome" ? nil : @seal_key)
          @pn += 1
          @acked = @received
          begin
            @io.write([frame.bytesize].pack("N") + frame)
            @io.flush
          rescue IOError, SystemCallError, OpenSSL::SSL::SSLError
            @ended = true
          end
        end
      end

      # Refuses a hello whose MAC verified: a close naming code in the
      # welcome's place, at seq 0 with HANDSHAKE, MAC'd with the hello's nonce
      # under the key that verified it, since TCP carries no close reason. A
      # hello with no usable nonce gets none. Returns what to raise.
      def refuse(code, nonce, extra = {})
        if nonce.is_a?(String) && NONCE.match?(nonce)
          close = { "op" => "close", "code" => code, **extra, "at" => P.now_ms }
          @lock.synchronize do
            frame = Tcp.encode(P.dumps(close), nonce, "e", @pn, 0, 0, @key, nil)
            @pn += 1
            begin
              @io.write([frame.bytesize].pack("N") + frame)
              @io.flush
            rescue IOError, SystemCallError, OpenSSL::SSL::SSLError
              @ended = true
            end
          end
        end
        Closed.new(nil)
      end

      def read_exactly(count)
        data = @io.read(count)
        data && data.bytesize == count ? data : nil
      end

      # Reads the connection's frames in turn until it ends.
      def serve
        @lock.synchronize do
          @io.write(PREFACE)
          @io.flush
        end
        raise Closed.new(nil) unless read_exactly(PREFACE.bytesize) == PREFACE

        loop do
          length = read_exactly(4)
          break if length.nil?

          size = length.unpack1("N")
          # The protocol closes the connection: no frame can say why.
          raise Closed.new(nil) if size < MIN_LENGTH || size > Tcp.max_frame_bytes

          bytes = read_exactly(size)
          break if bytes.nil?

          @sid.empty? ? handshake(bytes) : frame(bytes)
        end
        finish
        close
      rescue Closed => e
        finish_with(e.code)
      rescue IOError, SystemCallError, OpenSSL::SSL::SSLError
        finish
        close
      rescue StandardError => e
        warn "session failed: #{e.full_message}"
        finish_with("INTERNAL")
      end

      # Answers a valid hello with welcome; one that does not verify gets no
      # answer: nothing is signed for a stranger.
      def handshake(bytes)
        begin
          opened = Tcp.open(bytes, "-", "g", SECRETS, nil, Tcp.max_frame_bytes)
        rescue Refused
          raise Closed.new(nil) # SIGNATURE_INVALID, or not a frame at all.
        end
        # It verified: from here on, a refusal is signed with the key that did.
        @key = SECRETS[opened.key]
        hello = opened.message
        at = P.now_ms
        nonce = hello["nonce"]
        raise refuse("VALIDATION", nonce) unless hello["role"] == "gateway" && nonce.is_a?(String) && NONCE.match?(nonce) && hello["op"] == "hello"

        t = Tcp.whole(hello["t"])
        raise refuse("SIGNATURE_TIMESTAMP", nonce) if t.nil? || t.negative? || (at - (t * 1000)).abs > P::WINDOW_MS
        raise refuse("REPLAYED", nonce) unless Tcp.remember_nonce(nonce, (t * 1000) + P::WINDOW_MS + 1, at)

        speaks = hello["protocols"].is_a?(Array) && hello["protocols"].any? { |entry| Tcp.whole(entry) == 1 }
        raise refuse("UNSUPPORTED_PROTOCOL", nonce, { "supported" => [1] }) unless speaks

        @peer_pn = opened.pn
        @worker = hello["worker"] if hello["worker"].is_a?(Hash)
        want = hello["want"].is_a?(Hash) ? hello["want"] : {}
        asked = Tcp.whole(want["heartbeatMs"]) || Tcp.whole(want["keepaliveMs"])
        @heartbeat_ms = [@heartbeat_ms, asked].max if asked && asked >= 1
        delay = Tcp.whole(want["ackDelayMs"])
        @ack_delay_ms = [delay, MAX_ACK_DELAY_MS].min if delay && delay >= 0
        own = Tcp.base64url(OpenSSL::Random.random_bytes(16))
        # Sealed when the gateway asks, or when nothing else hides the frames.
        seal = hello["seal"] == true || !@confidential
        features = %w[cancel health canary replay-protection idempotency fencing attempt-status session].to_h { |feature| [feature, "v1"] }
        timing = {}
        keepalive = Tcp.whole(want["keepaliveMs"])
        timing["keepaliveMs"] = keepalive if keepalive && keepalive >= 1
        timing["heartbeatMs"] = @heartbeat_ms
        stamp = P.now_ms
        welcome = {
          "op" => "welcome", "v" => 1, "protocol" => 1, "role" => "executor", "nonce" => own, "name" => NAME,
          "runtime" => "ruby/#{RUBY_VERSION}", "sdk" => SDK, "names" => HANDLERS.keys, "maxBatch" => MAX_BATCH,
          "maxDurationMs" => MAX_DURATION_MS, "maxMessageBytes" => MAX_BODY_BYTES, "features" => features,
          "timing" => timing, "capacity" => BunJobs.capacity, "resumed" => nil
        }
        welcome["seal"] = true if seal
        welcome["now"] = stamp
        welcome["at"] = stamp
        send_message(welcome, nonce)
        opening = "#{nonce}.#{own}"
        @lock.synchronize do
          @open_key, @seal_key = Tcp.session_keys(@key, opening) if seal
          @sid = opening
        end
        SESSIONS_LOCK.synchronize { SESSIONS[self] = true }
        @beat = Thread.new do
          loop do
            Kernel.sleep(@heartbeat_ms / 1000.0)
            send_message({ "op" => "heartbeat", "running" => @running.values, "capacity" => BunJobs.capacity, "at" => P.now_ms })
          end
        end
        drain if STATE[:draining]
      end

      # One frame of the session, after the handshake.
      def frame(bytes)
        begin
          opened = Tcp.open(bytes, @sid, "g", [@key], @open_key, Tcp.max_frame_bytes)
        rescue Refused => e
          raise Closed.new(e.reason == "mac" ? "SIGNATURE_INVALID" : "VALIDATION")
        end
        # Sent again by someone else: a stream never reorders.
        raise Closed.new("VALIDATION") if opened.pn <= @peer_pn

        @peer_pn = opened.pn
        @lock.synchronize do
          # An acknowledgement of a frame never sent.
          raise Closed.new("VALIDATION") if opened.ack > @sent

          unless opened.seq.zero?
            return if opened.seq <= @received # A duplicate.
            raise Closed.new("SEQUENCE_GAP") if opened.seq != @received + 1

            @received = opened.seq
            schedule_ack
          end
        end
        dispatch(opened.message)
      end

      # What was received is acknowledged by the next frame sent, or by a bare ack after the delay.
      def schedule_ack
        return if @ack_pending

        @ack_pending = true
        Thread.new do
          Kernel.sleep(@ack_delay_ms / 1000.0)
          behind = @lock.synchronize do
            @ack_pending = false
            @acked < @received
          end
          send_message({ "op" => "ack" }) if behind
        end
      end

      # Tells the worker to send this session's next attempts elsewhere; what runs is still answered.
      def drain
        @lock.synchronize do
          return if @draining

          @draining = true
        end
        send_message({ "op" => "close", "code" => "DRAINING", "drain" => true, "at" => P.now_ms })
      end

      def problem(code, detail)
        send_message({ "op" => "problem", "problem" => P.problem_body(400, code, { "detail" => detail }), "fatal" => false, "at" => P.now_ms })
      end

      def dispatch(received)
        op = received["op"]
        message = received
        if %w[invoke cancel status].include?(op)
          # A session's messages carry no envelope version, and an invoke may leave its worker to the hello.
          message = received.merge("v" => 1)
          message["id"] = "session" unless message.key?("id")
          message["worker"] = @worker if op == "invoke" && !message.key?("worker") && @worker
          unless P.validate(message).empty?
            problem("VALIDATION", "The message does not match its op's schema")
            return
          end
        end
        case op
        when "invoke" then invoke(message)
        when "cancel" then BunJobs.cancel_jobs(message["jobs"], message["reason"])
        when "status"
          send_message({ "op" => "status-result", "jobs" => message["jobs"].map { |ref| BunJobs.status_of(ref) }, "at" => P.now_ms })
        when "ping"
          send_message({ "op" => "pong", "id" => message["id"], "capacity" => BunJobs.capacity, "at" => P.now_ms })
        when "health"
          current = BunJobs.capacity
          send_message({
            "op" => "health-result", "id" => message["id"], "ok" => current["accepting"] && !@draining,
            "capacity" => current, "checks" => [], "at" => P.now_ms
          })
        when "close" then raise Closed.new(nil)
        when "ack", "problem" then nil
        else problem("UNSUPPORTED_OP", "An executor does not take \"#{op}\"")
        end
      end

      def invoke(envelope)
        seen = {}
        envelope["jobs"].each_with_index do |job, index|
          next if seen.key?(job["id"])

          seen[job["id"]] = true
          refusing = @draining || STATE[:draining]
          if refusing || index >= MAX_BATCH
            send_message(BunJobs.rejected(job, refusing ? "DRAINING" : "BUSY", 0).merge("at" => P.now_ms))
            next
          end
          Thread.new { one(envelope, job) }
        end
      end

      def one(envelope, job)
        slot = "#{job['id']}##{job['attempt']}"
        pseq = 0
        streamed = false
        watch = Watch.new(
          lambda do |duplicate|
            streamed = true
            @running[slot] = { "job" => job["id"], "attempt" => job["attempt"], "since" => P.now_ms }
            message = { "op" => "accepted", "job" => job["id"], "attempt" => job["attempt"], "fence" => job["fence"] }
            message["duplicate"] = true if duplicate
            send_message(message.merge("at" => P.now_ms))
          end,
          lambda do |value|
            pseq += 1
            send_message({ "op" => "progress", "job" => job["id"], "attempt" => job["attempt"], "pseq" => pseq, "progress" => value, "at" => P.now_ms })
          end,
          lambda do |entry|
            send_message({ "op" => "log", "job" => job["id"], "attempt" => job["attempt"], "level" => "info", "message" => entry["line"], "at" => entry["at"] })
          end,
        )
        begin
          outcome = BunJobs.run_job(envelope, job, watch)
        ensure
          @running.delete(slot)
        end
        # Lines already sent as frames are not sent twice.
        outcome = outcome.except("logs") if streamed
        send_message(outcome.merge("at" => P.now_ms))
      rescue StandardError => e
        warn "attempt failed: #{e.full_message}"
      end

      # Sends close when there is a session to send it on, then half-closes: what was sent still arrives.
      def finish_with(code)
        send_message({ "op" => "close", "code" => code, "at" => P.now_ms }) if code && !@sid.empty?
        finish
        if @io.is_a?(OpenSSL::SSL::SSLSocket)
          # TLS closes with close_notify.
        else
          begin
            @socket.close_write
            # Read what is left, so closing sends no reset over the frames still on their way.
            deadline = P.now_ms + 1_000
            while P.now_ms < deadline && @socket.wait_readable(0.1)
              break if @socket.read_nonblock(4096, exception: false).nil?
            end
          rescue IOError, SystemCallError
            # Closed below.
          end
        end
        close
      end

      # Stops the session's timers; nothing more is sent.
      def finish
        @lock.synchronize { @ended = true }
        @beat&.kill
        SESSIONS_LOCK.synchronize { SESSIONS.delete(self) }
      end

      def close
        @io.close unless @io.closed?
        @socket.close unless @socket.closed?
      rescue IOError, SystemCallError, OpenSSL::SSL::SSLError
        nil
      end
    end

    # A TLS context from a PEM certificate chain and a PEM key, agreeing on ALPN bun-jobs/1.
    def tls_context(cert_file, key_file)
      pem = File.read(cert_file)
      chain = pem.scan(/-----BEGIN CERTIFICATE-----.+?-----END CERTIFICATE-----/m).map { |block| OpenSSL::X509::Certificate.new(block) }
      raise ArgumentError, "EXECUTOR_TLS_CERT holds a PEM certificate" if chain.empty?

      context = OpenSSL::SSL::SSLContext.new
      context.cert = chain.first
      context.extra_chain_cert = chain.drop(1) unless chain.length == 1
      context.key = OpenSSL::PKey.read(File.read(key_file))
      context.alpn_select_cb = ->(protocols) { protocols.include?(ALPN) ? ALPN : nil }
      context
    end

    def loopback?(socket)
      address = socket.remote_address
      address = address.ipv6_to_ipv4 if address.ipv6? && address.ipv6_v4mapped?
      address.ipv4_loopback? || address.ipv6_loopback?
    rescue SystemCallError
      false
    end

    # Serves the tcp binding until SIGTERM, then drains and exits 0.
    def serve
      unix = ENV.fetch("EXECUTOR_UNIX", "")
      cert_file = ENV.fetch("EXECUTOR_TLS_CERT", "")
      key_file = ENV.fetch("EXECUTOR_TLS_KEY", "")
      if cert_file.empty? != key_file.empty?
        warn "EXECUTOR_TLS_CERT and EXECUTOR_TLS_KEY are set together"
        exit 2
      end
      tls = cert_file.empty? ? nil : tls_context(cert_file, key_file)
      if unix.empty?
        listener = TCPServer.new(HOST, PORT)
        host = HOST.include?(":") ? "[#{HOST}]" : HOST
        url = "#{tls ? 'tcp+tls' : 'tcp'}://#{host}:#{listener.addr[1]}"
      else
        listener = UNIXServer.new(unix)
        url = "unix://#{unix}"
      end
      Thread.new do
        loop do
          socket = listener.accept
          Thread.new(socket) { |client| connect(client, unix.empty?, tls) }
        rescue IOError, SystemCallError
          break if listener.closed?
        end
      end
      BunJobs.report({ "listening" => url, "pid" => Process.pid })

      done = Queue.new
      # SIGTERM: tell every session to drain, finish what runs (at most the grace), end the sessions, exit 0.
      Signal.trap("TERM") do
        Thread.new do
          next if STATE[:draining]

          LOCK.synchronize { STATE[:draining] = true }
          SESSIONS_LOCK.synchronize { SESSIONS.keys }.each(&:drain)
          deadline = P.now_ms + DRAIN_GRACE_MS
          Kernel.sleep(0.01) until STATE[:in_flight].zero? || P.now_ms >= deadline
          # The outcomes are sent from their attempts' threads: a moment to write them.
          Kernel.sleep(0.1)
          done.push(true)
        end
      end
      done.pop
      listener.close
      File.delete(unix) if !unix.empty? && File.exist?(unix)
      ending = SESSIONS_LOCK.synchronize { SESSIONS.keys }.map { |session| Thread.new { session.finish_with("DRAINING") } }
      ending.each { |thread| thread.join(2) }
      exit 0
    end

    def connect(socket, tcp, tls)
      confidential = !tcp || !tls.nil? || loopback?(socket)
      if tcp
        # Small frames go out at once, and a dead peer is noticed even on a quiet session.
        socket.setsockopt(Socket::IPPROTO_TCP, Socket::TCP_NODELAY, true)
        socket.setsockopt(Socket::SOL_SOCKET, Socket::SO_KEEPALIVE, true)
      end
      io = socket
      if tls
        io = OpenSSL::SSL::SSLSocket.new(socket, tls)
        io.sync_close = false
        io.sync = true
        io.accept
      end
      Session.new(socket, io, confidential).serve
    rescue IOError, SystemCallError, OpenSSL::SSL::SSLError
      socket.close unless socket.closed?
    end

    # What the self-test's binary inputs give: frames built, frames opened, sealed keys.
    def self_test(input)
      direction_key = lambda do |v|
        g, e = session_keys(v["secret"], v["sid"])
        v["dir"] == "g" ? g : e
      end
      built = input["binary"].map do |v|
        seal_key = v["seal"] == true ? direction_key.call(v) : nil
        encode(v["json"], v["sid"], v["dir"], whole(v["pn"]) || 0, whole(v["seq"]) || 0, whole(v["ack"]) || 0, v["secret"], seal_key).unpack1("H*")
      end
      opened = input["binaryOpen"].map do |v|
        open_key = v["sealed"] == true ? direction_key.call(v) : nil
        "OK #{open([v['frameHex']].pack('H*'), v['sid'], v['dir'], [v['secret']], open_key, 0).json}"
      rescue Refused => e
        e.reason
      end
      seal_keys = input["sealKeys"].map do |v|
        g, e = session_keys(v["secret"], v["sid"])
        { "g" => g.unpack1("H*"), "e" => e.unpack1("H*") }
      end
      { "binary" => built, "binaryOpen" => opened, "sealKeys" => seal_keys }
    end
  end
end
