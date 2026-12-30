<?php

declare(strict_types=1);

// The tcp binding: one session per connection, in binary frames, over TLS
// (EXECUTOR_TLS_CERT and EXECUTOR_TLS_KEY), a Unix socket (EXECUTOR_UNIX)
// or plain TCP, on the same event loop as the HTTP server. A plain session
// from another host is sealed with AES-256-GCM; a loopback one only when the
// hello asks. A dropped session is not resumed: the worker asks `status` on
// its next. PHP's openssl and hash extensions only.

namespace BunJobs;

/** What each side sends first on a connection. */
const TCP_PREFACE = "BJRP/1\r\n";
/** The protocol a TLS connection agrees on. */
const TCP_ALPN = 'bun-jobs/1';
const TCP_HEADER_BYTES = 48;
const TCP_MAC_BYTES = 32;
const TCP_AEAD_TAG_BYTES = 16;
const TCP_FLAG_SEQUENCED = 0x01;
const TCP_FLAG_SEALED = 0x02;
const TCP_FLAG_HANDSHAKE = 0x04;
const TCP_FLAG_RESET = 0x08;
const TCP_KNOWN_FLAGS = 0x0f;
/** A header, a byte of payload and the shorter tag. */
const TCP_MIN_FRAME_BYTES = TCP_HEADER_BYTES + 1 + TCP_AEAD_TAG_BYTES;
/** The smallest length a connection may announce. */
const TCP_MIN_LENGTH = 64;
const TCP_ACK_DELAY_MS = 50;
const TCP_MAX_ACK_DELAY_MS = 1_000;
const TCP_MAX_COUNTER = 9_007_199_254_740_991;
/** A frame nonce: 16 random bytes, base64url without padding. */
const TCP_NONCE = '/^[A-Za-z0-9_-]{22}$/';

/** A frame refused, with its reason: too-large, malformed, mac or context. */
final class FrameRefused extends \RuntimeException
{
    public function __construct(public readonly string $reason, string $detail)
    {
        parent::__construct($detail);
    }
}

/** The session ends, with the code its close carries (null: none). */
final class SessionClosed extends \RuntimeException
{
    public function __construct(public readonly ?string $closeCode)
    {
        parent::__construct($closeCode ?? 'closed');
    }
}

/** A frame that passed every check. */
final class Opened
{
    public function __construct(
        public readonly int $pn,
        public readonly int $seq,
        public readonly int $ack,
        public readonly \stdClass $message,
        public readonly string $json,
        public readonly int $key,
    ) {
    }
}

function tcp_max_frame_bytes(): int
{
    return Config::$maxBodyBytes + TCP_HEADER_BYTES + TCP_MAC_BYTES;
}

function tcp_unsequenced(string $op): bool
{
    return in_array($op, ['hello', 'welcome', 'ack'], true);
}

function tcp_prefix(string $sid, string $dir): string
{
    return "BJ1b\n{$sid}\n{$dir}\n";
}

/** A hello is MAC'd with "-", a welcome with a nonce, nothing else with "-". */
function tcp_sid_fits(string $op, string $sid): bool
{
    return match ($op) {
        'hello' => $sid === '-',
        'welcome' => preg_match(TCP_NONCE, $sid) === 1,
        default => $sid !== '-',
    };
}

/** A refusal: a close at seq 0, sent in the welcome's place for a hello that verified, MAC'd with its nonce. */
function tcp_is_refusal(string $op, int $seq): bool
{
    return $op === 'close' && $seq === 0;
}

/** seq is 0 exactly for hello, welcome, ack and a refusal. */
function tcp_seq_fits(string $op, int $seq): bool
{
    return ($seq === 0) === (tcp_unsequenced($op) || tcp_is_refusal($op, $seq));
}

/** HANDSHAKE is set on hello, welcome and a refusal. */
function tcp_is_handshake(string $op, int $seq): bool
{
    return in_array($op, ['hello', 'welcome'], true) || tcp_is_refusal($op, $seq);
}

/** tcp_sid_fits, and a refusal is MAC'd with a nonce alone. */
function tcp_frame_fits(string $op, int $seq, string $sid): bool
{
    return tcp_is_refusal($op, $seq) ? preg_match(TCP_NONCE, $sid) === 1 : tcp_sid_fits($op, $sid);
}

/** The AES-GCM nonce: the sender's direction constant, then its pn. */
function tcp_aead_nonce(string $dir, int $pn): string
{
    return pack('NJ', $dir === 'g' ? 0x67 : 0x65, $pn);
}

