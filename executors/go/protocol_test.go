package main

import "testing"

func TestJSRoundHalvesUp(t *testing.T) {
	for value, want := range map[float64]int64{0.5: 1, 1.5: 2, -0.5: 0, -1.5: -1, 2.4: 2} {
		if got := jsRound(value); got != want {
			t.Errorf("jsRound(%v) = %d, want %d", value, got, want)
		}
	}
}

func TestUnitsCountsUTF16(t *testing.T) {
	if got := units("a☕😀"); got != 4 {
		t.Errorf("units = %d, want 4", got)
	}
}

func TestNegotiateStream(t *testing.T) {
	cases := map[string]string{
		"":                     "",
		"text/event-stream":    "sse",
		"application/x-ndjson": "ndjson",
		"application/json, text/event-stream;q=0.5":     "",
		"text/event-stream;q=0.9, application/x-ndjson": "ndjson",
		"text/event-stream;q=bad":                       "",
	}
	for accept, want := range cases {
		if got := negotiateStream(accept); got != want {
			t.Errorf("negotiateStream(%q) = %q, want %q", accept, got, want)
		}
	}
}

func TestObjectKeepsOrder(t *testing.T) {
	got := string(mustMarshal(Object{{"op", "result"}, {"job", "a<b"}}.With("op", "fail").With("at", 1)))
	if want := `{"op":"fail","job":"a<b","at":1}`; got != want {
		t.Errorf("got %s, want %s", got, want)
	}
}

func TestSignatureRefusals(t *testing.T) {
	secrets := []string{"change-me-to-a-long-random-secret-0001"}
	header := sign([]byte(`{"v":1}`), "request", secrets, 1_790_000_000_000, "")
	if result := verify([]byte(`{"v":1}`), header, true, "request", secrets, 1_790_000_000_000, "", nil); !result.ok {
		t.Fatalf("its own signature: %s", result.code)
	}
	if result := verify([]byte(`{"v":2}`), header, true, "request", secrets, 1_790_000_000_000, "", nil); result.code != "SIGNATURE_INVALID" {
		t.Errorf("a changed body: %s", result.code)
	}
	if result := verify([]byte(`{"v":1}`), header, true, "request", secrets, 1_790_000_400_000, "", nil); result.code != "SIGNATURE_TIMESTAMP" {
		t.Errorf("an old signature: %s", result.code)
	}
	if result := verify([]byte("job-1"), header, true, "request", secrets, 1_790_000_000_000, "", nil); result.code != "SIGNATURE_INVALID" {
		t.Errorf("a bare id token: %s", result.code)
	}
	cache := &replayCache{seen: map[string]int64{}}
	verify([]byte(`{"v":1}`), header, true, "request", secrets, 1_790_000_000_000, "", cache)
	if result := verify([]byte(`{"v":1}`), header, true, "request", secrets, 1_790_000_000_000, "", cache); result.code != "REPLAYED" {
		t.Errorf("a second use: %s", result.code)
	}
}
