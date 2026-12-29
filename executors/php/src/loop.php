<?php

declare(strict_types=1);

// A small event loop on stream_select, with fibers for code that waits, and
// an HTTP/1.1 server on it. PHP's CLI has no threads, so each request and
// each attempt runs in a Fiber of its own, and waiting (await, sleep)
// suspends only that fiber.

namespace BunJobs;

/** The event loop: timers, sockets to read and write, and work to run next. */
final class Loop
{
    /** @var array<int, array{0: float, 1: \Closure}> */
    private static array $timers = [];
    private static int $nextTimer = 1;
    /** @var array<int, array{0: resource, 1: \Closure}> */
    private static array $readers = [];
    /** @var array<int, array{0: resource, 1: \Closure}> */
    private static array $writers = [];
    /** @var list<\Closure> */
    private static array $queue = [];

    /** Runs $work on the loop's next turn. */
    public static function defer(\Closure $work): void
    {
        self::$queue[] = $work;
    }

    /** Runs $work after $ms; answers an id for cancel(). */
    public static function after(float $ms, \Closure $work): int
    {
        $id = self::$nextTimer++;
        self::$timers[$id] = [microtime(true) * 1000 + $ms, $work];
        return $id;
    }

    /** Runs $work every $ms until cancelled. */
    public static function every(float $ms, \Closure $work): int
    {
        $id = self::$nextTimer++;
        $tick = function () use ($id, $ms, $work, &$tick): void {
            self::$timers[$id] = [microtime(true) * 1000 + $ms, $tick];
            $work();
        };
        self::$timers[$id] = [microtime(true) * 1000 + $ms, $tick];
        return $id;
    }

    public static function cancel(?int $id): void
    {
        if ($id !== null) {
            unset(self::$timers[$id]);
        }
    }

    /** @param resource $stream */
    public static function onReadable($stream, ?\Closure $callback): void
    {
        if ($callback === null) {
            unset(self::$readers[(int) $stream]);
        } else {
            self::$readers[(int) $stream] = [$stream, $callback];
        }
    }

    /** @param resource $stream */
    public static function onWritable($stream, ?\Closure $callback): void
    {
        if ($callback === null) {
            unset(self::$writers[(int) $stream]);
        } else {
            self::$writers[(int) $stream] = [$stream, $callback];
        }
    }

    /** Runs until the process exits. */
    public static function run(): never
    {
        while (true) {
            while (self::$queue !== []) {
                $work = array_shift(self::$queue);
                $work();
            }
            $now = microtime(true) * 1000;
            $next = null;
            foreach (self::$timers as [$at]) {
                $next = $next === null ? $at : min($next, $at);
            }
            $waitMs = $next === null ? 1000.0 : max(0.0, $next - $now);
            $read = array_map(fn ($entry) => $entry[0], array_values(self::$readers));
            $write = array_map(fn ($entry) => $entry[0], array_values(self::$writers));
            $except = null;
            if ($read === [] && $write === []) {
                usleep((int) ($waitMs * 1000));
            } else {
                $seconds = (int) floor($waitMs / 1000);
                $micro = (int) (($waitMs - $seconds * 1000) * 1000);
                if (@stream_select($read, $write, $except, $seconds, $micro) === false) {
                    $read = $write = [];
                }
            }
            foreach ($read as $stream) {
                $entry = self::$readers[(int) $stream] ?? null;
                $entry === null || ($entry[1])();
            }
            foreach ($write as $stream) {
                $entry = self::$writers[(int) $stream] ?? null;
                $entry === null || ($entry[1])();
            }
            $now = microtime(true) * 1000;
            foreach (self::$timers as $id => [$at, $work]) {
                if ($at <= $now && isset(self::$timers[$id])) {
                    unset(self::$timers[$id]);
                    $work();
                }
            }
        }
    }
}

/** A value to come: a fiber awaits it, and it settles once. */
final class Deferred
{
    private bool $settled = false;
    private mixed $value = null;
    private ?\Throwable $error = null;
    /** @var list<\Fiber> */
    private array $waiters = [];
    /** @var list<\Closure> */
    private array $callbacks = [];

    public function resolve(mixed $value): void
    {
        $this->settle($value, null);
    }

    public function reject(\Throwable $error): void
    {
        $this->settle(null, $error);
    }

