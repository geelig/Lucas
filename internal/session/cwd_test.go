package session

import (
	"reflect"
	"testing"
)

func TestCWDTracker(t *testing.T) {
	var tracker cwdTracker
	if got := tracker.write([]byte("cd /tmp && printf ok\r"), "/home/me", "/home/me"); !reflect.DeepEqual(got, []string{"/tmp"}) {
		t.Fatalf("absolute: %v", got)
	}
	if got := tracker.write([]byte("cd ..\r"), "/tmp", "/home/me"); !reflect.DeepEqual(got, []string{"/"}) {
		t.Fatalf("parent: %v", got)
	}
	if got := tracker.write([]byte("cd 'my folder'\r"), "/tmp", "/home/me"); !reflect.DeepEqual(got, []string{"/tmp/my folder"}) {
		t.Fatalf("quoted: %v", got)
	}
	if got := tracker.write([]byte("cd\r"), "/tmp", "/home/me"); !reflect.DeepEqual(got, []string{"/home/me"}) {
		t.Fatalf("home: %v", got)
	}
	if got := tracker.write([]byte("cd /var"), "/tmp", "/home/me"); len(got) != 0 {
		t.Fatalf("partial command executed: %v", got)
	}
	if got := tracker.write([]byte("\r"), "/tmp", "/home/me"); !reflect.DeepEqual(got, []string{"/var"}) {
		t.Fatalf("split packet: %v", got)
	}
}

func TestCWDTrackerFollowsShellDirectorySequence(t *testing.T) {
	var tracker cwdTracker
	cwd := "/root"
	for _, input := range []string{"cd /app/\r", "cd www/html/trace\r", "cd css/\r"} {
		changes := tracker.write([]byte(input), cwd, "/root")
		if len(changes) != 1 {
			t.Fatalf("%q changes = %v", input, changes)
		}
		cwd = changes[0]
	}
	if cwd != "/app/www/html/trace/css" {
		t.Fatalf("cwd = %q", cwd)
	}
}

func TestCWDTrackerHandlesReadlineEditing(t *testing.T) {
	var tracker cwdTracker
	if got := tracker.write([]byte("cd /bad\x15cd /app\r"), "/root", "/root"); !reflect.DeepEqual(got, []string{"/app"}) {
		t.Fatalf("Ctrl+U replacement = %v", got)
	}
	if got := tracker.write([]byte("cd /var\x1b[D\x1b[D\x7f\r"), "/app", "/root"); !reflect.DeepEqual(got, []string{"/ar"}) {
		t.Fatalf("cursor editing = %v", got)
	}
	if got := tracker.write([]byte("\x1b[A\rcd css/\r"), "/app/www/html/trace", "/root"); !reflect.DeepEqual(got, []string{"/app/www/html/trace/css"}) {
		t.Fatalf("ANSI history sequence poisoned the next command: %v", got)
	}
}
