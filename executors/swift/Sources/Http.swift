// A small HTTP/1.1 server on Glibc sockets: a thread per connection, one
// request at a time on it, kept alive between requests. Foundation on Linux
// has no HTTP server.

import Foundation
#if canImport(Glibc)
    import Glibc
#endif

/// The connection went away under the answer.
struct Gone: Error {}

/// One request, as read.
final class Request {
    let method: String
    let target: String
    let headers: [String: String]
    /// The body, or nil when it is over the limit and was dropped.
    let body: [UInt8]?

    init(method: String, target: String, headers: [String: String], body: [UInt8]?) {
        self.method = method
        self.target = target
        self.headers = headers
        self.body = body
    }

    subscript(name: String) -> String? { headers[name] }

    var path: String {
        guard target.hasPrefix("/") else { return "/" }
        return String(target.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)[0])
    }

    /// The query's members; the first of a repeated name wins.
    var query: [String: String] {
        let parts = target.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2 else { return [:] }
        var out: [String: String] = [:]
        for pair in parts[1].split(separator: "&") {
            let kv = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            let decode = { (text: Substring) in String(text).replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? String(text) }
            let name = decode(kv[0])
            if out[name] == nil { out[name] = kv.count > 1 ? decode(kv[1]) : "" }
        }
        return out
    }
}

/// The answer to one request: a whole body, or chunks as they come.
final class Response {
    private let socket: Int32
    private let headOnly: Bool
    private let lock = NSLock()
    private(set) var started = false
    private var chunked = false
    private var ended = false
    private(set) var closeAfter: Bool

    init(socket: Int32, headOnly: Bool, closeAfter: Bool) {
        self.socket = socket
        self.headOnly = headOnly
        self.closeAfter = closeAfter
    }

    func head(_ status: Int, _ headers: [(String, String)]) throws {
        lock.lock()
        defer { lock.unlock() }
        guard !started else { return }
        started = true
        var headers = headers
        if !headers.contains(where: { $0.0 == "content-length" }) {
            chunked = true
            headers.append(("transfer-encoding", "chunked"))
        }
        if headers.contains(where: { $0.0 == "connection" && $0.1 == "close" }) {
            closeAfter = true
        } else if closeAfter {
            headers.append(("connection", "close"))
        }
        var text = "HTTP/1.1 \(status) \(Response.reason(status))\r\n"
        for (name, value) in headers { text += "\(name): \(value)\r\n" }
        text += "\r\n"
        try put(Array(text.utf8))
    }

    func write(_ text: String) throws {
        let data = Array(text.utf8)
        guard !data.isEmpty, !headOnly else { return }
        lock.lock()
        defer { lock.unlock() }
        guard !ended else { return }
        try put(chunked ? Array("\(String(data.count, radix: 16))\r\n".utf8) + data + Array("\r\n".utf8) : data)
    }

    func finish(_ text: String = "") throws {
        try write(text)
        lock.lock()
        defer { lock.unlock() }
        guard !ended else { return }
        ended = true
        if chunked && !headOnly { try put(Array("0\r\n\r\n".utf8)) }
    }

    private func put(_ bytes: [UInt8]) throws {
        var at = 0
        while at < bytes.count {
            let sent = bytes[at...].withUnsafeBytes { send(socket, $0.baseAddress, $0.count, Int32(MSG_NOSIGNAL)) }
            if sent <= 0 {
                ended = true
                throw Gone()
            }
            at += sent
        }
    }

    static func reason(_ status: Int) -> String {
        [
            200: "OK", 400: "Bad Request", 401: "Unauthorized", 404: "Not Found", 405: "Method Not Allowed",
            413: "Content Too Large", 500: "Internal Server Error", 503: "Service Unavailable",
        ][status] ?? "Status"
    }
}

/// Buffered reading from a socket.
private final class Reader {
    let socket: Int32
    var buffer: [UInt8] = []

    init(socket: Int32) { self.socket = socket }

    /// Reads more; false at the end of the stream.
    func fill() -> Bool {
        var chunk = [UInt8](repeating: 0, count: 65_536)
        let count = chunk.withUnsafeMutableBytes { recv(socket, $0.baseAddress, $0.count, 0) }
        guard count > 0 else { return false }
        buffer += chunk[0..<count]
        return true
    }

    /// The bytes up to the separator, which is consumed; nil at the end first or past limit.
    func until(_ separator: [UInt8], limit: Int) -> [UInt8]? {
        var from = 0
        while true {
            if buffer.count >= separator.count {
                var index = max(0, from - separator.count + 1)
                while index + separator.count <= buffer.count {
                    if buffer[index] == separator[0] && Array(buffer[index..<index + separator.count]) == separator {
                        let out = Array(buffer[0..<index])
                        buffer.removeFirst(index + separator.count)
                        return out
                    }
                    index += 1
                }
            }
            from = buffer.count
            if buffer.count > limit || !fill() { return nil }
        }
    }

    func take(_ count: Int) throws -> [UInt8] {
        while buffer.count < count { guard fill() else { throw Gone() } }
        let out = Array(buffer[0..<count])
        buffer.removeFirst(count)
        return out
    }

    /// Reads and drops count bytes, for at most 5 s, so closing does not reset the connection under the answer.
    func discard(_ count: Int) {
        var timeout = timeval(tv_sec: 5, tv_usec: 0)
        setsockopt(socket, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
        var left = count
        while left > 0 {
            if buffer.isEmpty && !fill() { break }
            let dropped = min(left, buffer.count)
            buffer.removeFirst(dropped)
            left -= dropped
        }
    }
}

enum Http {
    static let maxHeadBytes = 65_536

