<?php

declare(strict_types=1);

// The protocol's pieces that do not depend on a transport: signing and
// verifying, the replay cache, stream frames, the stream negotiation, JSON,
// and the messages' validation.

namespace BunJobs;

/** The signature's replay window, either way, in ms. */
const WINDOW_MS = 300_000;
/** An id the answer may echo, and the pattern a bodyless request's id has. */
const ID_PATTERN = '/^[A-Za-z0-9_.:~-]{1,200}$/';

/** Milliseconds since the epoch. */
function now_ms(): int
{
    return (int) floor(microtime(true) * 1000);
}

/** Rounds as JavaScript's Math.round does: halves up. */
function js_round(float $value): int
{
    return (int) floor($value + 0.5);
}

/**
 * A UTF-8 string's length as JavaScript counts it, in UTF-16 code units:
 * one per character, two for one past U+FFFF (a 4-byte sequence). Counted
 * from the bytes, so it needs no mbstring.
 */
function units(string $text): int
{
    return strlen($text) - (int) preg_match_all('/[\x80-\xBF]/', $text) + (int) preg_match_all('/[\xF0-\xF7]/', $text);
}

/** Whether a value is a safe integer, as Number.isSafeInteger reads a JSON number. */
function is_int_value(mixed $value): bool
{
    if (is_int($value)) {
        return abs($value) <= 9_007_199_254_740_991;
    }
    return is_float($value) && is_finite($value) && floor($value) === $value && abs($value) <= 9_007_199_254_740_991;
}

/** Reads one UTF-8 JSON value: objects as stdClass, so {} and [] stay apart. Throws \JsonException. */
function json_in(string $raw): mixed
{
    return json_decode($raw, false, 512, JSON_THROW_ON_ERROR);
}

/** Writes JSON: an associative array is an object, its members in order. */
function json_out(mixed $value): string
{
    return json_encode($value, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION);
}

/** HMAC-SHA256 of $payload under $key, as bytes. */
function hmac(string $key, string $payload): string
{
    return hash_hmac('sha256', $payload, $key, true);
}

/** Whether a body is nothing but an id token, which a bodyless request could also sign. */
function is_id_token(string $body): bool
{
    return $body !== '' && strlen($body) <= 200 && preg_match(ID_PATTERN, $body) === 1;
}

/** The signature's label for a direction: q for a request, r for a response. */
function label_of(string $direction): string
{
    return $direction === 'request' ? 'q' : 'r';
}

/**
 * Signs a body or, with $body null, a bodyless request's id, as a request or
 * a response, at $nowMs. The first secret signs.
 *
 * @param list<string> $secrets
 */
function sign(?string $body, string $direction, array $secrets, int $nowMs, string $id = ''): string
{
    $t = (string) (int) floor($nowMs / 1000);
    $signed = $body ?? $id;
    $mac = hmac($secrets[0], "{$t}." . label_of($direction) . ".{$signed}");
    return "t={$t},v1=" . bin2hex($mac);
}

/**
 * Reads a signature header: [t, macs], or null when it does not parse.
 *
 * @return array{0: string, 1: list<string>}|null
 */
function parse_signature(?string $header): ?array
{
    if ($header === null || strlen($header) > 1024) {
        return null;
    }
    $t = null;
    $macs = [];
    foreach (explode(',', $header) as $element) {
        $equals = strpos($element, '=');
        if ($equals === false) {
            return null;
        }
        $name = trim(substr($element, 0, $equals));
        $value = trim(substr($element, $equals + 1));
        if ($name === 't') {
            if ($t !== null || preg_match('/^\d{1,12}$/', $value) !== 1) {
                return null;
            }
            $t = $value;
        } elseif ($name === 'v1') {
            if (preg_match('/^[\da-fA-F]{64}$/', $value) !== 1 || count($macs) === 8) {
                return null;
            }
            $macs[] = (string) hex2bin($value);
        } elseif (preg_match('/^[a-z][a-z0-9]*$/', $name) !== 1) {
            return null;
        }
        // Another scheme's element (`v2=`) is skipped.
    }
    return $t === null || $macs === [] ? null : [$t, $macs];
}

/** Replay protection: each accepted signature's MAC, held until its t leaves the window. */
final class ReplayCache
{
    /** @var array<string, int> */
    private array $seen = [];

    /** Whether the nonce is new; it is then remembered until $until. */
    public function remember(string $nonce, int $until, int $nowMs): bool
    {
        foreach ($this->seen as $key => $expires) {
            if ($expires <= $nowMs) {
                unset($this->seen[$key]);
            }
        }
        if (isset($this->seen[$nonce])) {
            return false;
        }
        $this->seen[$nonce] = $until;
        return true;
    }
}

/**
 * Verifies a signature over a body or, with $body null, a bodyless
 * request's id. Answers ['ok' => true] or ['ok' => false, 'code', 'detail'
 * (, 'skewMs')]. With a cache, an accepted signature is remembered and its
 * second use refused as REPLAYED.
 *
 * @param list<string> $secrets
 * @return array<string, mixed>
 */
