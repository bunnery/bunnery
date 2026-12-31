// A reference remote executor for @bunnery/jobs in Swift: protocol
// version 1 over HTTP (`http` and `http-stream`) and, with
// EXECUTOR_BINDING=tcp, the `tcp` binding (Tcp.swift), on Foundation and
// Glibc alone.
//
//   swift build -c release
//   EXECUTOR_SECRET=change-me-to-a-long-random-secret .build/release/bunjobs-executor
//
// Executor.swift is the executor, Protocol.swift what does not depend on
// HTTP, Http.swift the HTTP/1.1 server, Tcp.swift the tcp binding, JSON.swift and Crypto.swift the
// JSON value and the SHA-256 and HMAC that Foundation on Linux lacks.

if CommandLine.arguments.contains("--self-test") {
    selfTest()
} else {
    serve()
}
