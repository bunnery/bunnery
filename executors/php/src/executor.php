<?php

declare(strict_types=1);

// A reference remote executor for @bunnery/jobs in PHP: protocol version 1
// over HTTP (`http` and `http-stream`) and, with EXECUTOR_BINDING=tcp, the
// `tcp` binding (src/tcp.php), on PHP's standard library alone.
// Read it top to bottom: configuration and handlers, the store, attempts,
// streams, the answers and routes, the self-test, then the server.
//
//   EXECUTOR_SECRET=change-me-to-a-long-random-secret sh run.sh
//
// Its handlers are at the end of the configuration section: replace them
// with your own.

namespace BunJobs;

require __DIR__ . '/protocol.php';
require __DIR__ . '/loop.php';
require __DIR__ . '/tcp.php';

// ── Configuration ────────────────────────────────────────────────────────

/** One whole-number environment variable, or its default. */
function integer(string $name, int $fallback, int $min, int $max): int
{
    $raw = getenv($name);
    if ($raw === false || $raw === '') {
        return $fallback;
    }
    $value = js_number(trim($raw));
    if (is_nan($value) || floor($value) !== $value || $value < $min || $value > $max) {
        fwrite(STDERR, "{$name} must be a whole number from {$min} to {$max}\n");
        exit(2);
    }
    return (int) $value;
}

/** A text environment variable, or its default. */
function text(string $name, string $fallback): string
{
    $value = getenv($name);
    return $value === false ? $fallback : $value;
}

/** The executor's configuration, from the EXECUTOR_* variables. */
final class Config
{
    /** @var list<string> */
    public static array $secrets;
    public static string $name;
    public static string $host;
    public static int $port;
    public static string $path;
    public static int $heartbeatMs;
    public static int $maxConcurrency;
    public static int $maxBatch;
    public static int $maxDurationMs;
    public static int $maxBodyBytes;
    public static int $drainGraceMs;

    public static function load(): void
    {
        self::$secrets = array_values(array_filter(explode(',', text('EXECUTOR_SECRET', '')), fn ($key) => $key !== ''));
        self::$name = text('EXECUTOR_NAME', 'php');
        self::$host = text('EXECUTOR_HOST', '127.0.0.1');
        self::$port = integer('EXECUTOR_PORT', 0, 0, 65_535);
        self::$path = rtrim(text('EXECUTOR_PATH', '/bun-jobs'), '/');
        self::$heartbeatMs = integer('EXECUTOR_HEARTBEAT_MS', 5_000, 1_000, 60_000);
        self::$maxConcurrency = integer('EXECUTOR_MAX_CONCURRENCY', 64, 1, 100_000);
        self::$maxBatch = integer('EXECUTOR_MAX_BATCH', 1, 1, 1_000);
        self::$maxDurationMs = integer('EXECUTOR_MAX_DURATION_MS', 300_000, 1, 86_400_000);
        self::$maxBodyBytes = integer('EXECUTOR_MAX_BODY_BYTES', 1_048_576, 1_024, 1_073_741_824);
        self::$drainGraceMs = integer('EXECUTOR_DRAIN_GRACE_MS', 30_000, 0, 3_600_000);
    }
}

/** What the handshake says this is. */
const SDK = 'bunnery-reference-php/1';
/** How long a remembered attempt and a fence are kept, in ms. */
const IDEMPOTENCY_TTL_MS = 600_000;
/** A refused job's suggested wait when the executor is busy, in ms. */
const RETRY_AFTER_MS = 1_000;
/** A stream's heartbeat never comes further apart than this, in ms. */
const STREAM_HEARTBEAT_CAP_MS = 8_000;
/** How long an attempt is held as running past its budget, in ms. */
const RUNNING_GRACE_MS = 30_000;
/** How long a finished stream's frames are kept for a re-attach, in ms. */
const STREAM_LINGER_MS = 60_000;
/** The most frame bytes a stream keeps for a re-attach. */
const STREAM_RETAINED_BYTES = 1_048_576;
/** The canary's job name. */
const CANARY = 'bun-jobs:canary';

/** An error with the name the protocol carries. */
class JobError extends \RuntimeException
{
    public function __construct(public readonly string $name, string $message)
    {
        parent::__construct($message);
    }
}

/** Fails a job for good: it is never retried. */
final class UnrecoverableJobError extends JobError
{
    public function __construct(string $message)
    {
        parent::__construct('UnrecoverableJobError', $message);
    }
}

/** A handler's "no result": the outcome then has no result member. */
final class Undefined
{
}

/** An attempt's cancellation: aborted by the gateway, or when its time runs out. */
final class Cancel
{
    public bool $aborted = false;
    public ?\Throwable $reason = null;
    /** @var list<\Closure> */
    private array $listeners = [];

    public function abort(\Throwable $reason): void
    {
        if ($this->aborted) {
            return;
        }
        $this->aborted = true;
        $this->reason = $reason;
        foreach ($this->listeners as $listener) {
            $listener($reason);
        }
        $this->listeners = [];
    }

    /** Calls $listener(reason) when it aborts, at once if it has. */
    public function listen(\Closure $listener): void
    {
        $this->aborted ? $listener($this->reason) : $this->listeners[] = $listener;
    }

    /** Waits $ms, or throws the reason once it aborts. */
    public function sleep(float $ms): void
    {
        $done = new Deferred();
        $timer = Loop::after($ms, fn () => $done->resolve(null));
        $this->listen(function (\Throwable $reason) use ($done, $timer) {
            Loop::cancel($timer);
            $done->reject($reason);
        });
        $done->await();
    }
}

