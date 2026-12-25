package session

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"sync"
	"testing"
	"time"

	"lucasterm/internal/store"
)

func openFakeManagerSession(t *testing.T, hooks Hooks) (*Manager, *fakeConnection, Info) {
	t.Helper()
	conn := newFakeConnection()
	manager := NewManager()
	if err := manager.Register("local", func(store.Profile) Connector {
		return fakeConnector{conn: conn}
	}); err != nil {
		t.Fatal(err)
	}
	info, err := manager.Open(context.Background(), store.Profile{Protocol: "local"}, ConnectOptions{}, hooks)
	if err != nil {
		t.Fatal(err)
	}
	return manager, conn, info
}

func waitManagedSessionDone(t *testing.T, manager *Manager, id string) {
	t.Helper()
	manager.mu.RLock()
	entry := manager.sessions[id]
	manager.mu.RUnlock()
	if entry == nil {
		t.Fatal("session was removed before its cleanup completed")
	}
	select {
	case <-entry.done:
	case <-time.After(2 * time.Second):
		t.Fatal("session cleanup did not complete")
	}
}

func TestManagerDataAndSequenceHooksCanCloseSession(t *testing.T) {
	for _, kind := range []string{"data", "sequence"} {
		t.Run(kind, func(t *testing.T) {
			var manager *Manager
			closeResult := make(chan error, 1)
			hookReturned := make(chan struct{})
			callback := func(id string) {
				closeResult <- manager.Close(id)
				close(hookReturned)
			}
			hooks := Hooks{}
			if kind == "data" {
				hooks.Data = func(id string, _ []byte) { callback(id) }
			} else {
				hooks.Sequence = func(id string, _ uint64, _ []byte) { callback(id) }
			}

			manager, conn, info := openFakeManagerSession(t, hooks)
			t.Cleanup(func() { _ = conn.Close() })
			if _, err := conn.writes.Write([]byte("x")); err != nil {
				t.Fatal(err)
			}
			select {
			case err := <-closeResult:
				if err != nil {
					t.Fatal(err)
				}
			case <-time.After(2 * time.Second):
				t.Fatal("hook deadlocked while closing its own session")
			}
			select {
			case <-hookReturned:
			case <-time.After(2 * time.Second):
				t.Fatal("hook did not return after Close")
			}
			waitManagedSessionDone(t, manager, info.ID)
			output, err := manager.Output(info.ID)
			if err != nil || string(output) != "x" {
				t.Fatalf("output = %q, err = %v", output, err)
			}
		})
	}
}

func TestManagerClosingHookCanReenterManager(t *testing.T) {
	callbackDone := make(chan error, 1)
	var manager *Manager
	hooks := Hooks{State: func(id, state, _ string) {
		if state != StateClosing {
			return
		}
		items := manager.List()
		if len(items) != 1 || items[0].State != StateClosing {
			callbackDone <- errors.New("closing hook observed an invalid session list")
			return
		}
		_, err := manager.Output(id)
		callbackDone <- err
	}}
	manager, _, info := openFakeManagerSession(t, hooks)
	closeResult := make(chan error, 1)
	go func() { closeResult <- manager.CloseAndWait(info.ID) }()
	select {
	case err := <-callbackDone:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("closing hook deadlocked on Manager lock")
	}
	select {
	case err := <-closeResult:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("Close did not finish after the reentrant hook")
	}
}

func TestManagerInitialAndFinalStateHooksCanCloseSession(t *testing.T) {
	t.Run("initial", func(t *testing.T) {
		conn := newFakeConnection()
		manager := NewManager()
		_ = manager.Register("local", func(store.Profile) Connector { return fakeConnector{conn: conn} })
		closeResult := make(chan error, 1)
		type openOutcome struct {
			info Info
			err  error
		}
		openResult := make(chan openOutcome, 1)
		go func() {
			info, err := manager.Open(context.Background(), store.Profile{Protocol: "local"}, ConnectOptions{}, Hooks{
				State: func(id, state, _ string) {
					if state == StateConnected {
						closeResult <- manager.Close(id)
					}
				},
			})
			openResult <- openOutcome{info: info, err: err}
		}()
		var outcome openOutcome
		select {
		case outcome = <-openResult:
		case <-time.After(2 * time.Second):
			t.Fatal("connected hook deadlocked before readLoop started")
		}
		if outcome.err != nil {
			t.Fatal(outcome.err)
		}
		if err := <-closeResult; err != nil {
			t.Fatal(err)
		}
		waitManagedSessionDone(t, manager, outcome.info.ID)
	})

	t.Run("final", func(t *testing.T) {
		closeResult := make(chan error, 1)
		var manager *Manager
		hooks := Hooks{State: func(id, state, _ string) {
			if state == StateClosed {
				closeResult <- manager.Close(id)
			}
		}}
		manager, conn, info := openFakeManagerSession(t, hooks)
		if err := conn.writes.Close(); err != nil {
			t.Fatal(err)
		}
		select {
		case err := <-closeResult:
			if err != nil {
				t.Fatal(err)
			}
		case <-time.After(2 * time.Second):
			t.Fatal("final state hook deadlocked in Close")
		}
		waitManagedSessionDone(t, manager, info.ID)
	})
}