function verify(?string $body, ?string $header, string $direction, array $secrets, int $nowMs, ?string $id = null, ?ReplayCache $cache = null): array
{
    $parsed = parse_signature($header);
    if ($parsed === null) {
        return ['ok' => false, 'code' => 'SIGNATURE_MISSING', 'detail' => 'No bun-jobs-signature header, or one that does not parse'];
    }
    [$t, $macs] = $parsed;
    if ($body === null) {
        if ($id === null || preg_match(ID_PATTERN, $id) !== 1) {
            return ['ok' => false, 'code' => 'SIGNATURE_MISSING', 'detail' => 'A bodyless request is signed over its bun-jobs-id, and it has none'];
        }
        $signed = $id;
    } else {
        $signed = $body;
        if (is_id_token($signed)) {
            return ['ok' => false, 'code' => 'SIGNATURE_INVALID', 'detail' => 'A body that is a bare id token is refused'];
        }
    }
    $payload = "{$t}." . label_of($direction) . ".{$signed}";
    $matched = false;
    $nonce = '';
    foreach ($secrets as $index => $key) {
        $expected = hmac($key, $payload);
        if ($index === 0) {
            $nonce = bin2hex($expected);
        }
        foreach ($macs as $sent) {
            if (hash_equals($expected, $sent)) {
                $matched = true;
            }
        }
        if ($matched) {
            break;
        }
    }
    if (!$matched) {
        return ['ok' => false, 'code' => 'SIGNATURE_INVALID', 'detail' => 'The signature matches no configured key'];
    }
    $skewMs = $nowMs - (int) $t * 1000;
    if (abs($skewMs) > WINDOW_MS) {
        return [
            'ok' => false,
            'code' => 'SIGNATURE_TIMESTAMP',
            'detail' => 'The signature is ' . js_round($skewMs / 1000) . ' s from this clock',
            'skewMs' => $skewMs,
        ];
    }
    if ($cache !== null && !$cache->remember($nonce, (int) $t * 1000 + WINDOW_MS + 1, $nowMs)) {
        return ['ok' => false, 'code' => 'REPLAYED', 'detail' => 'This signature was already used'];
    }
    return ['ok' => true];
}

/** base64url without padding. */
function base64url(string $bytes): string
{
    return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
}

/** SHA-256 of a secret, in hex: the handshake's secretHash. */
function secret_hash(string $secret): string
{
    return hash('sha256', $secret);
}

/** One http-stream frame line, `BJ1 seq ack mac json`, MAC'd under $sid in direction $dir. */
function frame(string $sid, int $seq, string $json, string $secret, string $dir = 'e', int $ack = 0): string
{
    $mac = hmac($secret, "BJ1\n{$sid}\n{$dir}\n{$seq}\n{$ack}\n{$json}");
    return "BJ1 {$seq} {$ack} " . base64url($mac) . " {$json}";
}

/** One frame as the format writes it. */
function stream_chunk(string $format, int $seq, string $op, string $line): string
{
    return $format === 'sse' ? "id: {$seq}\nevent: {$op}\ndata: {$line}\n\n" : "{$line}\n";
}

/** Reads a number as JavaScript's Number() does for a header's forms: "" is 0, junk NAN. */
function js_number(string $text): float
{
    if ($text === '') {
        return 0.0;
    }
    return is_numeric($text) ? (float) $text : NAN;
}

/** The stream format an accept header asks for: sse, ndjson, or null for a plain answer. */
function negotiate_stream(?string $accept): ?string
{
    if ($accept === null || $accept === '') {
        return null;
    }
    $weights = ['text/event-stream' => 0.0, 'application/x-ndjson' => 0.0, 'application/json' => 0.0];
    foreach (explode(',', $accept) as $range) {
        $parts = array_map('trim', explode(';', $range));
        $q = 1.0;
        foreach (array_slice($parts, 1) as $param) {
            $pair = array_map('trim', explode('=', $param));
            if (strtolower($pair[0]) === 'q') {
                $q = isset($pair[1]) ? js_number($pair[1]) : NAN;
                if (is_nan($q) || $q < 0 || $q > 1) {
                    $q = 0.0;
                }
            }
        }
        $key = strtolower($parts[0]);
        if (array_key_exists($key, $weights)) {
            $weights[$key] = max($weights[$key], $q);
        }
    }
    $sse = $weights['text/event-stream'];
    $ndjson = $weights['application/x-ndjson'];
    $json = $weights['application/json'];
    if ($sse > 0 && $sse >= $ndjson && $sse > $json) {
        return 'sse';
    }
    return $ndjson > 0 && $ndjson > $json ? 'ndjson' : null;
}

// ── Validation ───────────────────────────────────────────────────────────

/** Collects a message's issues. */
final class Validator
{
    /** @var list<array<string, string>> */
    public array $issues = [];

    public function fail(string $path, string $message): void
    {
        $this->issues[] = ['target' => 'body', 'path' => $path, 'message' => $message];
    }

    /** A non-empty string of at most $max UTF-16 units (0: no limit). */
    public function ident(mixed $value, string $path, int $max = 0): void
    {
        if (!is_string($value) || $value === '' || ($max > 0 && units($value) > $max)) {
            $this->fail($path, 'Expected a non-empty string');
        }
    }

