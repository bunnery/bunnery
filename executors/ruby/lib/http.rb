# frozen_string_literal: true

# A small HTTP/1.1 server on TCPServer: a thread per connection, one request
# at a time on it, kept alive between requests. Ruby's standard library has
# no HTTP server since WEBrick left it, and a worker needs little of one.

require "socket"
require "time"
require "timeout"
require "uri"

module BunJobs
  module Http
    REASONS = {
      200 => "OK", 400 => "Bad Request", 401 => "Unauthorized", 404 => "Not Found",
      405 => "Method Not Allowed", 413 => "Content Too Large", 500 => "Internal Server Error",
      503 => "Service Unavailable"
    }.freeze
    # The longest request head read, in bytes.
    MAX_HEAD_BYTES = 65_536
    # How long a refused body is read and dropped before the connection closes.
    DISCARD_SECONDS = 5

    # The connection went away under the answer.
    class Gone < StandardError; end

    # One request, as read.
    class Request
      attr_reader :method, :target, :headers, :body

      def initialize(method, target, headers, body, too_large)
        @method = method
        @target = target
        @headers = headers
        @body = body
        @too_large = too_large
      end

      # Its declared body is over the limit, and was not kept.
      def too_large?
        @too_large
      end

      # A header by its lower-case name; repeats joined with ", ".
      def [](name)
        @headers[name]
      end

      def path
        @target.start_with?("/") ? @target.split("?", 2)[0] : "/"
      end

      # The query's members; the first of a repeated name wins.
      def query
        out = {}
        (@target.split("?", 2)[1] || "").split("&").each do |pair|
          next if pair.empty?

          name, value = pair.split("=", 2)
          decode = ->(text) { URI.decode_www_form_component(text.to_s) rescue text.to_s }
          out[decode.call(name)] ||= decode.call(value)
        end
        out
      end
    end

    # The answer to one request: a whole body, or chunks as they come.
    class Response
      def initialize(socket, head_only, close_after)
        @socket = socket
        @head_only = head_only
        @close_after = close_after
        @lock = Mutex.new
        @started = false
        @chunked = false
        @ended = false
      end

      # Whether the connection closes after this answer.
      def close_after?
        @close_after
      end

      def started?
        @started
      end

      def head(status, headers)
        @lock.synchronize do
          return if @started

          @started = true
          named = headers.transform_keys(&:downcase)
          lines = ["HTTP/1.1 #{status} #{REASONS.fetch(status, 'Status')}"]
          unless named.key?("content-length")
            @chunked = true
            headers = headers.merge("transfer-encoding" => "chunked")
          end
          if named["connection"] == "close"
            @close_after = true
          elsif @close_after
            headers = headers.merge("connection" => "close")
          end
          headers = headers.merge("date" => Time.now.httpdate)
          headers.each { |name, value| lines << "#{name}: #{value}" }
          put("#{lines.join("\r\n")}\r\n\r\n")
        end
      end

      def write(data)
        return if data.empty? || @head_only

        @lock.synchronize do
          return if @ended

          put(@chunked ? "#{data.bytesize.to_s(16)}\r\n#{data}\r\n" : data)
        end
      end

      def finish(data = "")
        write(data)
        @lock.synchronize do
          return if @ended

          @ended = true
          put("0\r\n\r\n") if @chunked && !@head_only
        end
      end

      private

      def put(text)
        @socket.write(text.b)
      rescue IOError, SystemCallError
        @ended = true
        raise Gone
      end
    end

    module_function

    # Listens on host:port and answers each request with the block. Answers [server, port].
    def listen(host, port, max_body_bytes, &handle)
      server = TCPServer.new(host, port)
      Thread.new do
        loop do
          client = server.accept
          Thread.new(client) { |socket| serve(socket, max_body_bytes, &handle) }
        rescue IOError, SystemCallError
          break if server.closed?
        end
      end
      [server, server.addr[1]]
    end

    def serve(socket, max_body_bytes, &handle)
      reader = Reader.new(socket)
      loop do
        request = read_request(reader, max_body_bytes)
        break if request.nil?

        connection = request["connection"].to_s.downcase
        close_after = request.too_large? || connection == "close"
        response = Response.new(socket, request.method.upcase == "HEAD", close_after)
        handle.call(request, response)
        break if response.close_after?
      end
    rescue Gone, IOError, SystemCallError, Timeout::Error
      nil
    ensure
      begin
        socket.close
      rescue IOError, SystemCallError
        nil
      end
    end

    # Buffered reading from a socket.
    class Reader
      attr_accessor :buffer

      def initialize(socket)
        @socket = socket
        @buffer = +"".b
      end

      # Reads more; false at the end of the stream.
      def fill
        @buffer << @socket.readpartial(65_536)
        true
      rescue EOFError
        false
      end

      # The bytes up to the separator, which is consumed; nil at the end first.
      def until(separator, limit)
        until (index = @buffer.index(separator))
          return nil if @buffer.bytesize > limit || !fill
        end
        @buffer.slice!(0, index + separator.bytesize)[0, index]
      end

      def take(count)
        while @buffer.bytesize < count
          raise Gone unless fill
        end
        @buffer.slice!(0, count)
      end

      # Reads and drops count bytes, for at most DISCARD_SECONDS.
      def discard(count)
        Timeout.timeout(DISCARD_SECONDS) do
          while count.positive?
            if @buffer.empty?
              break unless fill
            end
            dropped = [count, @buffer.bytesize].min
            @buffer.slice!(0, dropped)
            count -= dropped
          end
        end
      rescue Timeout::Error
        nil
      end
    end

    def read_request(reader, max_body_bytes)
      head = reader.until("\r\n\r\n".b, MAX_HEAD_BYTES)
      return nil if head.nil?

      lines = head.force_encoding(Encoding::UTF_8).scrub.split("\r\n")
      method, target, version = lines.shift.to_s.split(" ")
      return nil if version.nil?

      headers = {}
      lines.each do |line|
        name, colon, value = line.partition(":")
        next if colon.empty?

        name = name.strip.downcase
        value = value.strip
        headers[name] = headers.key?(name) ? "#{headers[name]}, #{value}" : value
      end
      too_large = false
      body = +"".b
      if headers["transfer-encoding"].to_s.downcase.include?("chunked")
        loop do
          size_line = reader.until("\r\n".b, 4096)
          raise Gone if size_line.nil?

          size = size_line.split(";")[0].strip.to_i(16)
          if size.zero?
            # The trailer section, up to its empty line.
            loop do
              line = reader.until("\r\n".b, MAX_HEAD_BYTES)
              break if line.nil? || line.empty?
            end
            break
          end
          if body.bytesize + size > max_body_bytes
            too_large = true
            reader.discard(1 << 62)
            break
          end
          body << reader.take(size)
          reader.take(2)
        end
      elsif headers.key?("content-length")
        return nil unless headers["content-length"].match?(/\A\d{1,18}\z/)

        length = headers["content-length"].to_i
        if length > max_body_bytes
          too_large = true
          reader.discard(length)
        else
          body = reader.take(length)
        end
      end
      Request.new(method, target, headers, too_large ? nil : body, too_large)
    end
  end
end