/** What a handler gets: the job, and the way to report on it. */
final class Job
{
    public bool $over = false;
    /** @var list<array<string, mixed>> */
    public array $logs = [];
    public mixed $progress = null;
    public bool $hasProgress = false;

    public function __construct(
        public readonly string $id,
        public readonly string $name,
        public readonly mixed $data,
        public readonly bool $hasData,
        public readonly int $attempt,
        private readonly WatchSet $heard,
    ) {
    }

    /** A member of the job's data when the data is an object. */
    public function field(string $key): mixed
    {
        return $this->data instanceof \stdClass ? ($this->data->{$key} ?? null) : null;
    }

    /** Adds a line to the job's log: streamed at once on http-stream, sent with the outcome on http. */
    public function log(string $line): void
    {
        if ($this->over) {
            return;
        }
        $entry = ['at' => now_ms(), 'line' => $line];
        $this->logs[] = $entry;
        foreach ($this->heard->list as $watch) {
            ($watch->log)($entry['at'], $line);
        }
    }

    /** Sets the job's progress, any JSON. */
    public function progress(mixed $value): void
    {
        if ($this->over) {
            return;
        }
        $this->progress = $value;
        $this->hasProgress = true;
        foreach ($this->heard->list as $watch) {
            ($watch->progressed)($value);
        }
    }
}

/**
 * The handlers, by job name. Each gets the job and the attempt's Cancel,
 * and returns the result (any JSON; an Undefined for none) or throws.
 *
 * @return array<string, \Closure(Job, Cancel): mixed>
 */
function handlers(): array
{
    return [
        'echo' => fn (Job $job) => $job->hasData ? $job->data : new Undefined(),
        'progress' => function (Job $job) {
            $job->progress(50);
            $job->log('half way');
            return ['done' => true];
        },
        'fail' => function (Job $job) {
            $message = $job->field('message');
            throw new \RuntimeException($message === null ? 'failed' : (is_string($message) ? $message : json_out($message)));
        },
        'fatal' => fn () => throw new UnrecoverableJobError('this job cannot succeed'),
        'slow' => function (Job $job, Cancel $cancel) {
            $ms = $job->field('ms') ?? 60_000;
            $everyMs = $job->field('everyMs');
            $end = now_ms() + $ms;
            $step = 0;
            while (now_ms() < $end) {
                $cancel->sleep(min($everyMs ?? $ms, max(0, $end - now_ms())));
                if ($everyMs !== null && now_ms() < $end) {
                    $job->progress(++$step);
                }
            }
            return ['slept' => $ms];
        },
    ];
}

// ── The store: fences, remembered attempts, and the status aliases ───────

/** The executor's state, in memory. */
final class State
{
    /** @var array<string, array{0: mixed, 1: int}> Records by key: value, expiresAt. */
    public static array $store = [];
    public static int $inFlight = 0;
    public static bool $draining = false;
    /** Requests not yet answered, so a drain waits for their answers too. */
    public static int $open = 0;
    /** @var array<string, Cancel> The running attempts' cancellations, by attempt id. */
    public static array $controllers = [];
    /** @var array<string, Deferred> Attempts in progress, by idempotency key: a redelivery joins one. */
    public static array $inProgress = [];
    /** @var array<string, WatchSet> Who hears an attempt's progress and logs as they happen, by attempt id. */
    public static array $watchers = [];
    /** @var array<string, StreamLog> Streams kept for a re-attach, by invoke id. */
    public static array $streams = [];
    public static ReplayCache $seen;
}

function store_get(string $key, ?int $now = null): mixed
{
    $entry = State::$store[$key] ?? null;
    if ($entry === null || $entry[1] <= ($now ?? now_ms())) {
        unset(State::$store[$key]);
        return null;
    }
    return $entry[0];
}

function store_set(string $key, mixed $value, int $expiresAt): void
{
    State::$store[$key] = [$value, $expiresAt];
}

/** The instant in a fence, `<token>:<claimedAt>`. */
function fence_at(string $fence): int
{
    return (int) substr($fence, strrpos($fence, ':') + 1);
}

/** Orders two fences: negative when $a is the older claim, null when they cannot be ordered. */
function compare_fences(string $a, string $b): ?int
{
    if ($a === $b) {
        return 0;
    }
    $left = fence_at($a);
    $right = fence_at($b);
    return $left === $right ? null : $left - $right;
}

// ── Attempts ─────────────────────────────────────────────────────────────

/** Hears one attempt's start and events, for a stream. */
final class Watch
{
    public function __construct(
        public readonly \Closure $started,
        public readonly \Closure $progressed,
        public readonly \Closure $log,
    ) {
    }
}

/** The watches of one attempt. */
final class WatchSet
{
    /** @var list<Watch> */
    public array $list = [];

    public function add(Watch $watch): void
    {
        $this->list[] = $watch;
    }

    public function remove(Watch $watch): void
    {
        $this->list = array_values(array_filter($this->list, fn ($entry) => $entry !== $watch));
    }
}

/** An attempt's identity across queues. */
function attempt_id(string $ns, string $queue, string $job, int $attempt): string
{
    return json_out([$ns, $queue, $job, $attempt]);
}

/** @return array<string, mixed> */
function capacity(): array
{
    return [
        'inFlight' => State::$inFlight,
        'max' => Config::$maxConcurrency,
        'accepting' => !State::$draining && State::$inFlight < Config::$maxConcurrency,
    ];
}

