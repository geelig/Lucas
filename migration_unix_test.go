//go:build unix

package main

import (
	"bytes"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/sys/unix"
)

func TestMigrateWebKitDataAtRetriesInterruptedCopy(t *testing.T) {
	home := t.TempDir()
	source := filepath.Join(home, "Library", "WebKit", "com.lucas.independent", "WebsiteData", "Default", "one", "two", "LocalStorage")
	target := filepath.Join(home, "Library", "WebKit", "com.lucasterm.desktop", "WebsiteData", "Default", "one", "two", "LocalStorage")
	if err := os.MkdirAll(source, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(source, "a"), []byte("original"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("missing", filepath.Join(source, "z")); err != nil {
		t.Fatal(err)
	}

	if err := migrateWebKitDataAt(home); err == nil {
		t.Fatal("expected interrupted copy to fail")
	}
	if _, err := os.Lstat(target); !os.IsNotExist(err) {
		t.Fatalf("partial target was published: %v", err)
	}
	parentEntries, err := os.ReadDir(filepath.Dir(target))
	if err != nil {
		t.Fatal(err)
	}
	if len(parentEntries) != 0 {
		t.Fatalf("temporary migration files were not cleaned: %v", parentEntries)
	}
	if data, err := os.ReadFile(filepath.Join(source, "a")); err != nil || string(data) != "original" {
		t.Fatalf("source changed after failed copy: %q, %v", data, err)
	}

	if err := os.Remove(filepath.Join(source, "z")); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(source, "z"), []byte("recovered"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := migrateWebKitDataAt(home); err != nil {
		t.Fatalf("retry failed: %v", err)
	}
	for name, want := range map[string]string{"a": "original", "z": "recovered"} {
		if data, err := os.ReadFile(filepath.Join(target, name)); err != nil || string(data) != want {
			t.Errorf("retried target file %s = %q, %v; want %q", name, data, err, want)
		}
	}

	if err := os.WriteFile(filepath.Join(source, "a"), []byte("must-not-overwrite"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := migrateWebKitDataAt(home); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(filepath.Join(target, "a")); err != nil || string(data) != "original" {
		t.Fatalf("existing target was overwritten: %q, %v", data, err)
	}
}

func TestMigrateWebKitDataAtReturnsReadDirErrors(t *testing.T) {
	home := t.TempDir()
	if err := migrateWebKitDataAt(home); err != nil {
		t.Fatalf("missing legacy source should be a no-op: %v", err)
	}
	source := filepath.Join(home, "Library", "WebKit", "com.lucas.independent", "WebsiteData", "Default")
	if err := os.MkdirAll(filepath.Dir(source), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(source, []byte("not a directory"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := migrateWebKitDataAt(home); err == nil {
		t.Fatal("ReadDir error was swallowed")
	}
}

func TestMigrateLegacyWebKitDataLogsErrors(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	source := filepath.Join(home, "Library", "WebKit", "com.lucas.independent", "WebsiteData", "Default")
	if err := os.MkdirAll(filepath.Dir(source), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(source, []byte("not a directory"), 0o600); err != nil {
		t.Fatal(err)
	}
	var output bytes.Buffer
	previous := log.Writer()
	log.SetOutput(&output)
	defer log.SetOutput(previous)
	migrateLegacyWebKitData()
	if !strings.Contains(output.String(), "LucasTerm WebKit migration") {
		t.Fatalf("migration error was not logged: %q", output.String())
	}
}

func TestMigrateWebKitDataAtMovesLucasTerminalDataToLucasTerm(t *testing.T) {
	home := t.TempDir()
	source := filepath.Join(home, "Library", "WebKit", "com.lucas.terminal", "WebsiteData", "Default", "one", "two", "LocalStorage")
	target := filepath.Join(home, "Library", "WebKit", "com.lucasterm.desktop", "WebsiteData", "Default", "one", "two", "LocalStorage")
	if err := os.MkdirAll(source, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(source, "localstorage.sqlite3"), []byte("lucas-terminal-data"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := migrateWebKitDataAt(home); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(filepath.Join(target, "localstorage.sqlite3")); err != nil || string(data) != "lucas-terminal-data" {
		t.Fatalf("LucasTerminal WebKit data was not migrated: %q, %v", data, err)
	}
}

func TestCopyDirectoryExclusiveClosesInputsDuringWalk(t *testing.T) {
	root := t.TempDir()
	source := filepath.Join(root, "source")
	if err := os.Mkdir(source, 0o700); err != nil {
		t.Fatal(err)
	}
	const fileCount = 64
	for i := 0; i < fileCount; i++ {
		name := filepath.Join(source, fmt.Sprintf("%02d", i))
		if err := os.WriteFile(name, []byte(name), 0o600); err != nil {
			t.Fatal(err)
		}
	}

	openFiles, err := os.ReadDir("/dev/fd")
	if err != nil {
		t.Skipf("cannot count open file descriptors: %v", err)
	}
	var original unix.Rlimit
	if err := unix.Getrlimit(unix.RLIMIT_NOFILE, &original); err != nil {
		t.Fatal(err)
	}
	limit := uint64(len(openFiles) + 16)
	if original.Max < limit {
		t.Skipf("file descriptor hard limit %d is too low", original.Max)
	}
	limited := original
	limited.Cur = limit
	if err := unix.Setrlimit(unix.RLIMIT_NOFILE, &limited); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := unix.Setrlimit(unix.RLIMIT_NOFILE, &original); err != nil {
			t.Errorf("restore file descriptor limit: %v", err)
		}
	}()

	target := filepath.Join(root, "target")
	if err := copyDirectoryExclusive(source, target); err != nil {
		t.Fatalf("copy retained too many input descriptors: %v", err)
	}
	for i := 0; i < fileCount; i++ {
		name := fmt.Sprintf("%02d", i)
		data, err := os.ReadFile(filepath.Join(target, name))
		if err != nil || string(data) != filepath.Join(source, name) {
			t.Fatalf("copied file %s = %q, %v", name, data, err)
		}
	}
}