func TestManagerClosePreservesErrorAndAllowsForget(t *testing.T) {
	manager, conn, info := openFakeManagerSession(t, Hooks{})
	if err := conn.writes.CloseWithError(errors.New("read failed")); err != nil {
		t.Fatal(err)
	}
	waitManagedSessionDone(t, manager, info.ID)
	items := manager.List()
	if len(items) != 1 || items[0].State != StateError {
		t.Fatalf("state before Close = %+v", items)
	}
	if err := manager.CloseAndWait(info.ID); err != nil {
		t.Fatal(err)
	}
	if items = manager.List(); len(items) != 1 || items[0].State != StateError {
		t.Fatalf("Close changed error state: %+v", items)
	}
	manager.Forget(info.ID)
	if items = manager.List(); len(items) != 0 {
		t.Fatalf("errored session was not forgotten: %+v", items)
	}
}

func TestManagerSetRecordingLosingCloseRaceClosesFile(t *testing.T) {
	manager, _, info := openFakeManagerSession(t, Hooks{})
	originalOpen := openRecordingFile
	started := make(chan struct{})
	release := make(chan struct{})
	var opened *os.File
	openRecordingFile = func(name string) (*os.File, error) {
		close(started)
		<-release
		file, err := originalOpen(name)
		opened = file
		return file, err
	}
	t.Cleanup(func() {
		openRecordingFile = originalOpen
		if opened != nil {
			_ = opened.Close()
		}
	})

	result := make(chan error, 1)
	go func() {
		result <- manager.SetRecording(info.ID, filepath.Join(t.TempDir(), "recording.log"))
	}()
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("recording open did not start")
	}
	if err := manager.CloseAndWait(info.ID); err != nil {
		t.Fatal(err)
	}
	close(release)
	select {
	case err := <-result:
		if err == nil {
			t.Fatal("SetRecording succeeded on a closed session")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("SetRecording did not finish")
	}
	if opened == nil {
		t.Fatal("test did not open a recording file")
	}
	if _, err := opened.Write([]byte("must fail")); err == nil {
		t.Fatal("recording file remained open after losing the Close race")
	}
	items := manager.List()
	if len(items) != 1 || items[0].Recording || items[0].RecordingPath != "" {
		t.Fatalf("closed session retained recording state: %+v", items)
	}
}

func TestManagerCloseAndWaitWaitsForTailHooks(t *testing.T) {
	var manager *Manager
	dataStarted := make(chan struct{})
	releaseData := make(chan struct{})
	closing := make(chan struct{})
	finalStarted := make(chan struct{})
	releaseFinal := make(chan struct{})
	finalReturned := make(chan struct{})
	hookError := make(chan error, 1)

	var mu sync.Mutex
	events := make([]string, 0, 5)
	recordEvent := func(event string) {
		mu.Lock()
		events = append(events, event)
		mu.Unlock()
	}
	hooks := Hooks{
		Data: func(id string, _ []byte) {
			recordEvent("data:start")
			close(dataStarted)
			<-releaseData
			hookError <- manager.Close(id)
			recordEvent("data:end")
		},
		State: func(_ string, state string, _ string) {
			switch state {
			case StateClosing:
				recordEvent("closing")
				close(closing)
			case StateClosed:
				recordEvent("final:start")
				close(finalStarted)
				<-releaseFinal
				recordEvent("final:end")
				close(finalReturned)
			}
		},
	}
	manager, conn, info := openFakeManagerSession(t, hooks)
	if _, err := conn.writes.Write([]byte("tail")); err != nil {
		t.Fatal(err)
	}
	select {
	case <-dataStarted:
	case <-time.After(2 * time.Second):
		t.Fatal("tail Data hook did not start")
	}
	closeResult := make(chan error, 1)
	go func() { closeResult <- manager.CloseAndWait(info.ID) }()
	select {
	case <-closing:
	case <-time.After(2 * time.Second):
		t.Fatal("closing hook did not run")
	}
	select {
	case err := <-closeResult:
		t.Fatalf("CloseAndWait returned during Data hook: %v", err)
	case <-time.After(50 * time.Millisecond):
	}

	close(releaseData)
	select {
	case <-finalStarted:
	case <-time.After(2 * time.Second):
		t.Fatal("final State hook did not start")
	}
	manager.Forget(info.ID)
	if items := manager.List(); len(items) != 1 {
		t.Fatalf("Forget removed the session before its final hook: %+v", items)
	}
	select {
	case err := <-closeResult:
		t.Fatalf("CloseAndWait returned during final State hook: %v", err)
	case <-time.After(50 * time.Millisecond):
	}

	close(releaseFinal)
	select {
	case err := <-closeResult:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("CloseAndWait did not return after final State hook")
	}
	if err := <-hookError; err != nil {
		t.Fatal(err)
	}
	select {
	case <-finalReturned:
	default:
		t.Fatal("CloseAndWait returned before final State hook completed")
	}
	mu.Lock()
	gotEvents := append([]string(nil), events...)
	mu.Unlock()
	wantEvents := []string{"data:start", "closing", "data:end", "final:start", "final:end"}
	if !reflect.DeepEqual(gotEvents, wantEvents) {
		t.Fatalf("event order = %v, want %v", gotEvents, wantEvents)
	}
	manager.Forget(info.ID)
	if items := manager.List(); len(items) != 0 {
		t.Fatalf("session was not forgotten after CloseAndWait: %+v", items)
	}
}