/** @return array<string, mixed> */
function rejected(\stdClass $job, string $code, ?int $retryAfterMs = null): array
{
    $out = ['op' => 'rejected', 'job' => $job->id, 'attempt' => $job->attempt, 'fence' => $job->fence, 'code' => $code];
    if ($retryAfterMs !== null) {
        $out['retryAfterMs'] = $retryAfterMs;
    }
    return $out;
}

/** An error as the protocol carries it. @return array<string, string> */
function serialize_error(\Throwable $error): array
{
    return ['name' => $error instanceof JobError ? $error->name : 'Error', 'message' => $error->getMessage()];
}

/** The attempt's time: the least of the executor's limit, the job's timeout, and the gateway's deadline less its own now. */
function budget_of(\stdClass $envelope, \stdClass $job): int
{
    $budget = Config::$maxDurationMs;
    $timeout = $job->timeoutMs ?? null;
    if ($timeout !== null && $timeout > 0 && $timeout < $budget) {
        $budget = (int) $timeout;
    }
    return (int) max(0, min($budget, $envelope->deadlineAt - $envelope->now));
}

function timeout_error(int $ms): JobError
{
    return new JobError('JobTimeoutError', "Timed out after {$ms}ms");
}

/** Writes one JSON line on standard output, for whoever runs this. */
function emit(array $line): void
{
    fwrite(STDOUT, json_out($line) . "\n");
    fflush(STDOUT);
}

/**
 * Runs one attempt in a slot already taken; $release frees it once the
 * handler itself returns. Answers the outcome at the first of: the
 * handler's return or throw, its time running out, or a cancel.
 *
 * @return array<string, mixed>
 */
function execute(\stdClass $envelope, \stdClass $job, \Closure $handler, \Closure $release): array
{
    $id = attempt_id($envelope->namespace, $envelope->queue, $job->id, (int) $job->attempt);
    $cancel = new Cancel();
    State::$controllers[$id] = $cancel;
    $heard = State::$watchers[$id] ?? new WatchSet();
    State::$watchers[$id] = $heard;
    foreach ($heard->list as $watch) {
        ($watch->started)(false);
    }
    $started = now_ms();
    emit(['ran' => $job->name, 'job' => $job->id, 'attempt' => $job->attempt, 'at' => $started]);
    $hasData = property_exists($job, 'data');
    $api = new Job($job->id, $job->name, $hasData ? $job->data : null, $hasData, (int) $job->attempt, $heard);
    $base = function () use ($job, $started, $api): array {
        $out = ['job' => $job->id, 'attempt' => $job->attempt, 'fence' => $job->fence, 'durationMs' => now_ms() - $started];
        if ($api->hasProgress) {
            $out['progress'] = $api->progress;
        }
        if ($api->logs !== []) {
            $out['logs'] = $api->logs;
        }
        return $out;
    };
    $failure = fn (\Throwable $error) => ['op' => 'fail'] + $base() + [
        'status' => $error instanceof UnrecoverableJobError ? 'failed-fatal' : 'failed',
        'error' => serialize_error($error),
    ];
    $outcome = new Deferred();
    $ms = budget_of($envelope, $job);
    if ($ms <= 0) {
        $cancel->abort(timeout_error(0));
    }
    $handled = async(function () use ($cancel, $handler, $api, $base) {
        if ($cancel->aborted) {
            throw $cancel->reason;
        }
        $result = $handler($api, $cancel);
        $completed = ['op' => 'result'] + $base() + ['status' => 'completed'];
        return $result instanceof Undefined ? $completed : $completed + ['result' => $result];
    });
    $handled->then(function ($value, $error) use ($outcome, $failure, $release, $id, $cancel) {
        $outcome->resolve($error === null ? $value : $failure($error));
        $release();
        if ((State::$controllers[$id] ?? null) === $cancel) {
            unset(State::$controllers[$id]);
        }
    });
    $timer = Loop::after($ms, fn () => $cancel->abort(timeout_error($ms)));
    $cancel->listen(fn (\Throwable $reason) => $outcome->resolve($failure($reason)));
    $result = $outcome->await();
    $api->over = true;
    Loop::cancel($timer);
    if ((State::$watchers[$id] ?? null) === $heard) {
        unset(State::$watchers[$id]);
    }
    return $result;
}

/** The canary: steps progress values stepMs apart, one log line, and its nonce back. */
function canary(Job $job, Cancel $cancel): array
{
    $data = $job->data instanceof \stdClass ? $job->data : new \stdClass();
    $bounded = function (string $key, int $fallback, int $max) use ($data): ?int {
        if (!property_exists($data, $key)) {
            return $fallback;
        }
        $value = $data->{$key};
        return is_int_value($value) && $value >= 0 && $value <= $max ? (int) $value : null;
    };
    $steps = $bounded('steps', 3, 10);
    $stepMs = $bounded('stepMs', 100, 1_000);
    $nonce = $data->nonce ?? null;
    if (!is_string($nonce) || units($nonce) > 128 || $steps === null || $stepMs === null) {
        throw new UnrecoverableJobError('A canary\'s data is { nonce: string (≤ 128), steps?: 0–10, stepMs?: 0–1000 }');
    }
    for ($step = 1; $step <= $steps; $step++) {
        try {
            $cancel->sleep($stepMs);
        } catch (\Throwable) {
            // A cancelled canary still reports each step.
        }
        $job->progress(js_round($step / $steps * 100));
    }
    $job->log("canary {$nonce}");
    return ['nonce' => $nonce, 'checks' => []];
}

/**
 * One job of an invoke: refused, joined, answered from memory, or run.
 * $watch hears it start and its events, for a stream.
 *
 * @return array<string, mixed>
 */