    public function settled(): bool
    {
        return $this->settled;
    }

    private function settle(mixed $value, ?\Throwable $error): void
    {
        if ($this->settled) {
            return;
        }
        $this->settled = true;
        $this->value = $value;
        $this->error = $error;
        foreach ($this->waiters as $fiber) {
            Loop::defer(fn () => $fiber->resume());
        }
        foreach ($this->callbacks as $callback) {
            Loop::defer(fn () => $callback($value, $error));
        }
        $this->waiters = [];
        $this->callbacks = [];
    }

    /** Calls $callback($value, $error) once it settles. */
    public function then(\Closure $callback): void
    {
        if ($this->settled) {
            $value = $this->value;
            $error = $this->error;
            Loop::defer(fn () => $callback($value, $error));
        } else {
            $this->callbacks[] = $callback;
        }
    }

    /** Waits in the current fiber for the value; throws its error. */
    public function await(): mixed
    {
        if (!$this->settled) {
            $fiber = \Fiber::getCurrent();
            if ($fiber === null) {
                throw new \LogicException('await() outside a fiber');
            }
            $this->waiters[] = $fiber;
            \Fiber::suspend();
        }
        if ($this->error !== null) {
            throw $this->error;
        }
        return $this->value;
    }
}

/** Runs $work in a fiber of its own; answers its result to come. */
function async(\Closure $work): Deferred
{
    $result = new Deferred();
    $fiber = new \Fiber(function () use ($work, $result): void {
        try {
            $result->resolve($work());
        } catch (\Throwable $error) {
            $result->reject($error);
        }
    });
    Loop::defer(fn () => $fiber->start());
    return $result;
}

/** Waits in the current fiber for $ms. */
function sleep_ms(float $ms): void
{
    $done = new Deferred();
    Loop::after($ms, fn () => $done->resolve(null));
    $done->await();
}

// ── HTTP/1.1 ─────────────────────────────────────────────────────────────

/** One request, as read. */
final class Request
{
    /** @param array<string, string> $headers Lower-cased names; repeats joined with ", ". */
    public function __construct(
        public readonly string $method,
        public readonly string $target,
        public readonly array $headers,
        public readonly ?string $body,
        /** Its declared body is over the limit, and was not read. */
        public readonly bool $tooLarge,
        public readonly Connection $connection,
    ) {
    }

    public function header(string $name): ?string
    {
        return $this->headers[$name] ?? null;
    }

    public function path(): string
    {
        $path = parse_url('http://executor' . (str_starts_with($this->target, '/') ? $this->target : '/'), PHP_URL_PATH);
        return is_string($path) ? $path : '/';
    }

    /** @return array<string, string> */
    public function query(): array
    {
        $query = parse_url('http://executor' . $this->target, PHP_URL_QUERY);
        $out = [];
        foreach (explode('&', is_string($query) ? $query : '') as $pair) {
            if ($pair === '') {
                continue;
            }
            [$name, $value] = array_pad(explode('=', $pair, 2), 2, '');
            $name = rawurldecode(str_replace('+', ' ', $name));
            $out[$name] ??= rawurldecode(str_replace('+', ' ', $value));
        }
        return $out;
    }
}

/** The answer to one request. */
final class Response
{
    private bool $headSent = false;
    private bool $chunked = false;
    private bool $ended = false;
    private readonly Deferred $done;

    public function __construct(private readonly Connection $connection, private readonly bool $isHead)
    {
        $this->done = new Deferred();
    }

    /** @param array<string, string> $headers */
    public function head(int $status, array $headers): void
    {
        if ($this->headSent) {
            return;
        }
        $this->headSent = true;
        $lines = ["HTTP/1.1 {$status} " . reason($status)];
        $named = array_change_key_case($headers);
        if (!isset($named['content-length'])) {
            $this->chunked = true;
            $headers['transfer-encoding'] = 'chunked';
        }
        if (($named['connection'] ?? '') === 'close') {
            $this->connection->closeAfter = true;
        } elseif ($this->connection->closeAfter) {
            $headers['connection'] = 'close';
        }
        $headers['date'] = gmdate('D, d M Y H:i:s') . ' GMT';
        foreach ($headers as $name => $value) {
            $lines[] = "{$name}: {$value}";
        }
        $this->connection->write(implode("\r\n", $lines) . "\r\n\r\n");
    }