function from_base64url(string $text): string
{
    return (string) base64_decode(strtr($text, '-_', '+/') . str_repeat('=', (4 - strlen($text) % 4) % 4), true);
}

/**
 * A sealed session's two direction keys, over its two nonces.
 *
 * @return array{0: string, 1: string} [g, e]
 */
function tcp_session_keys(string $key, string $sid): array
{
    $parts = explode('.', $sid);
    if (count($parts) !== 2 || preg_match(TCP_NONCE, $parts[0]) !== 1 || preg_match(TCP_NONCE, $parts[1]) !== 1) {
        throw new \InvalidArgumentException("A sealed session's sid is its two 22-character nonces, joined by a dot");
    }
    $salt = from_base64url($parts[0]) . from_base64url($parts[1]);
    return [hash_hkdf('sha256', $key, 32, 'bun-jobs/1 aead g', $salt), hash_hkdf('sha256', $key, 32, 'bun-jobs/1 aead e', $salt)];
}

function tcp_op_of(string $json): string
{
    try {
        $message = json_in($json);
    } catch (\JsonException) {
        $message = null;
    }
    if (!$message instanceof \stdClass || !is_string($message->op ?? null)) {
        throw new \InvalidArgumentException('A frame carries a JSON object with a string op');
    }
    return $message->op;
}

/**
 * One binary frame around a message's JSON: the flags follow its op and seq;
 * MAC'd with $key, or sealed with $sealKey (the sender's direction key).
 */
function tcp_encode(string $json, string $sid, string $dir, int $pn, int $seq, int $ack, string $key, ?string $sealKey): string
{
    $op = tcp_op_of($json);
    if (!tcp_seq_fits($op, $seq) || !tcp_frame_fits($op, $seq, $sid)) {
        throw new \InvalidArgumentException("\"{$op}\" cannot be sent with seq {$seq} under sid {$sid}");
    }
    $flags = ($seq > 0 ? TCP_FLAG_SEQUENCED : 0) | (tcp_is_handshake($op, $seq) ? TCP_FLAG_HANDSHAKE : 0) | ($sealKey !== null ? TCP_FLAG_SEALED : 0);
    $head = 'BJ' . chr(1) . chr($flags) . str_repeat("\0", 8) . pack('JJJ', $pn, $seq, $ack) . str_repeat("\0", 10) . pack('n', 1);
    $prefix = tcp_prefix($sid, $dir);
    if ($sealKey !== null) {
        $tag = '';
        $sealed = openssl_encrypt($json, 'aes-256-gcm', $sealKey, OPENSSL_RAW_DATA, tcp_aead_nonce($dir, $pn), $tag, $prefix . $head, TCP_AEAD_TAG_BYTES);
        return $head . $sealed . $tag;
    }
    return $head . $json . hmac($key, $prefix . $head . $json);
}

function tcp_counter(string $bytes, int $offset): int
{
    // A u64 above 2^63 - 1 reads negative here, which refuses it too.
    $value = unpack('J', $bytes, $offset)[1];
    return $value > TCP_MAX_COUNTER ? -1 : $value;
}

/**
 * Checks a frame in the protocol's order (its size, its shape, its tag, then
 * its message). $openKey is the sender's direction key on a sealed session,
 * which then refuses a frame that is not sealed.
 *
 * @param list<string> $keys
 */