function run_job(\stdClass $envelope, \stdClass $job, ?Watch $watch = null): array
{
    $isCanary = $job->name === CANARY;
    $isRun = ($envelope->kind ?? 'job') === 'run';
    $handler = $isRun ? null : ($isCanary ? canary(...) : (handlers()[$job->name] ?? null));
    if ($handler === null) {
        return [
            'op' => 'fail', 'job' => $job->id, 'attempt' => $job->attempt, 'fence' => $job->fence,
            'status' => 'handler-not-found',
            'error' => [
                'name' => 'HandlerNotFoundError',
                'message' => $isRun ? "No run handler for runner \"{$job->name}\" on this executor" : "No handler for \"{$job->name}\" on this executor",
            ],
        ];
    }
    $id = attempt_id($envelope->namespace, $envelope->queue, $job->id, (int) $job->attempt);
    // A redelivery of an attempt in progress here joins it, holding no slot.
    $joined = $isCanary ? null : (State::$inProgress[$job->idempotencyKey] ?? null);
    if ($joined !== null) {
        $heard = $watch === null ? null : (State::$watchers[$id] ?? null);
        $heard?->add($watch);
        $watch === null || ($watch->started)(true);
        try {
            return ['job' => $job->id, 'attempt' => $job->attempt] + $joined->await();
        } finally {
            $heard?->remove($watch);
        }
    }
    if (State::$draining) {
        return rejected($job, 'DRAINING', 0);
    }
    if (State::$inFlight >= Config::$maxConcurrency) {
        return rejected($job, 'BUSY', RETRY_AFTER_MS);
    }
    State::$inFlight++;
    $released = false;
    $release = function () use (&$released) {
        if (!$released) {
            $released = true;
            State::$inFlight--;
        }
    };
    $subscribe = function () use ($watch, $id) {
        if ($watch !== null) {
            $heard = State::$watchers[$id] ?? new WatchSet();
            $heard->add($watch);
            State::$watchers[$id] = $heard;
        }
    };
    // The canary writes nothing durable, so it is neither fenced nor remembered.
    if ($isCanary) {
        $subscribe();
        return execute($envelope, $job, $handler, $release);
    }
    $pending = new Deferred();
    State::$inProgress[$job->idempotencyKey] = $pending;
    try {
        $now = now_ms();
        $fenceKey = 'f:' . json_out([$envelope->namespace, $envelope->queue, $job->id]);
        $attemptKey = "a:{$job->idempotencyKey}";
        $aliasKey = "s:{$id}";
        // Fencing: refuse a claim older than one already seen for this job.
        $stored = store_get($fenceKey, $now);
        $order = $stored === null ? null : compare_fences($job->fence, $stored);
        if ($order !== null && $order < 0) {
            $release();
            $outcome = rejected($job, 'STALE_FENCE');
        } else {
            // Two claims at one instant cannot be ordered: let through, never stored.
            if ($stored === null || $order !== null) {
                store_set($fenceKey, $job->fence, $now + IDEMPOTENCY_TTL_MS);
            }
            $before = store_get($attemptKey, $now);
            if (($before['kind'] ?? null) === 'done') {
                $release();
                $outcome = ['job' => $job->id, 'attempt' => $job->attempt] + $before['outcome'];
            } else {
                $runningUntil = $now + budget_of($envelope, $job) + RUNNING_GRACE_MS;
                store_set($attemptKey, ['kind' => 'running'], $runningUntil);
                store_set($aliasKey, $job->idempotencyKey, max($runningUntil, $now + IDEMPOTENCY_TTL_MS));
                $subscribe();
                $outcome = execute($envelope, $job, $handler, $release);
                $at = now_ms();
                $retained = $outcome;
                unset($retained['job'], $retained['attempt']);
                store_set($attemptKey, ['kind' => 'done', 'outcome' => $retained], $at + IDEMPOTENCY_TTL_MS);
                store_set($aliasKey, $job->idempotencyKey, $at + IDEMPOTENCY_TTL_MS);
            }
        }
        $pending->resolve($outcome);
        return $outcome;
    } catch (\Throwable $error) {
        $pending->reject($error);
        throw $error;
    } finally {
        if ((State::$inProgress[$job->idempotencyKey] ?? null) === $pending) {
            unset(State::$inProgress[$job->idempotencyKey]);
        }
    }
}

/** A cancel's or a status's job reference, as it goes back. @return array<string, mixed> */
function ref_head(\stdClass $ref): array
{
    return ['queue' => ['ns' => $ref->queue->ns, 'queue' => $ref->queue->queue], 'job' => $ref->job, 'attempt' => $ref->attempt];
}

/** What the executor knows of one attempt. @return array<string, mixed> */
function status_of(\stdClass $ref): array
{
    $out = ref_head($ref);
    $id = attempt_id($ref->queue->ns, $ref->queue->queue, $ref->job, (int) $ref->attempt);
    $key = store_get("s:{$id}");
    $record = $key === null ? null : store_get("a:{$key}");
    if (($record['kind'] ?? null) === 'done') {
        return $out + ['state' => 'done', 'outcome' => $record['outcome']];
    }
    if (($record['kind'] ?? null) === 'running' || isset(State::$controllers[$id])) {
        return $out + ['state' => 'running'];
    }
    return $out + ['state' => 'unknown'];
}

