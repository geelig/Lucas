//go:build darwin

package session

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"lucasterm/internal/store"
)

// TestProcCwdMatchesGetwd validates the darwin proc_pidinfo offsets.
func TestProcCwdMatchesGetwd(t *testing.T) {
	want, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	got, err := procCwd(os.Getpid())
	if err != nil || got != want {
		t.Fatalf("procCwd = %q, %v; want %q", got, err, want)
	}
}

func TestLocalConnectionWorkingDirectoryFollowsChild(t *testing.T) {
	directory := t.TempDir()
	connector := NewLocalConnector(store.Profile{Shell: "/bin/sh", Directory: directory})
	conn, _, err := connector.Connect(context.Background(), ConnectOptions{Cols: 80, Rows: 24}, Hooks{})
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	local, ok := conn.(*localConnection)
	if !ok {
		t.Fatalf("connection type %T", conn)
	}
	got, err := local.WorkingDirectory(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	// t.TempDir may sit under a symlinked prefix (/var -> /private/var); the
	// kernel returns the resolved path, so compare resolved forms.
	want, err := filepath.EvalSymlinks(directory)
	if err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Fatalf("cwd = %q, want %q", got, want)
	}
}
