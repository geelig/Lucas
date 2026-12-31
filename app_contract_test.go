package main

import (
	"context"
	"errors"
	"io"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"lucasterm/internal/session"
	"lucasterm/internal/store"
)

func TestAppMissingProfileContract(t *testing.T) {
	dir := t.TempDir()
	st, err := store.NewAt(dir, filepath.Join(dir, "missing.json"))
	if err != nil {
		t.Fatal(err)
	}
	a := &App{ctx: context.Background(), store: st, sessions: session.NewManager()}
	for _, operation := range []struct {
		name string
		run  func() (session.Info, error)
		want string
	}{
		{"open", func() (session.Info, error) { return a.OpenSession("missing", 80, 24) }, "连接配置不存在或已删除"},
		{"clone", func() (session.Info, error) { return a.CloneSession("missing", 80, 24) }, "会话不存在或已删除"},
		{"detect", func() (session.Info, error) { return a.DetectProfileOperatingSystem("missing") }, "连接配置不存在或已删除"},
	} {
		t.Run(operation.name, func(t *testing.T) {
			info, err := operation.run()
			if err == nil || err.Error() != operation.want {
				t.Fatalf("missing profile error = %v", err)
			}
			if info != (session.Info{}) || len(a.sessions.List()) != 0 {
				t.Fatalf("missing profile created a session: %+v", info)
			}
		})
	}
}

// Follow the existing session package's pipe-backed fake connector pattern:
// no shell, network, native runtime or real per-user store is involved.
type appProbeConnection struct {
	reader    *io.PipeReader
	writer    *io.PipeWriter
	ctx       context.Context
	os        string
	closeErr  error
	closeOnce sync.Once
	closed    chan error
	waited    chan error
}

func (c *appProbeConnection) Read(p []byte) (int, error)  { return c.reader.Read(p) }
func (c *appProbeConnection) Write(p []byte) (int, error) { return len(p), nil }
func (c *appProbeConnection) Resize(int, int) error       { return nil }
func (c *appProbeConnection) OperatingSystem() string     { return c.os }
func (c *appProbeConnection) Close() error {
	c.closeOnce.Do(func() {
		c.closed <- c.ctx.Err()
		_ = c.writer.Close()
		_ = c.reader.Close()
	})
	return c.closeErr
}
func (c *appProbeConnection) Wait() error {
	c.waited <- c.ctx.Err()
	return nil
}

type appProbeConnector struct {
	connection *appProbeConnection
	connectErr error
	options    session.ConnectOptions
	probeHooks session.Hooks
	started    chan struct{}
	release    chan struct{}
}

func (c *appProbeConnector) Connect(ctx context.Context, options session.ConnectOptions, hooks session.Hooks) (session.Connection, session.FileSystem, error) {
	c.connection.ctx = ctx
	c.options = options
	c.probeHooks = hooks
	if c.started != nil {
		close(c.started)
	}
	if c.release != nil {
		select {
		case <-c.release:
		case <-ctx.Done():
			return nil, nil, ctx.Err()
		}
	}
	return c.connection, nil, c.connectErr
}

func waitAppProbeEvent(t *testing.T, events <-chan error, label string) error {
	t.Helper()
	select {
	case err := <-events:
		return err
	case <-time.After(time.Second):
		t.Fatalf("timed out waiting for %s", label)
		return nil
	}
}