/** Aborts the named attempts running here. @param list<\stdClass> $refs */
function cancel_jobs(array $refs, ?string $reason): array
{
    $out = [];
    foreach ($refs as $ref) {
        $cancel = State::$controllers[attempt_id($ref->queue->ns, $ref->queue->queue, $ref->job, (int) $ref->attempt)] ?? null;
        $cancelled = $cancel !== null && !$cancel->aborted;
        if ($cancelled) {
            $cancel->abort(new JobError('AbortError', 'Cancelled by the gateway' . ($reason ? " ({$reason})" : '')));
        }
        $out[] = ref_head($ref) + ['cancelled' => $cancelled];
    }
    return $out;
}

// ── Streams ──────────────────────────────────────────────────────────────

/** One streamed invoke's frames, with the answers that hear them. */
final class StreamLog
{
    public int $seq = 0;
    /** @var list<array{0: int, 1: string, 2: string}> seq, op, line */
    private array $frames = [];
    private int $bytes = 0;
    private int $dropped = 0;
    /** @var array<int, array{0: Response, 1: string}> */
    private array $readers = [];
    private int $nextReader = 0;
    public ?int $endedAt = null;

    public function __construct(private readonly string $sid)
    {
    }

    /** @param array<string, mixed> $message */
    public function write(array $message): void
    {
        if ($this->endedAt !== null) {
            return;
        }
        $seq = ++$this->seq;
        $line = frame($this->sid, $seq, json_out($message), Config::$secrets[0]);
        $this->frames[] = [$seq, $message['op'], $line];
        $this->bytes += strlen($line);
        while ($this->bytes > STREAM_RETAINED_BYTES && count($this->frames) > 1) {
            $gone = array_shift($this->frames);
            $this->bytes -= strlen($gone[2]);
            $this->dropped = $gone[0];
        }
        foreach ($this->readers as [$response, $format]) {
            $response->write(stream_chunk($format, $seq, $message['op'], $line));
        }
    }

    public function end(): void
    {
        $this->endedAt ??= now_ms();
        foreach ($this->readers as [$response]) {
            $response->end();
        }
        $this->readers = [];
    }

    /** Sends the frames after $after, then the live ones; false when it cannot. $id is echoed. */
    public function open(Request $request, Response $response, string $format, int $after, string $id): bool
    {
        if ($after > $this->seq || $after < $this->dropped) {
            return false;
        }
        $response->head(200, stream_headers($format, $id));
        if ($format === 'sse') {
            $response->write(": open\n\n");
        }
        foreach ($this->frames as [$seq, $op, $line]) {
            if ($seq > $after) {
                $response->write(stream_chunk($format, $seq, $op, $line));
            }
        }
        if ($this->endedAt !== null) {
            $response->end();
            return true;
        }
        $key = $this->nextReader++;
        $this->readers[$key] = [$response, $format];
        $request->connection->whenClosed(function () use ($key) {
            unset($this->readers[$key]);
        });
        return true;
    }
}

/** A stream's headers. @return array<string, string> */
function stream_headers(string $format, string $id): array
{
    $headers = [
        'content-type' => $format === 'sse' ? 'text/event-stream; charset=utf-8' : 'application/x-ndjson; charset=utf-8',
        'cache-control' => 'no-cache, no-transform',
        'x-accel-buffering' => 'no',
        'bun-jobs-protocol' => '1',
    ];
    if ($id !== '') {
        $headers['bun-jobs-id'] = $id;
    }
    return $headers;
}

/** Drops the finished streams kept past their time. */
function sweep_streams(): void
{
    $now = now_ms();
    foreach (State::$streams as $sid => $log) {
        if ($log->endedAt !== null && $now - $log->endedAt > STREAM_LINGER_MS) {
            unset(State::$streams[$sid]);
        }
    }
}

/** Answers an invoke as a stream of frames, kept for a re-attach. */
function stream_invoke(Request $request, Response $response, \stdClass $envelope, string $format, string $id): void
{
    sweep_streams();
    $log = new StreamLog($envelope->id);
    State::$streams[$envelope->id] = $log;
    $log->open($request, $response, $format, 0, $id);
    $running = [];
    $beat = Loop::every(min(Config::$heartbeatMs, STREAM_HEARTBEAT_CAP_MS), function () use ($log, &$running) {
        $log->write(['op' => 'heartbeat', 'running' => array_values($running), 'capacity' => capacity(), 'at' => now_ms()]);
    });
    $all = [];
    foreach ($envelope->jobs as $index => $job) {
        $all[] = async(function () use ($envelope, $job, $index, $log, &$running) {
            $pseq = 0;
            $streamed = false;
            $watch = new Watch(
                function (bool $duplicate) use ($job, $log, &$running, &$streamed) {
                    $streamed = true;
                    $running[$job->id] = ['job' => $job->id, 'attempt' => $job->attempt, 'since' => now_ms()];
                    $accepted = ['op' => 'accepted', 'job' => $job->id, 'attempt' => $job->attempt, 'fence' => $job->fence];
                    if ($duplicate) {
                        $accepted['duplicate'] = true;
                    }
                    $log->write($accepted + ['at' => now_ms()]);
                },
                function (mixed $value) use ($job, $log, &$pseq) {
                    $log->write(['op' => 'progress', 'job' => $job->id, 'attempt' => $job->attempt, 'pseq' => ++$pseq, 'progress' => $value, 'at' => now_ms()]);
                },
                function (int $at, string $line) use ($job, $log) {
                    $log->write(['op' => 'log', 'job' => $job->id, 'attempt' => $job->attempt, 'level' => 'info', 'message' => $line, 'at' => $at]);
                },
            );
            $outcome = $index < Config::$maxBatch ? run_job($envelope, $job, $watch) : rejected($job, 'BUSY', 0);
            unset($running[$job->id]);
            // Lines already sent as frames are not sent twice.
            if ($streamed) {
                unset($outcome['logs']);
            }
            $log->write($outcome + ['at' => now_ms()]);
        });
    }
    $code = 'COMPLETE';
    foreach ($all as $one) {
        try {
            $one->await();
        } catch (\Throwable $error) {
            fwrite(STDERR, "stream failed: {$error}\n");
            $code = 'INTERNAL';
        }
    }
    Loop::cancel($beat);
    $log->write(['op' => 'close', 'code' => $code, 'at' => now_ms()]);
    $log->end();
}