function tcp_open(string $bytes, string $sid, string $dir, array $keys, ?string $openKey, int $maxBytes): Opened
{
    $size = strlen($bytes);
    if ($maxBytes > 0 && $size > $maxBytes) {
        throw new FrameRefused('too-large', "The frame is over {$maxBytes} bytes");
    }
    if ($size < TCP_MIN_FRAME_BYTES) {
        throw new FrameRefused('malformed', 'The frame is shorter than a header and a tag');
    }
    $flags = ord($bytes[3]);
    $pn = tcp_counter($bytes, 12);
    $seq = tcp_counter($bytes, 20);
    $ack = tcp_counter($bytes, 28);
    ['i' => $fragIndex, 'c' => $fragCount] = unpack('ni/nc', $bytes, 44);
    if (substr($bytes, 0, 2) !== 'BJ') {
        throw new FrameRefused('malformed', 'A binary frame starts "BJ"');
    }
    if (ord($bytes[2]) !== 1) {
        throw new FrameRefused('malformed', 'A binary frame of version ' . ord($bytes[2]) . ', and this side reads version 1');
    }
    if (($flags & ~TCP_KNOWN_FLAGS) !== 0) {
        throw new FrameRefused('malformed', 'The frame sets a flag version 1 does not define');
    }
    if ($pn < 0 || $seq < 0 || $ack < 0) {
        throw new FrameRefused('malformed', 'pn, seq and ack are at most 2^53 - 1');
    }
    if (($seq > 0) !== (($flags & TCP_FLAG_SEQUENCED) !== 0)) {
        throw new FrameRefused('malformed', 'SEQUENCED is set exactly when seq is above 0');
    }
    if ($fragCount < 1 || $fragIndex >= $fragCount) {
        throw new FrameRefused('malformed', 'fragIndex is below fragCount, at least 1');
    }
    $sealed = ($flags & TCP_FLAG_SEALED) !== 0;
    $tagBytes = $sealed ? TCP_AEAD_TAG_BYTES : TCP_MAC_BYTES;
    if ($size < TCP_HEADER_BYTES + $tagBytes + 1) {
        throw new FrameRefused('malformed', 'The frame has no payload');
    }
    if ($sealed !== ($openKey !== null)) {
        throw new FrameRefused('context', $sealed ? 'A sealed frame on a session that is not sealed' : 'A frame that is not sealed on a sealed session');
    }
    $head = substr($bytes, 0, TCP_HEADER_BYTES);
    $prefix = tcp_prefix($sid, $dir);
    $body = substr($bytes, TCP_HEADER_BYTES, $size - TCP_HEADER_BYTES - $tagBytes);
    $tag = substr($bytes, $size - $tagBytes);
    $keyIndex = null;
    if ($openKey !== null) {
        $payload = openssl_decrypt($body, 'aes-256-gcm', $openKey, OPENSSL_RAW_DATA, tcp_aead_nonce($dir, $pn), $tag, $prefix . $head);
        if ($payload === false) {
            throw new FrameRefused('mac', "The frame does not open under this session's key for this sender");
        }
    } else {
        $payload = $body;
        foreach ($keys as $index => $candidate) {
            if ($keyIndex === null && hash_equals(hmac($candidate, $prefix . $head . $payload), $tag)) {
                $keyIndex = $index;
            }
        }
        if ($keyIndex === null) {
            throw new FrameRefused('mac', "The frame's MAC matches no key for this session and sender");
        }
    }
    if ($fragCount !== 1) {
        throw new FrameRefused('context', 'A fragment, where whole frames are carried');
    }
    if (($flags & TCP_FLAG_RESET) !== 0) {
        throw new FrameRefused('context', 'A reset frame, where none is carried');
    }
    if (preg_match('//u', $payload) !== 1) {
        throw new FrameRefused('malformed', "The frame's payload is not UTF-8");
    }
    try {
        $message = json_in($payload);
    } catch (\JsonException) {
        throw new FrameRefused('malformed', "The frame's message is not JSON");
    }
    if (!$message instanceof \stdClass || !is_string($message->op ?? null)) {
        throw new FrameRefused('malformed', "The frame's message is not an object with a string op");
    }
    $op = $message->op;
    if (!tcp_seq_fits($op, $seq)) {
        throw new FrameRefused('context', "seq {$seq} cannot carry \"{$op}\": 0 is for hello, welcome, ack and a refusal's close");
    }
    if (tcp_is_handshake($op, $seq) !== (($flags & TCP_FLAG_HANDSHAKE) !== 0)) {
        throw new FrameRefused('context', "HANDSHAKE is set exactly on hello, welcome and a refusal's close");
    }
    if (!tcp_frame_fits($op, $seq, $sid)) {
        throw new FrameRefused('context', "\"{$op}\" cannot be MAC'd with this sid");
    }
    return new Opened($pn, $seq, $ack, $message, $payload, $keyIndex ?? 0);
}

/** A value as a safe whole number, or null. */
function whole(mixed $value): ?int
{
    return is_int_value($value) ? (int) $value : null;
}

final class Tcp
{
    /** @var array<string, int> The hello nonces seen, each until its t leaves the window. */
    public static array $helloNonces = [];
    /** @var array<int, TcpSession> The sessions open, told when the executor drains. */
    public static array $sessions = [];

    /** False when $nonce was seen within the window. */
    public static function rememberNonce(string $nonce, int $untilMs, int $at): bool
    {
        foreach (self::$helloNonces as $seen => $expires) {
            if ($expires <= $at) {
                unset(self::$helloNonces[$seen]);
            }
        }
        if (isset(self::$helloNonces[$nonce])) {
            return false;
        }
        self::$helloNonces[$nonce] = $untilMs;
        return true;
    }
}

