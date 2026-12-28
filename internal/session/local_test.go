package session

import (
	"bytes"
	"context"
	"errors"
	"io"
	"runtime"
	"testing"
	"time"

	"lucasterm/internal/store"
)

func TestLocalConnectorShellAndResize(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Unix PTY required")
	}
	conn, fs, err := NewLocalConnector(store.Profile{Shell: "/bin/sh", Directory: t.TempDir()}).Connect(
		context.Background(), ConnectOptions{Cols: 90, Rows: 30}, Hooks{},
	)
	if err != nil {
		t.Fatal(err)
	}
	if fs == nil {
		t.Fatal("local sessions must expose a file system")
	}
	if err := conn.Resize(100, 35); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Write([]byte("printf 'lucasterm-local-ok\\n'; exit\n")); err != nil {
		t.Fatal(err)
	}
	output := make(chan []byte, 1)
	go func() {
		var data []byte
		buf := make([]byte, 256)
		// PTY input echo contains the marker as part of the printf command.
		// Wait for the marker on its own output line before expecting exit.
		for !bytes.Contains(data, []byte("\nlucasterm-local-ok\r\n")) {
			n, err := conn.Read(buf)
			data = append(data, buf[:n]...)
			if err != nil {
				break
			}
		}
		output <- data
	}()
	select {
	case data := <-output:
		if !bytes.Contains(data, []byte("lucasterm-local-ok")) {
			t.Fatalf("output = %q", data)
		}
	case <-time.After(5 * time.Second):
		_ = conn.Close()
		t.Fatal("timed out reading local shell")
	}
	// Exercise the lifecycle the application actually uses: close the terminal,
	// then wait for process reaping. A deliberate SIGHUP is a valid exit here.
	_ = conn.Close()
	waited := make(chan error, 1)
	go func() { waited <- conn.Wait() }()
	select {
	case <-waited:
	case <-time.After(5 * time.Second):
		t.Fatal("local shell was not reaped after close")
	}
	_ = conn.Close()
}

// A shell that exits on its own must surface io.EOF from Read on every Unix
// platform. Linux PTY masters return EIO after the slave side closes; the
// connector must normalize it so the manager reports closed, not error.
func TestLocalConnectorReadAfterShellExitIsEOF(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Unix PTY required")
	}
	conn, _, err := NewLocalConnector(store.Profile{Shell: "/bin/sh", Directory: t.TempDir()}).Connect(
		context.Background(), ConnectOptions{}, Hooks{},
	)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if _, err := conn.Write([]byte("exit\n")); err != nil {
		t.Fatal(err)
	}
	buf := make([]byte, 256)
	deadline := time.Now().Add(5 * time.Second)
	for {
		_, err := conn.Read(buf)
		if err != nil {
			if !errors.Is(err, io.EOF) {
				t.Fatalf("read after shell exit = %v, want io.EOF", err)
			}
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("shell did not exit within 5s")
		}
	}
}
