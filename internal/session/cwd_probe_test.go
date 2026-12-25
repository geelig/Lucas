package session

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"

	"lucasterm/internal/store"
)

func TestParseCwdProbe(t *testing.T) {
	for input, want := range map[string]string{
		"/app/www/html\n":            "/app/www/html",
		"/\n":                        "/",
		"/tmp/gone (deleted)\n":      "/tmp/gone",
		"/app/with space/dir\n":      "/app/with space/dir",
	} {
		got, err := parseCwdProbe(input)
		if err != nil || got != want {
			t.Fatalf("%q = %q, %v; want %q", input, got, err, want)
		}
	}
	for _, input := range []string{"", "relative/path", "/a\n/b", "readlink: failed"} {
		if _, err := parseCwdProbe(input); err == nil {
			t.Fatalf("%q accepted", input)
		}
	}
}

// TestShellCwdCommandReadsProc runs the real probe program against this
// process's /proc entry (Linux CI); the cwd must equal os.Getwd exactly.
func TestShellCwdCommandReadsProc(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("/proc required")
	}
	want, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	command := strings.Replace(shellCwdCommand, "%d", strconv.Itoa(os.Getpid()), 1)
	output, err := exec.Command("/bin/sh", "-c", command).Output()
	if err != nil {
		t.Fatalf("probe failed: %v", err)
	}
	got, err := parseCwdProbe(string(output))
	if err != nil || got != want {
		t.Fatalf("probe = %q, %v; want %q", got, err, want)
	}
}

// TestProcCwdMatchesGetwd validates the darwin proc_pidinfo offsets.
func TestProcCwdMatchesGetwd(t *testing.T) {
	if runtime.GOOS != "darwin" {
		t.Skip("darwin required")
	}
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
	if runtime.GOOS != "darwin" {
		t.Skip("darwin kernel query required")
	}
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