/** One connection: the preface and the handshake, then messages both ways. */
final class TcpSession
{
    private string $in = '';
    private string $out = '';
    private bool $ended = false;
    private bool $closed = false;
    private bool $prefaced = false;
    private string $key;
    private string $sid = '';
    private ?string $sealKey = null;
    private ?string $openKey = null;
    private int $pn = 0;
    private int $sent = 0;
    private int $received = 0;
    private int $acked = 0;
    private int $peerPn = -1;
    private bool $draining = false;
    private ?\stdClass $worker = null;
    /** @var array<string, array<string, mixed>> */
    private array $running = [];
    private int $heartbeatMs;
    private int $ackDelayMs = TCP_ACK_DELAY_MS;
    private ?int $ackTimer = null;
    private ?int $beat = null;

    /** @param resource $stream */
    public function __construct(private $stream, private readonly bool $confidential, private readonly bool $tls)
    {
        $this->key = Config::$secrets[0];
        $this->heartbeatMs = Config::$heartbeatMs;
        Tcp::$sessions[spl_object_id($this)] = $this;
        $this->write(TCP_PREFACE);
        Loop::onReadable($stream, fn () => $this->readable());
    }

    private function write(string $data): void
    {
        if ($this->closed) {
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
        if (!$this->closed) {
            Loop::onWritable($this->stream, $this->out === '' ? null : fn () => $this->flush());
        }
    }

    /** Sends one message: numbered when sequenced, carrying what was received, behind its length. */
    public function send(array $message, ?string $to = null): void
    {
        if ($this->ended) {
            return;
        }
        $op = $message['op'];
        $seq = tcp_unsequenced($op) ? 0 : ++$this->sent;
        $frame = tcp_encode(json_out($message), $to ?? $this->sid, 'e', $this->pn, $seq, $this->received, $this->key, $op === 'welcome' ? null : $this->sealKey);
        $this->pn++;
        $this->acked = $this->received;
        $this->write(pack('N', strlen($frame)) . $frame);
    }

    /**
     * Refuses a hello whose MAC verified: a close naming $code in the
     * welcome's place, at seq 0 with HANDSHAKE, MAC'd with the hello's nonce
     * under the key that verified it, since TCP carries no close reason. A
     * hello with no usable nonce gets none. Returns what to throw.
     */
    private function refuse(string $code, mixed $nonce, array $extra = []): SessionClosed
    {
        if (is_string($nonce) && preg_match(TCP_NONCE, $nonce) === 1) {
            $close = ['op' => 'close', 'code' => $code, ...$extra, 'at' => now_ms()];
            $frame = tcp_encode(json_out($close), $nonce, 'e', $this->pn, 0, 0, $this->key, null);
            $this->pn++;
            $this->write(pack('N', strlen($frame)) . $frame);
        }
        return new SessionClosed(null);
    }

    private function readable(): void
    {
        // Read until nothing is left: a TLS stream may hold decrypted bytes the socket no longer shows.
        while (true) {
            $data = @fread($this->stream, 65536);
            if ($data === false || ($data === '' && feof($this->stream))) {
                $this->finish();
                $this->close();
                return;
            }
            if ($data === '') {
                break;
            }
            $this->in .= $data;
        }
        try {
            $this->frames();
        } catch (SessionClosed $closed) {
            $this->finishWith($closed->closeCode);
        } catch (\Throwable $error) {
            fwrite(STDERR, "session failed: {$error}\n");
            $this->finishWith('INTERNAL');
        }
    }

    private function frames(): void
    {
        if (!$this->prefaced) {
            if (strlen($this->in) < strlen(TCP_PREFACE)) {
                return;
            }
            if (substr($this->in, 0, strlen(TCP_PREFACE)) !== TCP_PREFACE) {
                throw new SessionClosed(null);
            }
            $this->in = substr($this->in, strlen(TCP_PREFACE));
            $this->prefaced = true;
        }
        while (!$this->ended && strlen($this->in) >= 4) {
            $size = unpack('N', $this->in)[1];
            // The protocol closes the connection: no frame can say why.
            if ($size < TCP_MIN_LENGTH || $size > tcp_max_frame_bytes()) {
                throw new SessionClosed(null);
            }
            if (strlen($this->in) < 4 + $size) {
                return;
            }
            $bytes = substr($this->in, 4, $size);
            $this->in = substr($this->in, 4 + $size);
            $this->sid === '' ? $this->handshake($bytes) : $this->frame($bytes);
        }
    }

    /** Answers a valid hello with welcome; one that does not verify gets no answer: nothing is signed for a stranger. */
    private function handshake(string $bytes): void
    {
        try {
            $opened = tcp_open($bytes, '-', 'g', Config::$secrets, null, tcp_max_frame_bytes());
        } catch (FrameRefused) {
            throw new SessionClosed(null); // SIGNATURE_INVALID, or not a frame at all.
        }
        // It verified: from here on, a refusal is signed with the key that did.
        $this->key = Config::$secrets[$opened->key];
        $hello = $opened->message;
        $at = now_ms();
        $nonce = $hello->nonce ?? null;
        if (($hello->role ?? null) !== 'gateway' || !is_string($nonce) || preg_match(TCP_NONCE, $nonce) !== 1) {
            throw $this->refuse('VALIDATION', $nonce);
        }
        $t = whole($hello->t ?? null);
        if ($t === null || $t < 0 || abs($at - $t * 1000) > WINDOW_MS) {
            throw $this->refuse('SIGNATURE_TIMESTAMP', $nonce);
        }
        if (!Tcp::rememberNonce($nonce, $t * 1000 + WINDOW_MS + 1, $at)) {
            throw $this->refuse('REPLAYED', $nonce);
        }
        $speaks = false;
        foreach (is_array($hello->protocols ?? null) ? $hello->protocols : [] as $entry) {
            $speaks = $speaks || whole($entry) === 1;
        }
        if (!$speaks) {
            throw $this->refuse('UNSUPPORTED_PROTOCOL', $nonce, ['supported' => [1]]);
        }
        $this->peerPn = $opened->pn;
        if (($hello->worker ?? null) instanceof \stdClass) {
            $this->worker = $hello->worker;
        }
        $want = ($hello->want ?? null) instanceof \stdClass ? $hello->want : new \stdClass();
        $asked = whole($want->heartbeatMs ?? null) ?? whole($want->keepaliveMs ?? null);
        if ($asked !== null && $asked >= 1) {
            $this->heartbeatMs = max($this->heartbeatMs, $asked);
        }
        $delay = whole($want->ackDelayMs ?? null);
        if ($delay !== null && $delay >= 0) {
            $this->ackDelayMs = min($delay, TCP_MAX_ACK_DELAY_MS);
        }
        $own = base64url(random_bytes(16));
        // Sealed when the gateway asks, or when nothing else hides the frames.
        $seal = ($hello->seal ?? null) === true || !$this->confidential;
        $features = [];
        foreach (['cancel', 'health', 'canary', 'replay-protection', 'idempotency', 'fencing', 'attempt-status', 'session'] as $name) {
            $features[$name] = 'v1';
        }
        $timing = [];
        $keepalive = whole($want->keepaliveMs ?? null);
        if ($keepalive !== null && $keepalive >= 1) {
            $timing['keepaliveMs'] = $keepalive;
        }
        $timing['heartbeatMs'] = $this->heartbeatMs;
        $stamp = now_ms();
        $welcome = [
            'op' => 'welcome', 'v' => 1, 'protocol' => 1, 'role' => 'executor', 'nonce' => $own, 'name' => Config::$name,
            'runtime' => 'php/' . PHP_VERSION, 'sdk' => SDK, 'names' => array_keys(handlers()), 'maxBatch' => Config::$maxBatch,
            'maxDurationMs' => Config::$maxDurationMs, 'maxMessageBytes' => Config::$maxBodyBytes, 'features' => $features,
            'timing' => $timing, 'capacity' => capacity(), 'resumed' => null,
        ];
        if ($seal) {
            $welcome['seal'] = true;
        }
        $welcome['now'] = $stamp;
        $welcome['at'] = $stamp;
        $this->send($welcome, $nonce);
        $opening = "{$nonce}.{$own}";
        if ($seal) {
            [$this->openKey, $this->sealKey] = tcp_session_keys($this->key, $opening);
        }
        $this->sid = $opening;
        $this->beat = Loop::every($this->heartbeatMs, function () {
            $this->send(['op' => 'heartbeat', 'running' => array_values($this->running), 'capacity' => capacity(), 'at' => now_ms()]);
        });
        if (State::$draining) {
            $this->drain();
        }
    }

    /** One frame of the session, after the handshake. */
    private function frame(string $bytes): void
    {
        try {
            $opened = tcp_open($bytes, $this->sid, 'g', [$this->key], $this->openKey, tcp_max_frame_bytes());
        } catch (FrameRefused $refused) {
            throw new SessionClosed($refused->reason === 'mac' ? 'SIGNATURE_INVALID' : 'VALIDATION');
        }
        // Sent again by someone else: a stream never reorders.
        if ($opened->pn <= $this->peerPn) {
            throw new SessionClosed('VALIDATION');
        }
        $this->peerPn = $opened->pn;
        // An acknowledgement of a frame never sent.
        if ($opened->ack > $this->sent) {
            throw new SessionClosed('VALIDATION');
        }
        if ($opened->seq !== 0) {
            if ($opened->seq <= $this->received) {
                return; // A duplicate.
            }
            if ($opened->seq !== $this->received + 1) {
                throw new SessionClosed('SEQUENCE_GAP');
            }
            $this->received = $opened->seq;
            $this->scheduleAck();
        }
        $this->dispatch($opened->message);
    }

    /** What was received is acknowledged by the next frame sent, or by a bare ack after the delay. */
    private function scheduleAck(): void
    {
        if ($this->ackTimer !== null) {
            return;
        }
        $this->ackTimer = Loop::after($this->ackDelayMs, function () {
            $this->ackTimer = null;
            if ($this->acked < $this->received) {
                $this->send(['op' => 'ack']);
            }
        });
    }

    /** Tells the worker to send this session's next attempts elsewhere; what runs is still answered. */
    public function drain(): void
    {
        if ($this->draining || $this->sid === '') {
            return;
        }
        $this->draining = true;
        $this->send(['op' => 'close', 'code' => 'DRAINING', 'drain' => true, 'at' => now_ms()]);
    }

    private function problem(string $code, string $detail): void
    {
        $body = ['type' => "urn:bun-jobs:error:{$code}", 'title' => TITLES[$code] ?? $code, 'status' => 400, 'code' => $code, 'detail' => $detail];
        $this->send(['op' => 'problem', 'problem' => $body, 'fatal' => false, 'at' => now_ms()]);
    }

    private function dispatch(\stdClass $received): void
    {
        $op = $received->op;
        $message = $received;
        if (in_array($op, ['invoke', 'cancel', 'status'], true)) {
            // A session's messages carry no envelope version, and an invoke may leave its worker to the hello.
            $message = clone $received;
            $message->v = 1;
            if (!property_exists($message, 'id')) {
                $message->id = 'session';
            }
            if ($op === 'invoke' && !property_exists($message, 'worker') && $this->worker !== null) {
                $message->worker = $this->worker;
            }
            if (validate($message) !== []) {
                $this->problem('VALIDATION', "The message does not match its op's schema");
                return;
            }
        }
        switch ($op) {
            case 'invoke':
                $this->invoke($message);
                return;
            case 'cancel':
                cancel_jobs($message->jobs, $message->reason ?? null);
                return;
            case 'status':
                $this->send(['op' => 'status-result', 'jobs' => array_map(status_of(...), $message->jobs), 'at' => now_ms()]);
                return;
            case 'ping':
                $this->send(['op' => 'pong', 'id' => $message->id ?? null, 'capacity' => capacity(), 'at' => now_ms()]);
                return;
            case 'health':
                $current = capacity();
                $this->send([
                    'op' => 'health-result', 'id' => $message->id ?? null, 'ok' => $current['accepting'] && !$this->draining,
                    'capacity' => $current, 'checks' => [], 'at' => now_ms(),
                ]);
                return;
            case 'close':
                throw new SessionClosed(null);
            case 'ack':
            case 'problem':
                return;
            default:
                $this->problem('UNSUPPORTED_OP', "An executor does not take \"{$op}\"");
        }
    }

    private function invoke(\stdClass $envelope): void
    {
        $seen = [];
        foreach ($envelope->jobs as $index => $job) {
            if (isset($seen[$job->id])) {
                continue;
            }
            $seen[$job->id] = true;
            $refusing = $this->draining || State::$draining;
            if ($refusing || $index >= Config::$maxBatch) {
                $this->send(rejected($job, $refusing ? 'DRAINING' : 'BUSY', 0) + ['at' => now_ms()]);
                continue;
            }
            async(function () use ($envelope, $job) {
                try {
                    $this->one($envelope, $job);
                } catch (\Throwable $error) {
                    fwrite(STDERR, "attempt failed: {$error}\n");
                }
            });
        }
    }

    private function one(\stdClass $envelope, \stdClass $job): void
    {
        $slot = "{$job->id}#{$job->attempt}";
        $pseq = 0;
        $streamed = false;
        $watch = new Watch(
            function (bool $duplicate) use ($job, $slot, &$streamed) {
                $streamed = true;
                $this->running[$slot] = ['job' => $job->id, 'attempt' => $job->attempt, 'since' => now_ms()];
                $accepted = ['op' => 'accepted', 'job' => $job->id, 'attempt' => $job->attempt, 'fence' => $job->fence];
                if ($duplicate) {
                    $accepted['duplicate'] = true;
                }
                $this->send($accepted + ['at' => now_ms()]);
            },
            function (mixed $value) use ($job, &$pseq) {
                $this->send(['op' => 'progress', 'job' => $job->id, 'attempt' => $job->attempt, 'pseq' => ++$pseq, 'progress' => $value, 'at' => now_ms()]);
            },
            function (int $at, string $line) use ($job) {
                $this->send(['op' => 'log', 'job' => $job->id, 'attempt' => $job->attempt, 'level' => 'info', 'message' => $line, 'at' => $at]);
            },
        );
        try {
            $outcome = run_job($envelope, $job, $watch);
        } finally {
            unset($this->running[$slot]);
        }
        // Lines already sent as frames are not sent twice.
        if ($streamed) {
            unset($outcome['logs']);
        }
        $this->send($outcome + ['at' => now_ms()]);
    }

    /** Sends close when there is a session to send it on, then half-closes: what was sent still arrives. */
    public function finishWith(?string $code): void
    {
        if ($code !== null && $this->sid !== '') {
            $this->send(['op' => 'close', 'code' => $code, 'at' => now_ms()]);
        }
        $this->finish();
        $this->endAfterFlush(0);
    }

    /** Waits for what is written to leave, then ends the connection (for at most 2 s). */
    private function endAfterFlush(float $waitedMs): void
    {
        if ($this->closed) {
            return;
        }
        if ($this->out !== '' && $waitedMs < 2_000) {
            Loop::after(10, fn () => $this->endAfterFlush($waitedMs + 10));
            return;
        }
        if ($this->tls) {
            // TLS closes with close_notify, which fclose sends.
            $this->close();
            return;
        }
        @stream_socket_shutdown($this->stream, STREAM_SHUT_WR);
        // Read what is left, so closing sends no reset over the frames still on their way.
        $deadline = now_ms() + 1_000;
        Loop::onReadable($this->stream, function () use ($deadline) {
            $data = @fread($this->stream, 65536);
            if ($data === false || ($data === '' && feof($this->stream)) || now_ms() >= $deadline) {
                $this->close();
            }
        });
        Loop::after(1_000, fn () => $this->close());
    }

    /** Stops the session's timers; nothing more is sent. */
    public function finish(): void
    {
        $this->ended = true;
        Loop::cancel($this->beat);
        Loop::cancel($this->ackTimer);
        $this->beat = null;
        $this->ackTimer = null;
        unset(Tcp::$sessions[spl_object_id($this)]);
    }

    public function close(): void
    {
        if ($this->closed) {
            return;
        }
        $this->closed = true;
        $this->finish();
        Loop::onReadable($this->stream, null);
        Loop::onWritable($this->stream, null);
        @fclose($this->stream);
    }

    public function isClosed(): bool
    {
        return $this->closed;
    }
}

/** Whether a peer's address is this machine's loopback. */
function tcp_loopback(string $name): bool
{
    $host = substr($name, 0, (int) strrpos($name, ':'));
    $host = trim($host, '[]');
    if (str_starts_with($host, '::ffff:')) {
        $host = substr($host, 7);
    }
    return $host === '::1' || str_starts_with($host, '127.');
}

/** Drains the tcp sessions on SIGTERM: close DRAINING to each, the running attempts answered, then each session ended. */
function tcp_drain(): void
{
    if (State::$draining) {
        return;
    }
    State::$draining = true;
    foreach (Tcp::$sessions as $session) {
        $session->drain();
    }
    $deadline = now_ms() + Config::$drainGraceMs;
    $waiting = Loop::every(10, function () use ($deadline, &$waiting) {
        if (State::$inFlight !== 0 && now_ms() < $deadline) {
            return;
        }
        Loop::cancel($waiting);
        // The outcomes are written from their attempts' fibers: a moment to write them.
        Loop::after(100, function () {
            $ending = array_values(Tcp::$sessions);
            foreach ($ending as $session) {
                $session->finishWith('DRAINING');
            }
            $until = now_ms() + 2_000;
            Loop::every(10, function () use ($ending, $until) {
                foreach ($ending as $session) {
                    if (!$session->isClosed() && now_ms() < $until) {
                        return;
                    }
                }
                exit(0);
            });
        });
    });
}

/** Serves the tcp binding until SIGTERM (or "drain" on standard input), then drains and exits 0. */
function serve_tcp(): never
{
    $unix = (string) getenv('EXECUTOR_UNIX');
    $certFile = (string) getenv('EXECUTOR_TLS_CERT');
    $keyFile = (string) getenv('EXECUTOR_TLS_KEY');
    if (($certFile === '') !== ($keyFile === '')) {
        fwrite(STDERR, "EXECUTOR_TLS_CERT and EXECUTOR_TLS_KEY are set together\n");
        exit(2);
    }
    $tls = $certFile !== '';
    $options = [];
    if ($tls) {
        $options['ssl'] = [
            'local_cert' => $certFile,
            'local_pk' => $keyFile,
            'alpn_protocols' => TCP_ALPN,
            'verify_peer' => false,
            'crypto_method' => STREAM_CRYPTO_METHOD_TLSv1_2_SERVER | STREAM_CRYPTO_METHOD_TLSv1_3_SERVER,
        ];
    }
    $context = stream_context_create($options);
    if ($unix !== '') {
        $address = "unix://{$unix}";
    } else {
        $host = str_contains(Config::$host, ':') ? '[' . Config::$host . ']' : Config::$host;
        $address = "tcp://{$host}:" . Config::$port;
    }
    $server = @stream_socket_server($address, $errno, $error, STREAM_SERVER_BIND | STREAM_SERVER_LISTEN, $context);
    if ($server === false) {
        fwrite(STDERR, "cannot listen on {$address}: {$error}\n");
        exit(2);
    }
    stream_set_blocking($server, false);
    Loop::onReadable($server, function () use ($server, $unix, $tls) {
        while (($client = @stream_socket_accept($server, 0, $peer)) !== false) {
            stream_set_blocking($client, false);
            $confidential = $unix !== '' || $tls || tcp_loopback((string) $peer);
            if (!$tls) {
                new TcpSession($client, $confidential, false);
                continue;
            }
            // The TLS handshake, without blocking the loop.
            $handshake = function () use ($client, $confidential, &$handshake) {
                $done = @stream_socket_enable_crypto($client, true, STREAM_CRYPTO_METHOD_TLSv1_2_SERVER | STREAM_CRYPTO_METHOD_TLSv1_3_SERVER);
                if ($done === 0) {
                    return;
                }
                Loop::onReadable($client, null);
                if ($done === true) {
                    new TcpSession($client, $confidential, true);
                } else {
                    @fclose($client);
                }
            };
            Loop::onReadable($client, $handshake);
            $handshake();
        }
    });
    watch_for_drain(tcp_drain(...));
    if ($unix !== '') {
        $url = "unix://{$unix}";
    } else {
        $name = (string) stream_socket_get_name($server, false);
        $port = substr($name, strrpos($name, ':') + 1);
        $host = str_contains(Config::$host, ':') ? '[' . Config::$host . ']' : Config::$host;
        $url = ($tls ? 'tcp+tls' : 'tcp') . "://{$host}:{$port}";
    }
    emit(['listening' => $url, 'pid' => getmypid()]);
    Loop::run();
}

/**
 * What the self-test's binary inputs give: frames built, frames opened, sealed keys.
 *
 * @return array<string, list<mixed>>
 */
function tcp_self_test(\stdClass $input): array
{
    $directionKey = function (\stdClass $v): string {
        [$g, $e] = tcp_session_keys($v->secret, $v->sid);
        return $v->dir === 'g' ? $g : $e;
    };
    $built = [];
    foreach ($input->binary as $v) {
        $sealKey = ($v->seal ?? null) === true ? $directionKey($v) : null;
        $built[] = bin2hex(tcp_encode($v->json, $v->sid, $v->dir, whole($v->pn ?? 0) ?? 0, whole($v->seq ?? 0) ?? 0, whole($v->ack ?? 0) ?? 0, $v->secret, $sealKey));
    }
    $opened = [];
    foreach ($input->binaryOpen as $v) {
        $openKey = ($v->sealed ?? null) === true ? $directionKey($v) : null;
        try {
            $opened[] = 'OK ' . tcp_open((string) hex2bin($v->frameHex), $v->sid, $v->dir, [$v->secret], $openKey, 0)->json;
        } catch (FrameRefused $refused) {
            $opened[] = $refused->reason;
        }
    }
    $sealKeys = [];
    foreach ($input->sealKeys as $v) {
        [$g, $e] = tcp_session_keys($v->secret, $v->sid);
        $sealKeys[] = ['g' => bin2hex($g), 'e' => bin2hex($e)];
    }
    return ['binary' => $built, 'binaryOpen' => $opened, 'sealKeys' => $sealKeys];
}