// ── Answers ──────────────────────────────────────────────────────────────

const TITLES = [
    'UNSUPPORTED_OP' => 'Unsupported operation',
    'UNSUPPORTED_PROTOCOL' => 'Unsupported protocol version',
    'SIGNATURE_MISSING' => 'Signature missing or malformed',
    'SIGNATURE_INVALID' => 'Signature invalid',
    'SIGNATURE_TIMESTAMP' => 'Signature outside the replay window',
    'REPLAYED' => 'Request replayed',
    'TOO_LARGE' => 'Message too large',
    'VALIDATION' => 'Message validation failed',
    'ATTEMPT_UNKNOWN' => 'Attempt unknown',
    'INTERNAL' => 'Internal executor error',
];

/**
 * Sends JSON. $signed is the request's echoable id (or "") once it is
 * authenticated, and null before: only an authenticated request gets a
 * signature, so nobody unauthenticated obtains one over bytes they chose.
 *
 * @param array<string, string> $extra
 */
function send(Response $response, int $status, mixed $body, ?string $signed, string $contentType = 'application/json', array $extra = []): void
{
    $text = json_out($body);
    $headers = [
        'content-type' => $contentType,
        'cache-control' => 'no-store',
        'bun-jobs-protocol' => '1',
        'content-length' => (string) strlen($text),
    ] + $extra;
    if ($signed !== null) {
        $headers['bun-jobs-signature'] = sign($text, 'response', Config::$secrets, now_ms());
        if ($signed !== '') {
            $headers['bun-jobs-id'] = $signed;
        }
    }
    $response->head($status, $headers);
    $response->end($text);
}

/** Sends an RFC 9457 problem. @param array<string, mixed> $extras */
function problem(Response $response, int $status, string $code, array $extras, ?string $signed, array $headers = []): void
{
    send($response, $status, [
        'type' => "urn:bun-jobs:error:{$code}",
        'title' => TITLES[$code] ?? $code,
        'status' => $status,
        'code' => $code,
    ] + $extras, $signed, 'application/problem+json', $headers);
}

/** An id worth echoing, or "". */
function echoable(mixed $id): string
{
    return is_string($id) && preg_match(ID_PATTERN, $id) === 1 ? $id : '';
}

// ── Routes ───────────────────────────────────────────────────────────────

/** The handshake: public, or the full document for a signed request. */
function handshake(Request $request, Response $response): void
{
    $header = $request->header('bun-jobs-signature');
    $id = $request->header('bun-jobs-id');
    $authenticated = null;
    if ($header !== null) {
        $authenticated = verify(null, $header, 'request', Config::$secrets, now_ms(), $id, State::$seen)['ok'];
    }
    $document = [
        'v' => 1, 'op' => 'handshake', 'protocols' => [1], 'authenticated' => $authenticated,
        'maxBatch' => Config::$maxBatch, 'maxDurationMs' => Config::$maxDurationMs, 'now' => now_ms(),
    ];
    if ($authenticated !== true) {
        send($response, 200, $document, null);
        return;
    }
    $features = [];
    foreach (['cancel', 'health', 'canary', 'replay-protection', 'progress-stream', 'stream-resume', 'idempotency', 'fencing', 'attempt-status'] as $name) {
        $features[$name] = 'v1';
    }
    send($response, 200, $document + [
        'name' => Config::$name,
        'runtime' => 'php/' . PHP_VERSION,
        'sdk' => SDK,
        'names' => array_keys(handlers()),
        'maxBodyBytes' => Config::$maxBodyBytes,
        'features' => $features,
        'secretHash' => secret_hash(Config::$secrets[0]),
    ], echoable($id));
}

/** A re-attach: the frames of a stream after last-event-id. */
function reattach(Request $request, Response $response, string $sid): void
{
    $id = $request->header('bun-jobs-id');
    $after = trim($request->header('last-event-id') ?? '');
    if ($id === null || preg_match(ID_PATTERN, $id) !== 1) {
        problem($response, 401, 'SIGNATURE_MISSING', ['detail' => 'A re-attach needs a bun-jobs-id'], null);
        return;
    }
    $from = $after === '' ? '0' : $after;
    $verified = verify("BJ1-REATTACH\n{$sid}\n{$from}\n{$id}", $request->header('bun-jobs-signature'), 'request', Config::$secrets, now_ms(), null, State::$seen);
    if (!$verified['ok']) {
        problem($response, 401, $verified['code'], ['detail' => $verified['detail']], null);
        return;
    }
    sweep_streams();
    $log = State::$streams[$sid] ?? null;
    $format = negotiate_stream($request->header('accept')) ?? 'sse';
    if ($log === null || preg_match('/^(?:0|[1-9]\d{0,15})$/', $from) !== 1 || !$log->open($request, $response, $format, (int) $from, $id)) {
        problem($response, 404, 'ATTEMPT_UNKNOWN', ['detail' => 'This executor does not hold that stream from there'], $id);
    }
}

