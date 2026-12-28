package session

import (
	"context"
	"errors"
	"io"
	"sync"
	"testing"
	"time"

	"lucasterm/internal/store"
)

// scriptedConnector hands out one prepared connection per dial so tests can
// drive disconnect/reconnect sequences deterministically.
type scriptedConnector struct {
	mu    sync.Mutex
	conns []Connection
	errs  []error
	calls int
}

func (s *scriptedConnector) Connect(context.Context, ConnectOptions, Hooks) (Connection, FileSystem, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := s.calls
	s.calls++
	if i < len(s.errs) && s.errs[i] != nil {
		return nil, nil, s.errs[i]
	}
	if i < len(s.conns) {
		return s.conns[i], nil, nil
	}
	return newFakeConnection(), nil, nil
}

func waitState(t *testing.T, m *Manager, id, want string) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		for _, info := range m.List() {
			if info.ID == id && info.State == want {
				return
			}
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("session %s never reached state %q: %+v", id, want, m.List())
}

func TestReconnectKeepsSessionIDAndOutputSequence(t *testing.T) {
	first, second := newFakeConnection(), newFakeConnection()
	connector := &scriptedConnector{conns: []Connection{first, second}}
	m := NewManager()
	if err := m.Register("ssh", func(store.Profile) Connector { return connector }); err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	var states []string
	hooks := Hooks{State: func(_ string, state string, _ string) {
		mu.Lock()
		states = append(states, state)
		mu.Unlock()
	}}
	info, err := m.Open(context.Background(), store.Profile{ID: "p1", Name: "srv", Protocol: "ssh"}, ConnectOptions{}, hooks)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := first.writes.Write([]byte("hello")); err != nil {
		t.Fatal(err)
	}
	// Simulate a server-side disconnect: the read loop must finish on its own.
	first.writes.Close()
	waitState(t, m, info.ID, StateClosed)
	before, err := m.OutputWithSequence(info.ID)
	if err != nil {
		t.Fatal(err)
	}
	if string(before.Data) != "hello" || before.Sequence != 5 {
		t.Fatalf("retained output = %q seq %d", before.Data, before.Sequence)
	}

	reconnected, err := m.Reconnect(context.Background(), info.ID, ConnectOptions{}, hooks)
	if err != nil {
		t.Fatal(err)
	}
	if reconnected.ID != info.ID {
		t.Fatalf("reconnect changed session id: %q -> %q", info.ID, reconnected.ID)
	}
	if items := m.List(); len(items) != 1 {
		t.Fatalf("reconnect created extra sessions: %+v", items)
	}
	if _, err := second.writes.Write([]byte("world")); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		state, err := m.OutputWithSequence(info.ID)
		if err == nil && state.Sequence == 10 {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	after, err := m.OutputWithSequence(info.ID)
	if err != nil {
		t.Fatal(err)
	}
	if after.Sequence != 10 || string(after.Data) != "helloworld" {
		t.Fatalf("output after reconnect = %q seq %d", after.Data, after.Sequence)
	}
	if err := m.Write(info.ID, []byte("ping")); err != nil {
		t.Fatalf("write after reconnect: %v", err)
	}
	mu.Lock()
	joined := states
	mu.Unlock()
	want := []string{StateConnected, StateClosed, StateConnecting, StateConnected}
	if len(joined) != len(want) {
		t.Fatalf("state sequence = %v, want %v", joined, want)
	}
	for i := range want {
		if joined[i] != want[i] {
			t.Fatalf("state sequence = %v, want %v", joined, want)
		}
	}
	if err := m.CloseAndWait(info.ID); err != nil {
		t.Fatal(err)
	}
}

func TestReconnectRejectsLiveAndUnknownSessions(t *testing.T) {
	m := NewManager()
	if err := m.Register("ssh", func(store.Profile) Connector {
		return &scriptedConnector{}
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := m.Reconnect(context.Background(), "missing", ConnectOptions{}, Hooks{}); !errors.Is(err, ErrSessionNotFound) {
		t.Fatalf("unknown session error = %v", err)
	}
	info, err := m.Open(context.Background(), store.Profile{ID: "p1", Protocol: "ssh"}, ConnectOptions{}, Hooks{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := m.Reconnect(context.Background(), info.ID, ConnectOptions{}, Hooks{}); err == nil {
		t.Fatal("reconnect on a live session must fail")
	}
	if err := m.CloseAndWait(info.ID); err != nil {
		t.Fatal(err)
	}
}

func TestReconnectFailureLeavesSessionRetryable(t *testing.T) {
	first := newFakeConnection()
	connector := &scriptedConnector{conns: []Connection{first, newFakeConnection()}, errs: []error{nil, io.ErrUnexpectedEOF}}
	m := NewManager()
	if err := m.Register("ssh", func(store.Profile) Connector { return connector }); err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	last := ""
	hooks := Hooks{State: func(_ string, state string, _ string) {
		mu.Lock()
		last = state
		mu.Unlock()
	}}
	info, err := m.Open(context.Background(), store.Profile{ID: "p1", Protocol: "ssh"}, ConnectOptions{}, hooks)
	if err != nil {
		t.Fatal(err)
	}
	first.writes.Close()
	waitState(t, m, info.ID, StateClosed)
	if _, err := m.Reconnect(context.Background(), info.ID, ConnectOptions{}, hooks); err == nil {
		t.Fatal("expected dial failure")
	}
	waitState(t, m, info.ID, StateError)
	mu.Lock()
	state := last
	mu.Unlock()
	if state != StateError {
		t.Fatalf("last state event = %q, want error", state)
	}
	// The failed attempt must not block a later successful retry.
	again, err := m.Reconnect(context.Background(), info.ID, ConnectOptions{}, hooks)
	if err != nil {
		t.Fatalf("retry after failure: %v", err)
	}
	if again.ID != info.ID || again.State != StateConnected {
		t.Fatalf("retry info = %+v", again)
	}
	if err := m.CloseAndWait(info.ID); err != nil {
		t.Fatal(err)
	}
}

func TestReconnectAfterForgetIsNotFound(t *testing.T) {
	first := newFakeConnection()
	m := NewManager()
	if err := m.Register("ssh", func(store.Profile) Connector {
		return &scriptedConnector{conns: []Connection{first}}
	}); err != nil {
		t.Fatal(err)
	}
	info, err := m.Open(context.Background(), store.Profile{ID: "p1", Protocol: "ssh"}, ConnectOptions{}, Hooks{})
	if err != nil {
		t.Fatal(err)
	}
	if err := m.CloseAndWait(info.ID); err != nil {
		t.Fatal(err)
	}
	m.Forget(info.ID)
	if _, err := m.Reconnect(context.Background(), info.ID, ConnectOptions{}, Hooks{}); !errors.Is(err, ErrSessionNotFound) {
		t.Fatalf("forgotten session error = %v", err)
	}
}