    public function headSent(): bool
    {
        return $this->headSent;
    }

    public function write(string $data): void
    {
        if ($this->ended || $this->isHead || $data === '') {
            return;
        }
        $this->connection->write($this->chunked ? dechex(strlen($data)) . "\r\n{$data}\r\n" : $data);
    }

    public function end(string $data = ''): void
    {
        if ($this->ended) {
            return;
        }
        $this->write($data);
        if ($this->chunked && !$this->isHead) {
            $this->connection->write("0\r\n\r\n");
        }
        $this->ended = true;
        $this->done->resolve(null);
    }

    /** Settles once the answer has ended, or the connection closed under it. */
    public function finished(): Deferred
    {
        return $this->done;
    }

    public function abandon(): void
    {
        $this->ended = true;
        $this->done->resolve(null);
    }
}

/** The reason phrase of a status. */
function reason(int $status): string
{
    return [
        200 => 'OK', 400 => 'Bad Request', 401 => 'Unauthorized', 404 => 'Not Found', 405 => 'Method Not Allowed',
        413 => 'Content Too Large', 500 => 'Internal Server Error', 503 => 'Service Unavailable',
    ][$status] ?? 'Status';
}

/** One client connection: requests read one at a time, answers written in order. */
final class Connection
{
    private string $in = '';
    private string $out = '';
    private bool $busy = false;
    public bool $closed = false;
    /** Close once the answer is written. */
    public bool $closeAfter = false;
    /** @var list<\Closure> */
    private array $onClose = [];
    private ?Response $current = null;
    /** Bytes of a refused body still to read and drop, so closing does not reset the connection under the answer. */
    private int $discard = 0;

    /**
     * @param resource $stream
     * @param \Closure(Request, Response): void $handle
     */
    public function __construct(private $stream, private readonly \Closure $handle, private readonly int $maxBodyBytes)
    {
        stream_set_blocking($stream, false);
        Loop::onReadable($stream, fn () => $this->readable());
    }

    /** Calls $callback when the connection closes. */
    public function whenClosed(\Closure $callback): void
    {
        $this->closed ? $callback() : $this->onClose[] = $callback;
    }

    private function readable(): void
    {
        $data = @fread($this->stream, 65536);
        if ($data === false || ($data === '' && feof($this->stream))) {
            $this->close();
            return;
        }
        if ($this->discard > 0) {
            $dropped = min($this->discard, strlen($data));
            $this->discard -= $dropped;
            $data = substr($data, $dropped);
        }
        $this->in .= $data;
        $this->next();
    }

    /** Reads the next request, when one is whole and none is being answered. */
    private function next(): void
    {
        if ($this->busy || $this->closed) {
            return;
        }
        $end = strpos($this->in, "\r\n\r\n");
        if ($end === false) {
            if (strlen($this->in) > 65536) {
                $this->close();
            }
            return;
        }
        $lines = explode("\r\n", substr($this->in, 0, $end));
        $parts = explode(' ', array_shift($lines));
        if (count($parts) !== 3) {
            $this->close();
            return;
        }
        [$method, $target, $version] = $parts;
        $headers = [];
        foreach ($lines as $line) {
            $colon = strpos($line, ':');
            if ($colon === false) {
                continue;
            }
            $name = strtolower(trim(substr($line, 0, $colon)));
            $value = trim(substr($line, $colon + 1));
            $headers[$name] = isset($headers[$name]) ? "{$headers[$name]}, {$value}" : $value;
        }
        $rest = substr($this->in, $end + 4);
        $tooLarge = false;
        $body = '';
        if (str_contains(strtolower($headers['transfer-encoding'] ?? ''), 'chunked')) {
            $decoded = decode_chunked($rest, $this->maxBodyBytes);
            if ($decoded === null) {
                return;
            }
            if ($decoded === false) {
                $tooLarge = true;
                $rest = '';
            } else {
                [$body, $rest] = $decoded;
            }
        } elseif (isset($headers['content-length'])) {
            if (preg_match('/^\d{1,18}$/', $headers['content-length']) !== 1) {
                $this->close();
                return;
            }
            $length = (int) $headers['content-length'];
            if ($length > $this->maxBodyBytes) {
                $tooLarge = true;
                $this->discard = max(0, $length - strlen($rest));
                $rest = '';
            } elseif (strlen($rest) < $length) {
                return;
            } else {
                $body = substr($rest, 0, $length);
                $rest = substr($rest, $length);
            }
        }
        $this->in = $rest;
        $connection = strtolower($headers['connection'] ?? '');
        $this->closeAfter = $tooLarge || $connection === 'close' || ($version === 'HTTP/1.0' && $connection !== 'keep-alive');
        $this->busy = true;
        $request = new Request($method, $target, $headers, $tooLarge ? null : $body, $tooLarge, $this);
        $response = new Response($this, strtoupper($method) === 'HEAD');
        $this->current = $response;
        $response->finished()->then(function () {
            $this->current = null;
            $this->busy = false;
            if ($this->closeAfter) {
                $this->flushThenClose();
            } else {
                $this->next();
            }
        });
        ($this->handle)($request, $response);
    }