/** A POST: the protocol header, the size, the signature, JSON, the version, the schema, then the op. */
function post(Request $request, Response $response): void
{
    $version = $request->header('bun-jobs-protocol');
    $unsupported = ['detail' => 'This executor speaks protocol 1', 'supported' => [1]];
    if ($version !== null && trim($version) !== '1') {
        problem($response, 400, 'UNSUPPORTED_PROTOCOL', $unsupported, null);
        return;
    }
    if ($request->tooLarge) {
        problem($response, 413, 'TOO_LARGE', ['detail' => 'The body is larger than ' . Config::$maxBodyBytes . ' bytes'], null, ['connection' => 'close']);
        return;
    }
    $raw = (string) $request->body;
    $verified = verify($raw, $request->header('bun-jobs-signature'), 'request', Config::$secrets, now_ms(), null, State::$seen);
    if (!$verified['ok']) {
        $extras = ['detail' => $verified['detail']];
        if (isset($verified['skewMs'])) {
            $extras['context'] = ['skewMs' => $verified['skewMs']];
        }
        problem($response, 401, $verified['code'], $extras, null);
        return;
    }
    $signed = echoable($request->header('bun-jobs-id'));
    try {
        $message = json_in($raw);
    } catch (\JsonException) {
        problem($response, 400, 'VALIDATION', [
            'detail' => 'The body is not UTF-8 JSON',
            'issues' => [['target' => 'body', 'path' => '', 'message' => 'Not valid JSON']],
        ], $signed);
        return;
    }
    if ($message instanceof \stdClass && (is_int($message->v ?? null) || is_float($message->v ?? null)) && $message->v != 1) {
        problem($response, 400, 'UNSUPPORTED_PROTOCOL', $unsupported, $signed);
        return;
    }
    if (!$message instanceof \stdClass) {
        problem($response, 400, 'VALIDATION', [
            'detail' => 'The message is not an object',
            'issues' => [['target' => 'body', 'path' => '', 'message' => 'Expected an object']],
        ], $signed);
        return;
    }
    if (!in_array($message->op ?? null, ['invoke', 'cancel', 'ping', 'health', 'status'], true)) {
        $op = is_string($message->op ?? null) ? "\"{$message->op}\"" : 'a message without an op';
        problem($response, 400, 'UNSUPPORTED_OP', ['detail' => "This executor does not accept {$op}"], $signed);
        return;
    }
    $issues = validate($message);
    if ($issues !== []) {
        problem($response, 400, 'VALIDATION', ['detail' => 'The message does not match its op\'s schema', 'issues' => $issues], $signed);
        return;
    }
    $reply = echoable($message->id) ?: $signed;
    dispatch($request, $response, $message, $reply);
}

/** Answers an authenticated, valid message. */
function dispatch(Request $request, Response $response, \stdClass $message, string $reply): void
{
    switch ($message->op) {
        case 'invoke':
            $seen = [];
            $issues = [];
            foreach ($message->jobs as $index => $job) {
                if (isset($seen[$job->id])) {
                    $issues[] = ['target' => 'body', 'path' => "jobs.{$index}.id", 'message' => 'A job id may appear once per invoke'];
                }
                $seen[$job->id] = true;
            }
            if ($issues !== []) {
                problem($response, 400, 'VALIDATION', ['issues' => $issues], $reply);
                return;
            }
            $format = negotiate_stream($request->header('accept'));
            if ($format !== null) {
                stream_invoke($request, $response, $message, $format, $reply);
                return;
            }
            $all = [];
            foreach ($message->jobs as $index => $job) {
                $all[] = $index < Config::$maxBatch
                    ? async(fn () => run_job($message, $job))
                    : null;
            }
            $outcomes = [];
            foreach ($message->jobs as $index => $job) {
                $outcomes[] = $all[$index] === null ? rejected($job, 'BUSY', 0) : $all[$index]->await();
            }
            send($response, 200, ['v' => 1, 'op' => 'invoke-result', 'id' => $message->id, 'now' => now_ms(), 'outcomes' => $outcomes, 'capacity' => capacity()], $reply);
            return;
        case 'cancel':
            send($response, 200, ['v' => 1, 'op' => 'cancel-result', 'id' => $message->id, 'jobs' => cancel_jobs($message->jobs, $message->reason ?? null), 'at' => now_ms()], $reply);
            return;
        case 'ping':
            send($response, 200, ['v' => 1, 'op' => 'pong', 'id' => $message->id, 'capacity' => capacity(), 'at' => now_ms()], $reply);
            return;
        case 'health':
            $current = capacity();
            send($response, 200, ['v' => 1, 'op' => 'health-result', 'id' => $message->id, 'ok' => $current['accepting'], 'capacity' => $current, 'checks' => [], 'at' => now_ms()], $reply);
            return;
        case 'status':
            send($response, 200, ['v' => 1, 'op' => 'status-result', 'id' => $message->id, 'jobs' => array_map(status_of(...), $message->jobs), 'at' => now_ms()], $reply);
            return;
    }
}

/** /readyz: taking work, and not draining. */
function readyz(Response $response): void
{
    if (State::$draining) {
        send($response, 503, ['ready' => false, 'reason' => 'draining'], null);
    } elseif (State::$inFlight >= Config::$maxConcurrency) {
        send($response, 503, ['ready' => false, 'reason' => 'busy'], null);
    } else {
        send($response, 200, ['ready' => true], null);
    }
}

