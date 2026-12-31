package session

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"sync"
	"testing"
	"time"

	"lucasterm/internal/store"
)

type fakeConnection struct {
	mu      sync.Mutex
	reads   *io.PipeReader
	writes  *io.PipeWriter
	input   bytes.Buffer
	cols    int
	rows    int
	closed  bool
	waited  bool
	closeCh chan struct{}
}

func newFakeConnection() *fakeConnection {
	r, w := io.Pipe()
	return &fakeConnection{reads: r, writes: w, closeCh: make(chan struct{})}
}

func (c *fakeConnection) Read(p []byte) (int, error) { return c.reads.Read(p) }
func (c *fakeConnection) Write(p []byte) (int, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.input.Write(p)
}
func (c *fakeConnection) Close() error {
	c.mu.Lock()
	if !c.closed {
		c.closed = true
		close(c.closeCh)
	}
	c.mu.Unlock()
	c.writes.Close()
	return c.reads.Close()
}
func (c *fakeConnection) Resize(cols, rows int) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.cols, c.rows = cols, rows
	return nil
}
func (c *fakeConnection) Wait() error {
	<-c.closeCh
	c.mu.Lock()
	defer c.mu.Unlock()
	c.waited = true
	return nil
}

type fakeConnector struct {
	conn Connection
	fs   FileSystem
	err  error
}

func (f fakeConnector) Connect(context.Context, ConnectOptions, Hooks) (Connection, FileSystem, error) {
	return f.conn, f.fs, f.err
}