    public function write(string $data): void
    {
        if ($this->closed || $data === '') {
            return;
        }
        $this->out .= $data;
        $this->flush();
    }

    private function flush(): void
    {
        while ($this->out !== '' && !$this->closed) {
            $written = @fwrite($this->stream, $this->out);
            if ($written === false) {
                $this->close();
                return;
            }
            if ($written === 0) {
                break;
            }
            $this->out = substr($this->out, $written);
        }
        Loop::onWritable($this->stream, $this->out === '' || $this->closed ? null : fn () => $this->flush());
    }

    private function flushThenClose(float $waitedMs = 0): void
    {
        // A refused body is read to its end first, for at most 5 s.
        if ($this->closed || ($this->out === '' && ($this->discard === 0 || $waitedMs >= 5_000))) {
            $this->close();
            return;
        }
        Loop::after(10, fn () => $this->flushThenClose($waitedMs + 10));
    }

    public function close(): void
    {
        if ($this->closed) {
            return;
        }
        $this->closed = true;
        Loop::onReadable($this->stream, null);
        Loop::onWritable($this->stream, null);
        @fclose($this->stream);
        $this->current?->abandon();
        foreach ($this->onClose as $callback) {
            $callback();
        }
        $this->onClose = [];
    }
}

/**
 * Decodes a chunked body from $data: [body, rest], null when it is not
 * whole yet, false past $max bytes.
 *
 * @return array{0: string, 1: string}|null|false
 */
function decode_chunked(string $data, int $max): array|null|false
{
    $body = '';
    $at = 0;
    while (true) {
        $end = strpos($data, "\r\n", $at);
        if ($end === false) {
            return null;
        }
        $size = hexdec(trim(explode(';', substr($data, $at, $end - $at))[0]));
        $at = $end + 2;
        if ($size === 0) {
            $close = strpos($data, "\r\n\r\n", $at - 2);
            return $close === false ? null : [$body, substr($data, $close + 4)];
        }
        if (strlen($body) + $size > $max) {
            return false;
        }
        if (strlen($data) < $at + $size + 2) {
            return null;
        }
        $body .= substr($data, $at, (int) $size);
        $at += (int) $size + 2;
    }
}

/**
 * Listens on $host:$port and answers each request with $handle, in a fiber
 * of its own. Answers the bound port.
 *
 * @param \Closure(Request, Response): void $handle
 */
function listen(string $host, int $port, int $maxBodyBytes, \Closure $handle): int
{
    $address = str_contains($host, ':') ? "[{$host}]" : $host;
    $server = @stream_socket_server("tcp://{$address}:{$port}", $errno, $error);
    if ($server === false) {
        fwrite(STDERR, "cannot listen on {$address}:{$port}: {$error}\n");
        exit(2);
    }
    stream_set_blocking($server, false);
    Loop::onReadable($server, function () use ($server, $handle, $maxBodyBytes): void {
        while (($client = @stream_socket_accept($server, 0)) !== false) {
            new Connection($client, function (Request $request, Response $response) use ($handle): void {
                async(fn () => $handle($request, $response));
            }, $maxBodyBytes);
        }
    });
    $name = (string) stream_socket_get_name($server, false);
    return (int) substr($name, strrpos($name, ':') + 1);
}
