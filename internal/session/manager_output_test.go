package session

import (
	"bytes"
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"lucasterm/internal/store"
)

func TestManagerOutputAvailableBeforeDataCallbackAndAfterClose(t *testing.T) {
	conn := newFakeConnection()
	m := NewManager()
	if err := m.Register("local", func(store.Profile) Connector {
		return fakeConnector{conn: conn}
	}); err != nil {
		t.Fatal(err)
	}

	type result struct {
		data []byte
		err  error
	}
	beforeCallback := make(chan result, 1)
	info, err := m.Open(context.Background(), store.Profile{Protocol: "local"}, ConnectOptions{}, Hooks{
		Data: func(sessionID string, _ []byte) {
			data, err := m.Output(sessionID)
			beforeCallback <- result{data: data, err: err}
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer m.CloseAndWait(info.ID)

	want := []byte("earliest terminal output")
	if _, err := conn.writes.Write(want); err != nil {
		t.Fatal(err)
	}
	select {
	case got := <-beforeCallback:
		if got.err != nil {
			t.Fatalf("Output in Data callback: %v", got.err)
		}
		if !bytes.Equal(got.data, want) {
			t.Fatalf("Output in Data callback = %q, want %q", got.data, want)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for Data callback")
	}

	if err := m.CloseAndWait(info.ID); err != nil {
		t.Fatal(err)
	}
	got, err := m.Output(info.ID)
	if err != nil {
		t.Fatalf("Output after Close: %v", err)
	}
	if !bytes.Equal(got, want) {
		t.Fatalf("Output after Close = %q, want %q", got, want)
	}
	if _, err := m.Output("missing"); !errors.Is(err, ErrSessionNotFound) {
		t.Fatalf("missing Output error = %v, want %v", err, ErrSessionNotFound)
	}
}

func TestManagerOutputRetainsLatestMiB(t *testing.T) {
	conn := newFakeConnection()
	m := NewManager()
	if err := m.Register("local", func(store.Profile) Connector {
		return fakeConnector{conn: conn}
	}); err != nil {
		t.Fatal(err)
	}

	payload := make([]byte, maxSessionOutput+32*1024+17)
	for i := range payload {
		payload[i] = byte(i*31 + 7)
	}
	allDelivered := make(chan struct{})
	seen := 0
	info, err := m.Open(context.Background(), store.Profile{Protocol: "local"}, ConnectOptions{}, Hooks{
		Data: func(_ string, data []byte) {
			seen += len(data)
			if seen == len(payload) {
				close(allDelivered)
			}
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer m.CloseAndWait(info.ID)

	if _, err := conn.writes.Write(payload); err != nil {
		t.Fatal(err)
	}
	select {
	case <-allDelivered:
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for buffered output")
	}

	got, err := m.Output(info.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != maxSessionOutput {
		t.Fatalf("Output length = %d, want %d", len(got), maxSessionOutput)
	}
	want := payload[len(payload)-maxSessionOutput:]
	if !bytes.Equal(got, want) {
		t.Fatal("Output did not retain the latest 1 MiB")
	}
}

func TestOutputSequenceTracksRawBytes(t *testing.T) {
	conn := newFakeConnection()
	defer conn.Close()
	m := NewManager()
	_ = m.Register("local", func(store.Profile) Connector { return fakeConnector{conn: conn} })
	var sequence uint64
	var sequenceMu sync.Mutex
	sequenceDone := make(chan struct{}, 1)
	info, err := m.Open(context.Background(), store.Profile{Protocol: "local"}, ConnectOptions{}, Hooks{
		Sequence: func(_ string, value uint64, _ []byte) {
			sequenceMu.Lock()
			sequence = value
			sequenceMu.Unlock()
			if value >= 5 {
				select {
				case sequenceDone <- struct{}{}:
				default:
				}
			}
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer m.CloseAndWait(info.ID)
	if _, err := conn.writes.Write([]byte("abc")); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.writes.Write([]byte("de")); err != nil {
		t.Fatal(err)
	}
	select {
	case <-sequenceDone:
	case <-time.After(2 * time.Second):
		sequenceMu.Lock()
		gotSequence := sequence
		sequenceMu.Unlock()
		t.Fatalf("timed out waiting for event sequence = 5: sequence = %d", gotSequence)
	}
	sequenceMu.Lock()
	gotSequence := sequence
	sequenceMu.Unlock()
	if gotSequence != 5 {
		t.Fatalf("event sequence = %d", gotSequence)
	}
	state, err := m.OutputWithSequence(info.ID)
	if err != nil {
		t.Fatal(err)
	}
	if state.Sequence != 5 || string(state.Data) != "abcde" {
		t.Fatalf("state = %+v", state)
	}
}

func TestManagerForgetReleasesFinishedSessionOnly(t *testing.T) {
	conn := newFakeConnection()
	m := NewManager()
	if err := m.Register("local", func(store.Profile) Connector {
		return fakeConnector{conn: conn}
	}); err != nil {
		t.Fatal(err)
	}
	info, err := m.Open(context.Background(), store.Profile{Protocol: "local"}, ConnectOptions{}, Hooks{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := conn.writes.Write([]byte("history")); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for {
		data, err := m.Output(info.ID)
		if err != nil {
			t.Fatal(err)
		}
		if len(data) > 0 || time.Now().After(deadline) {
			break
		}
		time.Sleep(time.Millisecond)
	}

	// Forgetting an active session must be refused; output stays available.
	m.Forget(info.ID)
	if _, err := m.Output(info.ID); err != nil {
		t.Fatalf("active session was forgotten: %v", err)
	}

	if err := m.CloseAndWait(info.ID); err != nil {
		t.Fatal(err)
	}
	// Close keeps the output for review until Forget is called explicitly.
	if _, err := m.Output(info.ID); err != nil {
		t.Fatalf("Close dropped reviewable output: %v", err)
	}
	m.Forget(info.ID)
	m.Forget(info.ID) // idempotent
	if _, err := m.Output(info.ID); !errors.Is(err, ErrSessionNotFound) {
		t.Fatalf("forgotten Output error = %v, want %v", err, ErrSessionNotFound)
	}
	if items := m.List(); len(items) != 0 {
		t.Fatalf("forgotten session still listed: %+v", items)
	}
}