func TestManagerLifecycleAndRawRecording(t *testing.T) {
	conn := newFakeConnection()
	m := NewManager()
	if err := m.Register("ssh", func(store.Profile) Connector {
		return fakeConnector{conn: conn, fs: NewLocalFS()}
	}); err != nil {
		t.Fatal(err)
	}

	var mu sync.Mutex
	var received []byte
	info, err := m.Open(context.Background(), store.Profile{ID: "p1", Name: "test", Protocol: "ssh"}, ConnectOptions{}, Hooks{
		Data: func(_ string, data []byte) {
			mu.Lock()
			received = append(received, data...)
			mu.Unlock()
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if info.ID == "" || info.State != StateConnected || !info.SupportsFiles {
		t.Fatalf("unexpected info: %+v", info)
	}
	recording := filepath.Join(t.TempDir(), "raw.bin")
	if err := m.SetRecording(info.ID, recording); err != nil {
		t.Fatal(err)
	}
	want := []byte{0, 1, '\n', 0xff, 'x'}
	if _, err := conn.writes.Write(want); err != nil {
		t.Fatal(err)
	}
	if err := m.Write(info.ID, []byte("input")); err != nil {
		t.Fatal(err)
	}
	if err := m.Resize(info.ID, 120, 40); err != nil {
		t.Fatal(err)
	}
	if err := m.CloseAndWait(info.ID); err != nil {
		t.Fatal(err)
	}
	if err := m.CloseAndWait(info.ID); err != nil {
		t.Fatalf("close must be idempotent: %v", err)
	}
	got, err := os.ReadFile(recording)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, want) {
		t.Fatalf("recording = %v, want %v", got, want)
	}
	mu.Lock()
	dataOK := bytes.Equal(received, want)
	mu.Unlock()
	if !dataOK {
		t.Fatalf("callback data = %v, want %v", received, want)
	}
	conn.mu.Lock()
	defer conn.mu.Unlock()
	if !conn.closed || !conn.waited || conn.input.String() != "input" || conn.cols != 120 || conn.rows != 40 {
		t.Fatalf("resources or calls not completed: %+v", conn)
	}
	if got := m.List(); len(got) != 1 || got[0].State != StateClosed || got[0].Recording {
		t.Fatalf("unexpected session list: %+v", got)
	}
}

func TestManagerCloneUsesSourceProfileAndKeepsSource(t *testing.T) {
	m := NewManager()
	if err := m.Register("ssh", func(store.Profile) Connector {
		return fakeConnector{conn: newFakeConnection(), fs: NewLocalFS()}
	}); err != nil {
		t.Fatal(err)
	}
	source, err := m.Open(context.Background(), store.Profile{ID: "adhoc", Name: "unsaved", Protocol: "ssh", Host: "clone.test"}, ConnectOptions{}, Hooks{})
	if err != nil {
		t.Fatal(err)
	}
	clone, err := m.Clone(context.Background(), source.ID, ConnectOptions{}, Hooks{})
	if err != nil {
		t.Fatal(err)
	}
	if clone.ID == "" || clone.ID == source.ID {
		t.Fatalf("clone must be a distinct session: %+v vs %+v", clone, source)
	}
	if clone.ProfileID != "adhoc" || clone.State != StateConnected {
		t.Fatalf("clone lost the source profile: %+v", clone)
	}
	items := m.List()
	if len(items) != 2 {
		t.Fatalf("both sessions must stay listed: %+v", items)
	}
	for _, item := range items {
		if item.State != StateConnected {
			t.Fatalf("clone must not disturb the source: %+v", items)
		}
	}
	if err := m.CloseAndWait(clone.ID); err != nil {
		t.Fatal(err)
	}
	if err := m.CloseAndWait(source.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := m.Clone(context.Background(), "missing", ConnectOptions{}, Hooks{}); err != ErrSessionNotFound {
		t.Fatalf("clone of missing session = %v, want %v", err, ErrSessionNotFound)
	}
}

func TestManagerRejectsUnknownOperations(t *testing.T) {
	m := NewManager()
	if err := m.Register("", func(store.Profile) Connector { return nil }); err == nil {
		t.Fatal("expected empty protocol error")
	}
	if err := m.Register("local", nil); err == nil {
		t.Fatal("expected nil factory error")
	}
	if _, err := m.Open(context.Background(), store.Profile{Protocol: "missing"}, ConnectOptions{}, Hooks{}); err == nil {
		t.Fatal("expected missing factory error")
	}
	if err := m.CloseAndWait("missing"); err != nil {
		t.Fatalf("closing a missing session must be harmless: %v", err)
	}
	if err := m.Write("missing", nil); !errors.Is(err, ErrSessionNotFound) {
		t.Fatalf("write error = %v", err)
	}
	if _, err := m.Files("missing"); !errors.Is(err, ErrSessionNotFound) {
		t.Fatalf("files error = %v", err)
	}
}

// cwdProbeConnection reports an authoritative cwd like the SSH /proc probe.
type cwdProbeConnection struct {
	*fakeConnection
	mu    sync.Mutex
	cwd   string
	err   error
	calls int
}

func (c *cwdProbeConnection) WorkingDirectory(context.Context) (string, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.calls++
	return c.cwd, c.err
}

func (c *cwdProbeConnection) set(cwd string, err error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.cwd, c.err = cwd, err
}

func TestManagerRefreshCwdUsesKernelProbeNotInput(t *testing.T) {
	conn := &cwdProbeConnection{fakeConnection: newFakeConnection(), cwd: "/app"}
	m := NewManager()
	entry := &managedSession{
		info: Info{ID: "session", State: StateConnected, Cwd: "/root"},
		home: "/root", conn: conn, done: make(chan struct{}),
	}
	m.sessions["session"] = entry
	var changes []string
	entry.hooks.Cwd = func(_ string, cwd string) { changes = append(changes, cwd) }

	// Typing a broken command must not change anything by itself.
	if err := m.Write("session", []byte("cd /ap\r")); err != nil {
		t.Fatal(err)
	}
	if cwd, _ := m.Cwd("session"); cwd != "/root" {
		t.Fatalf("input simulation leaked back in: %q", cwd)
	}

	// The kernel probe is authoritative: Tab completion resolved /ap to /app.
	cwd, err := m.RefreshCwd(context.Background(), "session")
	if err != nil || cwd != "/app" {
		t.Fatalf("refresh = %q, %v; want /app", cwd, err)
	}
	conn.set("/app/www/html", nil)
	if cwd, err = m.RefreshCwd(context.Background(), "session"); err != nil || cwd != "/app/www/html" {
		t.Fatalf("second refresh = %q, %v", cwd, err)
	}
	// Unchanged directories do not re-fire hooks.
	if _, err = m.RefreshCwd(context.Background(), "session"); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(changes, []string{"/app", "/app/www/html"}) {
		t.Fatalf("cwd hooks = %v", changes)
	}

	// Probe failures keep the last known directory instead of corrupting it.
	conn.set("", errors.New("probe failed"))
	if cwd, err = m.RefreshCwd(context.Background(), "session"); err != nil || cwd != "/app/www/html" {
		t.Fatalf("failed probe = %q, %v; want last known", cwd, err)
	}
}

func TestManagerWriteSchedulesDeferredCwdProbe(t *testing.T) {
	conn := &cwdProbeConnection{fakeConnection: newFakeConnection(), cwd: "/app"}
	m := NewManager()
	entry := &managedSession{
		info: Info{ID: "session", State: StateConnected, Cwd: "/root"},
		conn: conn, done: make(chan struct{}),
	}
	m.sessions["session"] = entry
	if err := m.Write("session", []byte("cd /app\r")); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if cwd, _ := m.Cwd("session"); cwd == "/app" {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("deferred probe did not update the cwd")
}

func TestManagerWriteWithoutEnterSkipsProbe(t *testing.T) {
	conn := &cwdProbeConnection{fakeConnection: newFakeConnection(), cwd: "/app"}
	m := NewManager()
	entry := &managedSession{
		info: Info{ID: "session", State: StateConnected, Cwd: "/root"},
		conn: conn, done: make(chan struct{}),
	}
	m.sessions["session"] = entry
	// Plain keystrokes must not open a probe channel per character.
	for _, key := range []string{"c", "d", " ", "/", "a", "p", "p"} {
		if err := m.Write("session", []byte(key)); err != nil {
			t.Fatal(err)
		}
	}
	time.Sleep(500 * time.Millisecond)
	conn.mu.Lock()
	calls := conn.calls
	conn.mu.Unlock()
	if calls != 0 {
		t.Fatalf("keystrokes scheduled %d probes; want 0", calls)
	}
	if cwd, _ := m.Cwd("session"); cwd != "/root" {
		t.Fatalf("cwd changed without Enter: %q", cwd)
	}
}

func TestManagerRefreshCwdWithoutProviderKeepsKnown(t *testing.T) {
	m := NewManager()
	entry := &managedSession{
		info: Info{ID: "session", State: StateConnected, Cwd: "/known"},
		conn: newFakeConnection(), done: make(chan struct{}),
	}
	m.sessions["session"] = entry
	if cwd, err := m.RefreshCwd(context.Background(), "session"); err != nil || cwd != "/known" {
		t.Fatalf("providerless refresh = %q, %v", cwd, err)
	}
}

func TestManagerCloseWhileOutputIsBlocked(t *testing.T) {
	conn := newFakeConnection()
	m := NewManager()
	_ = m.Register("local", func(store.Profile) Connector {
		return fakeConnector{conn: conn}
	})
	info, err := m.Open(context.Background(), store.Profile{Protocol: "local"}, ConnectOptions{}, Hooks{})
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- m.CloseAndWait(info.ID) }()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("Close did not release the read loop")
	}
}