    /** A safe integer of at least $min. */
    public function number(mixed $value, string $path, int $min): void
    {
        if (!is_int_value($value) || $value < $min) {
            $this->fail($path, "Expected a whole number of at least {$min}");
        }
    }

    public function jobRefs(mixed $list, string $path): void
    {
        if (!is_array($list) || $list === []) {
            $this->fail($path, 'Expected a non-empty array');
            return;
        }
        foreach ($list as $index => $ref) {
            $at = "{$path}.{$index}";
            if (!$ref instanceof \stdClass || !(($ref->queue ?? null) instanceof \stdClass)) {
                $this->fail($at, 'Expected { queue: { ns, queue }, job, attempt }');
                continue;
            }
            $this->ident($ref->queue->ns ?? null, "{$at}.queue.ns");
            $this->ident($ref->queue->queue ?? null, "{$at}.queue.queue");
            $this->ident($ref->job ?? null, "{$at}.job", 191);
            $this->number($ref->attempt ?? null, "{$at}.attempt", 1);
        }
    }
}

/** Runs $check with a member's value when the member is there. */
function optional(\stdClass $object, string $key, callable $check): void
{
    if (property_exists($object, $key)) {
        $check($object->{$key});
    }
}

/**
 * Checks a message against its op's schema; answers the issues, empty when it fits.
 *
 * @return list<array<string, string>>
 */
function validate(\stdClass $message): array
{
    $v = new Validator();
    if (!is_int_value($message->v ?? null) || $message->v != 1) {
        $v->fail('v', 'Expected 1');
    }
    $v->ident($message->id ?? null, 'id');
    optional($message, 'at', fn ($value) => $v->number($value, 'at', 0));
    switch ($message->op ?? null) {
        case 'invoke':
            $v->number($message->now ?? null, 'now', 0);
            $v->number($message->deadlineAt ?? null, 'deadlineAt', 0);
            $v->ident($message->namespace ?? null, 'namespace');
            $v->ident($message->queue ?? null, 'queue');
            $worker = $message->worker ?? null;
            if (!$worker instanceof \stdClass) {
                $v->fail('worker', 'Expected { id, key }');
            } else {
                $v->ident($worker->id ?? null, 'worker.id');
                $v->ident($worker->key ?? null, 'worker.key');
            }
            optional($message, 'kind', function ($value) use ($v) {
                if ($value !== 'job' && $value !== 'run') {
                    $v->fail('kind', 'Expected "job" or "run"');
                }
            });
            $jobs = $message->jobs ?? null;
            if (!is_array($jobs) || $jobs === []) {
                $v->fail('jobs', 'Expected a non-empty array');
                break;
            }
            foreach ($jobs as $index => $job) {
                $at = "jobs.{$index}";
                if (!$job instanceof \stdClass) {
                    $v->fail($at, 'Expected an object');
                    continue;
                }
                $v->ident($job->id ?? null, "{$at}.id", 191);
                $v->ident($job->name ?? null, "{$at}.name");
                $v->number($job->attempt ?? null, "{$at}.attempt", 1);
                $v->number($job->delivery ?? null, "{$at}.delivery", 1);
                $v->ident($job->idempotencyKey ?? null, "{$at}.idempotencyKey");
                $fence = $job->fence ?? null;
                if (!is_string($fence) || units($fence) > 256 || preg_match('/^\S+:\d{1,16}$/', $fence) !== 1) {
                    $v->fail("{$at}.fence", 'Expected <token>:<claimedAt>');
                }
                optional($job, 'maxAttempts', fn ($value) => $v->number($value, "{$at}.maxAttempts", 1));
                optional($job, 'createdAt', fn ($value) => $v->number($value, "{$at}.createdAt", 0));
                optional($job, 'timeoutMs', fn ($value) => $v->number($value, "{$at}.timeoutMs", 0));
                optional($job, 'priority', function ($value) use ($v, $at) {
                    if (!is_int_value($value)) {
                        $v->fail("{$at}.priority", 'Expected a whole number');
                    }
                });
                optional($job, 'repeatKey', function ($value) use ($v, $at) {
                    if ($value !== null && !is_string($value)) {
                        $v->fail("{$at}.repeatKey", 'Expected a string or null');
                    }
                });
                optional($job, 'parent', function ($value) use ($v, $at) {
                    $ok = $value instanceof \stdClass && is_string($value->queue ?? null) && is_string($value->id ?? null);
                    if ($value !== null && !$ok) {
                        $v->fail("{$at}.parent", 'Expected { queue, id } or null');
                    }
                });
            }
            break;
        case 'cancel':
            $v->jobRefs($message->jobs ?? null, 'jobs');
            optional($message, 'reason', function ($value) use ($v) {
                if (!in_array($value, ['timeout', 'lock-lost', 'closing', 'cancelled'], true)) {
                    $v->fail('reason', 'Expected timeout, lock-lost, closing or cancelled');
                }
            });
            break;
        case 'status':
            $v->jobRefs($message->jobs ?? null, 'jobs');
            break;
    }
    return $v->issues;
}