    /// Listens on host:port and answers each request with handle, on a thread per connection. Answers the bound port.
    static func listen(host: String, port: Int, maxBodyBytes: Int, handle: @escaping (Request, Response) -> Void) -> Int {
        let ipv6 = host.contains(":")
        let server = socket(ipv6 ? AF_INET6 : AF_INET, Int32(SOCK_STREAM.rawValue), 0)
        var on: Int32 = 1
        setsockopt(server, SOL_SOCKET, SO_REUSEADDR, &on, socklen_t(MemoryLayout<Int32>.size))
        var bound: Int32
        if ipv6 {
            var address = sockaddr_in6()
            address.sin6_family = sa_family_t(AF_INET6)
            address.sin6_port = in_port_t(UInt16(port).bigEndian)
            inet_pton(AF_INET6, host, &address.sin6_addr)
            bound = withUnsafePointer(to: &address) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(server, $0, socklen_t(MemoryLayout<sockaddr_in6>.size)) }
            }
        } else {
            var address = sockaddr_in()
            address.sin_family = sa_family_t(AF_INET)
            address.sin_port = in_port_t(UInt16(port).bigEndian)
            inet_pton(AF_INET, host == "localhost" ? "127.0.0.1" : host, &address.sin_addr)
            bound = withUnsafePointer(to: &address) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(server, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
            }
        }
        guard bound == 0, Glibc.listen(server, 512) == 0 else {
            FileHandle.standardError.write("cannot listen on \(host):\(port): \(String(cString: strerror(errno)))\n".data(using: .utf8)!)
            exit(2)
        }
        var name = sockaddr_storage()
        var length = socklen_t(MemoryLayout<sockaddr_storage>.size)
        _ = withUnsafeMutablePointer(to: &name) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(server, $0, &length) } }
        let actual: Int = withUnsafePointer(to: &name) { pointer in
            ipv6
                ? pointer.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { Int(UInt16(bigEndian: $0.pointee.sin6_port)) }
                : pointer.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { Int(UInt16(bigEndian: $0.pointee.sin_port)) }
        }
        let acceptor = Thread {
            while true {
                let client = accept(server, nil, nil)
                if client < 0 { continue }
                let worker = Thread { serve(client, maxBodyBytes: maxBodyBytes, handle: handle) }
                worker.stackSize = 1 << 20
                worker.start()
            }
        }
        acceptor.start()
        return actual
    }

    private static func serve(_ socket: Int32, maxBodyBytes: Int, handle: (Request, Response) -> Void) {
        defer { close(socket) }
        let reader = Reader(socket: socket)
        while true {
            guard let (request, tooLarge) = read(reader, maxBodyBytes: maxBodyBytes) else { return }
            let closing = tooLarge || request["connection"]?.lowercased() == "close"
            let response = Response(socket: socket, headOnly: request.method.uppercased() == "HEAD", closeAfter: closing)
            handle(request, response)
            if response.closeAfter { return }
        }
    }

    private static func read(_ reader: Reader, maxBodyBytes: Int) -> (Request, Bool)? {
        guard let head = reader.until(Array("\r\n\r\n".utf8), limit: maxHeadBytes) else { return nil }
        let lines = String(decoding: head, as: UTF8.self).components(separatedBy: "\r\n")
        let start = lines[0].split(separator: " ", omittingEmptySubsequences: false)
        guard start.count == 3 else { return nil }
        var headers: [String: String] = [:]
        for line in lines.dropFirst() {
            guard let colon = line.firstIndex(of: ":") else { continue }
            let name = line[..<colon].trimmingCharacters(in: .whitespaces).lowercased()
            let value = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
            headers[name] = headers[name].map { "\($0), \(value)" } ?? value
        }
        var body: [UInt8]? = []
        var tooLarge = false
        do {
            if headers["transfer-encoding"]?.lowercased().contains("chunked") == true {
                var collected: [UInt8] = []
                while true {
                    guard let sizeLine = reader.until(Array("\r\n".utf8), limit: 4096) else { return nil }
                    let size =
                        Int(
                            String(decoding: sizeLine, as: UTF8.self).split(separator: ";").first?.trimmingCharacters(in: .whitespaces) ?? "",
                            radix: 16) ?? 0
                    if size == 0 {
                        // The trailer section, up to its empty line.
                        while let line = reader.until(Array("\r\n".utf8), limit: maxHeadBytes), !line.isEmpty {}
                        break
                    }
                    if collected.count + size > maxBodyBytes {
                        tooLarge = true
                        reader.discard(Int.max)
                        break
                    }
                    collected += try reader.take(size)
                    _ = try reader.take(2)
                }
                body = tooLarge ? nil : collected
            } else if let length = headers["content-length"] {
                guard length.count <= 18, length.allSatisfy({ $0.isASCII && $0.isNumber }), let count = Int(length) else { return nil }
                if count > maxBodyBytes {
                    tooLarge = true
                    reader.discard(count)
                    body = nil
                } else {
                    body = try reader.take(count)
                }
            }
        } catch {
            return nil
        }
        return (Request(method: String(start[0]), target: String(start[1]), headers: headers, body: body), tooLarge)
    }
}
