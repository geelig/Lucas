package session

import (
	"bytes"
	"context"
	"os"
	"runtime"
	"strings"
	"testing"
	"time"

	"lucasterm/internal/store"
)

func TestLocalEnvironmentVimColors(t *testing.T) {
	original, had := os.LookupEnv("VIMINIT")
	_ = os.Unsetenv("VIMINIT")
	t.Cleanup(func() {
		if had {
			_ = os.Setenv("VIMINIT", original)
		} else {
			_ = os.Unsetenv("VIMINIT")
		}
	})

	find := func(env []string) []string {
		var found []string
		for _, entry := range env {
			if strings.HasPrefix(entry, "VIMINIT=") {
				found = append(found, entry)
			}
		}
		return found
	}

	enabled := find(localEnvironment(true))
	if len(enabled) != 1 || !strings.Contains(enabled[0], "syntax on") || !strings.Contains(enabled[0], ".vimrc") {
		t.Fatalf("enabled VIMINIT = %v", enabled)
	}
	if disabled := find(localEnvironment(false)); len(disabled) != 0 {
		t.Fatalf("disabled VIMINIT = %v", disabled)
	}
	t.Setenv("VIMINIT", "let g:custom=1")
	custom := find(localEnvironment(true))
	if len(custom) != 1 || custom[0] != "VIMINIT=let g:custom=1" {
		t.Fatalf("user VIMINIT must win: %v", custom)
	}
}

func TestLocalConnectorProvidesVimInit(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Unix PTY required")
	}
	conn, _, err := NewLocalConnector(store.Profile{Shell: "/bin/sh"}).Connect(
		context.Background(), ConnectOptions{Cols: 80, Rows: 24, VimColors: true}, Hooks{},
	)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if _, err := conn.Write([]byte("printf 'viminit:%s\\n' \"$VIMINIT\"; exit\n")); err != nil {
		t.Fatal(err)
	}
	var data []byte
	buf := make([]byte, 512)
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) && !bytes.Contains(data, []byte("viminit:if filereadable")) {
		n, readErr := conn.Read(buf)
		data = append(data, buf[:n]...)
		if readErr != nil {
			break
		}
	}
	if !bytes.Contains(data, []byte("syntax on")) {
		t.Fatalf("shell did not receive VIMINIT: %q", data)
	}
}