func TestAppProbeCleanupAndErrorContract(t *testing.T) {
	connectErr := errors.New("probe connect failure")
	closeErr := errors.New("probe close failure")
	for _, tc := range []struct {
		name       string
		os         string
		connectErr error
		closeErr   error
		wantErr    error
		wantText   string
	}{
		{name: "success", os: "linux"},
		{name: "unknown OS", wantText: "无法识别操作系统"},
		{name: "connect failure", connectErr: connectErr, wantErr: connectErr},
		{name: "close failure after success", os: "linux", closeErr: closeErr, wantErr: closeErr},
		{name: "unknown OS wins over close failure", closeErr: closeErr, wantText: "无法识别操作系统"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			st, err := store.NewAt(dir, filepath.Join(dir, "missing.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err := st.SaveProfile(store.Profile{ID: "probe", Name: "Probe", Protocol: "ssh", Host: "unused.test"}); err != nil {
				t.Fatal(err)
			}
			reader, writer := io.Pipe()
			conn := &appProbeConnection{reader: reader, writer: writer, os: tc.os, closeErr: tc.closeErr, closed: make(chan error, 1), waited: make(chan error, 1)}
			connector := &appProbeConnector{connection: conn, connectErr: tc.connectErr}
			manager := session.NewManager()
			if err := manager.Register("ssh", func(store.Profile) session.Connector { return connector }); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = writer.Close(); _ = reader.Close() })
			a := &App{ctx: context.Background(), store: st, sessions: manager}
			type result struct {
				info session.Info
				err  error
			}
			finished := make(chan result, 1)
			go func() {
				info, err := a.DetectProfileOperatingSystem("probe")
				finished <- result{info: info, err: err}
			}()
			var got result
			select {
			case got = <-finished:
			case <-time.After(2 * time.Second):
				_ = writer.Close()
				_ = reader.Close()
				select {
				case <-finished:
				case <-time.After(time.Second):
					t.Fatal("probe did not stop after closing the fake connection")
				}
				t.Fatal("probe exceeded its test deadline")
			}
			if tc.wantText != "" {
				if got.err == nil || got.err.Error() != tc.wantText {
					t.Fatalf("error = %v, want %q", got.err, tc.wantText)
				}
			} else if got.err != tc.wantErr {
				t.Fatalf("error identity = %v, want %v", got.err, tc.wantErr)
			}
			if closeContextErr := waitAppProbeEvent(t, conn.closed, "connection Close"); closeContextErr != nil {
				t.Fatalf("connection was closed after probe context cancellation: %v", closeContextErr)
			}
			if conn.ctx.Err() != context.Canceled {
				t.Fatalf("probe context was not canceled: %v", conn.ctx.Err())
			}
			deadline, ok := conn.ctx.Deadline()
			if !ok || time.Until(deadline) <= 5*time.Second || time.Until(deadline) > 8*time.Second {
				t.Fatalf("probe deadline = %v, present = %v", deadline, ok)
			}
			if connector.options != (session.ConnectOptions{Cols: 80, Rows: 24}) {
				t.Fatalf("probe options = %+v", connector.options)
			}
			h := connector.probeHooks
			if h.Data != nil || h.Sequence != nil || h.State != nil || h.Transfer != nil || h.Prompt != nil || h.HostKey != nil || h.HostKeyChanged != nil || h.Cwd != nil {
				t.Fatal("probe received a terminal event hook")
			}
			items := manager.List()
			if tc.connectErr != nil {
				if got.info != (session.Info{}) || len(items) != 0 {
					t.Fatalf("failed connection registered a session: %+v", items)
				}
			} else {
				if waitContextErr := waitAppProbeEvent(t, conn.waited, "connection Wait"); waitContextErr != nil {
					t.Fatalf("connection Wait followed context cancellation: %v", waitContextErr)
				}
				if got.info.ID == "" || len(items) != 0 {
					t.Fatalf("probe session was not released: %+v", items)
				}
				profile, ok := st.Profile("probe")
				if !ok || profile.OS != tc.os {
					t.Fatalf("saved OS = %q, want %q", profile.OS, tc.os)
				}
			}
		})
	}
}

func TestAppProbeUpdatesOnlyCurrentProfileOS(t *testing.T) {
	dir := t.TempDir()
	st, err := store.NewAt(dir, filepath.Join(dir, "missing.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SaveProfile(store.Profile{ID: "probe", Name: "Before", Protocol: "ssh", Host: "before.test", Password: "old-password", Passphrase: "old-passphrase"}); err != nil {
		t.Fatal(err)
	}
	reader, writer := io.Pipe()
	conn := &appProbeConnection{reader: reader, writer: writer, os: "linux", closed: make(chan error, 1), waited: make(chan error, 1)}
	connector := &appProbeConnector{connection: conn, started: make(chan struct{}), release: make(chan struct{})}
	manager := session.NewManager()
	if err := manager.Register("ssh", func(store.Profile) session.Connector { return connector }); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = writer.Close(); _ = reader.Close() })
	a := &App{ctx: context.Background(), store: st, sessions: manager}
	finished := make(chan error, 1)
	go func() {
		_, err := a.DetectProfileOperatingSystem("probe")
		finished <- err
	}()
	select {
	case <-connector.started:
	case <-time.After(time.Second):
		t.Fatal("probe did not start")
	}

	current, ok := st.Profile("probe")
	if !ok {
		t.Fatal("probe profile disappeared")
	}
	current.Name = "After"
	current.Host = "after.test"
	current.Password = "new-password"
	current.Passphrase = "new-passphrase"
	if err := st.SaveProfile(current); err != nil {
		t.Fatal(err)
	}
	if err := st.ClearCredentials("probe"); err != nil {
		t.Fatal(err)
	}
	close(connector.release)
	select {
	case err := <-finished:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("probe did not finish")
	}

	got, ok := st.Profile("probe")
	if !ok {
		t.Fatal("probe profile disappeared after detection")
	}
	if got.Name != "After" || got.Host != "after.test" || got.OS != "linux" {
		t.Fatalf("probe restored stale fields: %+v", got)
	}
	if got.Password != "" || got.Passphrase != "" {
		t.Fatal("probe restored cleared credentials")
	}
}