/** Routes one request. */
function route(Request $request, Response $response): void
{
    $path = $request->path();
    $mount = Config::$path;
    $mounted = $mount === '' || $path === $mount || str_starts_with($path, "{$mount}/") || $path === '/healthz' || $path === '/readyz';
    if (!$mounted) {
        send($response, 404, [
            'type' => 'about:blank', 'title' => 'Not Found', 'status' => 404,
            'detail' => 'The remote executor is mounted at ' . ($mount === '' ? '/' : $mount),
        ], null, 'application/problem+json');
        return;
    }
    $method = strtoupper($request->method);
    if ($method === 'GET' || $method === 'HEAD') {
        // The response writes no body for a HEAD by itself.
        $trimmed = rtrim($path, '/');
        $segment = substr($trimmed, (int) strrpos($trimmed, '/') + 1);
        $query = $request->query();
        if (array_key_exists('stream', $query)) {
            reattach($request, $response, $query['stream']);
        } elseif ($segment === 'healthz') {
            send($response, 200, ['ok' => true], null);
        } elseif ($segment === 'readyz') {
            readyz($response);
        } else {
            handshake($request, $response);
        }
        return;
    }
    if ($method !== 'POST') {
        problem($response, 405, 'UNSUPPORTED_OP', ['detail' => 'GET answers the handshake; every other operation is a POST'], null, ['allow' => 'GET, HEAD, POST']);
        return;
    }
    post($request, $response);
}

// ── The self-test ────────────────────────────────────────────────────────

/** Answers the conformance kit's signing and frame inputs from standard input. */
function self_test(): void
{
    $input = json_in((string) stream_get_contents(STDIN));
    $answer = ['sign' => [], 'verify' => [], 'secretHash' => [], 'frames' => []];
    foreach ($input->sign as $vector) {
        $answer['sign'][] = sign($vector->body, $vector->direction, $vector->secrets, $vector->t * 1000, $vector->id ?? '');
    }
    foreach ($input->verify as $vector) {
        $result = verify($vector->body, $vector->header ?? null, $vector->direction, $vector->secrets, (int) $vector->nowMs, $vector->id ?? null);
        $answer['verify'][] = $result['ok'] ? 'OK' : $result['code'];
    }
    foreach ($input->secretHash as $secret) {
        $answer['secretHash'][] = secret_hash($secret);
    }
    foreach ($input->frames as $vector) {
        $answer['frames'][] = frame($vector->sid, $vector->seq, $vector->json, $vector->secret, $vector->dir, $vector->ack);
    }
    if (property_exists($input, 'binary')) {
        $answer += tcp_self_test($input);
    }
    emit($answer);
}

// ── The server ───────────────────────────────────────────────────────────

/** Stops taking work, waits for what runs (at most the grace), then exits 0. */
function drain(): void
{
    if (State::$draining) {
        return;
    }
    State::$draining = true;
    $deadline = now_ms() + Config::$drainGraceMs;
    Loop::every(10, function () use ($deadline) {
        // Every attempt finished and every answer sent, its stream's included.
        if ((State::$inFlight === 0 && State::$open === 0) || now_ms() >= $deadline) {
            foreach (State::$streams as $log) {
                $log->end();
            }
            exit(0);
        }
    });
}

/**
 * Drains on SIGTERM, through pcntl when PHP has it. Without it (the
 * official image leaves it out), run.sh turns SIGTERM into a line "drain"
 * on standard input. $drain is the binding's drain, drain() by default.
 */
function watch_for_drain(?\Closure $drain = null): void
{
    $drain ??= drain(...);
    if (function_exists('pcntl_signal')) {
        pcntl_async_signals(true);
        pcntl_signal(SIGTERM, fn () => Loop::defer($drain));
    }
    stream_set_blocking(STDIN, false);
    Loop::onReadable(STDIN, function () use ($drain) {
        $line = fgets(STDIN);
        if ($line === false) {
            if (feof(STDIN)) {
                Loop::onReadable(STDIN, null);
            }
            return;
        }
        if (trim($line) === 'drain') {
            $drain();
        }
    });
}

function serve(): never
{
    if (Config::$secrets === []) {
        fwrite(STDERR, "EXECUTOR_SECRET is required: the secret shared with the workers\n");
        exit(2);
    }
    foreach (Config::$secrets as $key) {
        if (strlen($key) < 32) {
            fwrite(STDERR, "EXECUTOR_SECRET: each key must be at least 32 bytes\n");
            exit(2);
        }
    }
    State::$seen = new ReplayCache();
    Loop::every(60_000, function () {
        $now = now_ms();
        foreach (State::$store as $key => [, $expiresAt]) {
            if ($expiresAt <= $now) {
                unset(State::$store[$key]);
            }
        }
    });
    if (getenv('EXECUTOR_BINDING') === 'tcp') {
        serve_tcp();
    }
    $port = listen(Config::$host, Config::$port, Config::$maxBodyBytes, function (Request $request, Response $response) {
        State::$open++;
        $response->finished()->then(function () {
            State::$open--;
        });
        try {
            route($request, $response);
        } catch (\Throwable $error) {
            fwrite(STDERR, "request failed: {$error}\n");
            if (!$response->headSent()) {
                problem($response, 500, 'INTERNAL', ['detail' => 'The executor failed to answer'], null);
            } else {
                $request->connection->close();
            }
        }
    });
    watch_for_drain();
    $host = str_contains(Config::$host, ':') ? '[' . Config::$host . ']' : Config::$host;
    emit(['listening' => "http://{$host}:{$port}" . (Config::$path === '' ? '/' : Config::$path), 'pid' => getmypid()]);
    Loop::run();
}

Config::load();
if (in_array('--self-test', $argv, true)) {
    self_test();
} else {
    serve();
}
