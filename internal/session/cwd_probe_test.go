package session

import (
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"testing"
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

