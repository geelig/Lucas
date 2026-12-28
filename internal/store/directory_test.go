package store

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func testStoreHome(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	return home
}

func TestMigrateToCopiesEncryptedStoreAndPreservesSource(t *testing.T) {
	home := testStoreHome(t)
	source := filepath.Join(home, "Library", "Application Support", "Lucas 2")
	s, err := NewAt(source, filepath.Join(home, "missing.json"))
	if err != nil {
		t.Fatal(err)
	}
	profile := Profile{ID: "server", Name: "Server", Protocol: "ssh", Host: "example.test", Password: "secret", Passphrase: "phrase"}
	if err := s.SaveProfile(profile); err != nil {
		t.Fatal(err)
	}
	recordings := filepath.Join(source, "recordings")
	if err := os.MkdirAll(recordings, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(recordings, "sample.log"), []byte("sample"), 0o600); err != nil {
		t.Fatal(err)
	}
	before, err := os.ReadFile(filepath.Join(source, profilesFileName))
	if err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(home, "new-location")
	if err := s.MigrateTo(target); err != nil {
		t.Fatal(err)
	}
	if got := s.Directory(); got != target {
		t.Fatalf("directory = %q", got)
	}
	after, err := os.ReadFile(filepath.Join(source, profilesFileName))
	if err != nil {
		t.Fatal(err)
	}
	if string(before) != string(after) {
		t.Fatal("source changed during migration")
	}
	if _, err := os.Stat(filepath.Join(target, "recordings", "sample.log")); err != nil {
		t.Fatal(err)
	}
	reopened, err := NewAt(target)
	if err != nil {
		t.Fatal(err)
	}
	got, ok := reopened.Profile(profile.ID)
	if !ok || got.Password != "secret" || got.Passphrase != "phrase" {
		t.Fatal("encrypted credentials did not migrate")
	}
	defaulted, err := New()
	if err != nil {
		t.Fatal(err)
	}
	if defaulted.Directory() != target {
		t.Fatalf("remembered directory = %q", defaulted.Directory())
	}
	conflict := filepath.Join(home, "conflict")
	if err := os.MkdirAll(conflict, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(conflict, "keep.txt"), []byte("keep"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := s.MigrateTo(conflict); err == nil {
		t.Fatal("non-empty destination was accepted")
	}
	content, err := os.ReadFile(filepath.Join(conflict, "keep.txt"))
	if err != nil {
		t.Fatal(err)
	}
	if string(content) != "keep" {
		t.Fatal("destination was overwritten")
	}
}

func TestDefaultStoreDirectoryAtMigratesLegacy(t *testing.T) {
	home := t.TempDir()
	legacy := filepath.Join(home, "Library", "Application Support", "Lucas 2")
	if err := os.MkdirAll(legacy, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(legacy, "profiles.json"), []byte(`{"groups":[],"profiles":[],"groupOrder":[]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(legacy, "credentials.key"), []byte("legacy-key"), 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := defaultStoreDirectoryAt(home)
	if err != nil {
		t.Fatal(err)
	}
	want := filepath.Join(home, "Library", "Application Support", "Lucas")
	if got != want {
		t.Fatalf("directory = %q, want %q", got, want)
	}
	data, err := os.ReadFile(filepath.Join(want, "credentials.key"))
	if err != nil || string(data) != "legacy-key" {
		t.Fatalf("legacy key was not preserved: %q, %v", data, err)
	}
}

func TestDefaultStoreDirectoryAtLegacyMigrationFailureIsAtomicAndRetryable(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("a regular file at the recordings path does not fail ReadDir on Windows")
	}
	home := testStoreHome(t)
	legacy := filepath.Join(home, "Library", "Application Support", "Lucas 2")
	legacyStore, err := NewAt(legacy, filepath.Join(home, "missing.json"))
	if err != nil {
		t.Fatal(err)
	}
	profile := Profile{ID: "server", Name: "Server", Protocol: "ssh", Host: "example.test", Password: "secret", Passphrase: "phrase"}
	if err := legacyStore.SaveProfile(profile); err != nil {
		t.Fatal(err)
	}
	// A non-directory recordings path fails after profiles and credentials have
	// been copied, reproducing the old partially published migration.
	recordingsBlocker := filepath.Join(legacy, "recordings")
	if err := os.WriteFile(recordingsBlocker, []byte("preserve-source"), 0o600); err != nil {
		t.Fatal(err)
	}
	base := canonicalStoreDirectory(home)
	if _, err := New(); err == nil {
		t.Fatal("expected legacy migration to fail")
	}
	if _, err := os.Stat(base); !os.IsNotExist(err) {
		t.Fatalf("failed migration published destination: %v", err)
	}
	stages, err := filepath.Glob(filepath.Join(filepath.Dir(base), ".lucasterm-legacy-migrate-*"))
	if err != nil {
		t.Fatal(err)
	}
	if len(stages) != 0 {
		t.Fatalf("failed migration left staging directories: %v", stages)
	}
	if raw, err := os.ReadFile(recordingsBlocker); err != nil || string(raw) != "preserve-source" {
		t.Fatalf("legacy source changed after failure: %q, %v", raw, err)
	}

	if err := os.Remove(recordingsBlocker); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(recordingsBlocker, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(recordingsBlocker, "sample.log"), []byte("sample"), 0o600); err != nil {
		t.Fatal(err)
	}
	s, err := New()
	if err != nil {
		t.Fatalf("retry failed: %v", err)
	}
	if s.Directory() != base {
		t.Fatalf("directory = %q, want %q", s.Directory(), base)
	}
	got, ok := s.Profile(profile.ID)
	if !ok || got.Password != "secret" || got.Passphrase != "phrase" {
		t.Fatal("retry did not restore encrypted credentials")
	}
	for _, name := range []string{profilesFileName, credentialsFileName, keyFileName} {
		source, err := os.ReadFile(filepath.Join(legacy, name))
		if err != nil {
			t.Fatal(err)
		}
		destination, err := os.ReadFile(filepath.Join(base, name))
		if err != nil {
			t.Fatal(err)
		}
		if string(source) != string(destination) {
			t.Errorf("%s differs from legacy source", name)
		}
		info, err := os.Stat(filepath.Join(base, name))
		if err != nil {
			t.Fatal(err)
		}
		if info.Mode().Perm() != 0o600 {
			t.Errorf("%s mode = %o, want 600", name, info.Mode().Perm())
		}
	}
	for _, dir := range []string{base, filepath.Join(base, "recordings")} {
		info, err := os.Stat(dir)
		if err != nil {
			t.Fatal(err)
		}
		if info.Mode().Perm() != 0o700 {
			t.Errorf("%s mode = %o, want 700", dir, info.Mode().Perm())
		}
	}
	if raw, err := os.ReadFile(filepath.Join(base, "recordings", "sample.log")); err != nil || string(raw) != "sample" {
		t.Fatalf("recording was not migrated: %q, %v", raw, err)
	}
}

func TestDefaultStoreDirectoryAtLegacyMigrationPreservesNonEmptyDestination(t *testing.T) {
	home := testStoreHome(t)
	legacy := filepath.Join(home, "Library", "Application Support", "Lucas 2")
	if err := os.MkdirAll(legacy, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(legacy, profilesFileName), []byte("legacy"), 0o600); err != nil {
		t.Fatal(err)
	}
	base := canonicalStoreDirectory(home)
	if err := os.MkdirAll(base, 0o700); err != nil {
		t.Fatal(err)
	}
	keep := filepath.Join(base, "keep.txt")
	if err := os.WriteFile(keep, []byte("keep"), 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := defaultStoreDirectoryAt(home)
	if err != nil {
		t.Fatal(err)
	}
	if got != base {
		t.Fatalf("directory = %q, want %q", got, base)
	}
	if raw, err := os.ReadFile(keep); err != nil || string(raw) != "keep" {
		t.Fatalf("existing destination changed: %q, %v", raw, err)
	}
	if _, err := os.Stat(filepath.Join(base, profilesFileName)); !os.IsNotExist(err) {
		t.Fatalf("legacy data was merged into destination: %v", err)
	}
}

func TestMigrateToRepeatedRemembersLatestDirectory(t *testing.T) {
	home := testStoreHome(t)
	s, err := New()
	if err != nil {
		t.Fatal(err)
	}
	base := s.Directory()
	first, second := filepath.Join(home, "first"), filepath.Join(home, "second")
	for _, target := range []string{first, second} {
		if err := s.MigrateTo(target); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.SaveProfile(Profile{ID: "latest", Name: "Latest", Protocol: "ssh", Password: "latest-secret"}); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(base, locationFileName))
	if err != nil || string(raw) != second {
		t.Errorf("canonical location = %q, %v; want %q", raw, err, second)
	}
	for _, custom := range []string{first, second} {
		if _, err := os.Stat(filepath.Join(custom, locationFileName)); !os.IsNotExist(err) {
			t.Errorf("custom directory contains location file: %s, %v", custom, err)
		}
	}
	reopened, err := New()
	if err != nil {
		t.Fatal(err)
	}
	if reopened.Directory() != second {
		t.Errorf("reopened directory = %q, want %q", reopened.Directory(), second)
	}
	if p, ok := reopened.Profile("latest"); !ok || p.Password != "latest-secret" {
		t.Error("latest profile and credentials were not reopened")
	}
}

func TestMigrateToLegacyCustomRecordsCanonicalLocation(t *testing.T) {
	home := testStoreHome(t)
	source := filepath.Join(home, "legacy-custom")
	if _, err := NewAt(source, filepath.Join(home, "missing.json")); err != nil {
		t.Fatal(err)
	}
	legacyLocation := filepath.Join(home, "Library", "Application Support", "Lucas 2", locationFileName)
	if err := os.MkdirAll(filepath.Dir(legacyLocation), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(legacyLocation, []byte(source), 0o600); err != nil {
		t.Fatal(err)
	}
	s, err := New()
	if err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(home, "target")
	if err := s.MigrateTo(target); err != nil {
		t.Fatal(err)
	}
	base := filepath.Join(home, "Library", "Application Support", "Lucas")
	if raw, err := os.ReadFile(filepath.Join(base, locationFileName)); err != nil || string(raw) != target {
		t.Errorf("canonical location = %q, %v; want %q", raw, err, target)
	}
	if raw, err := os.ReadFile(legacyLocation); err != nil || string(raw) != source {
		t.Errorf("legacy pointer changed: %q, %v", raw, err)
	}
	if _, err := os.Stat(filepath.Join(source, locationFileName)); !os.IsNotExist(err) {
		t.Errorf("location was written into legacy custom directory: %v", err)
	}
	reopened, err := New()
	if err != nil {
		t.Fatal(err)
	}
	if reopened.Directory() != target {
		t.Errorf("reopened directory = %q, want %q", reopened.Directory(), target)
	}
}

func TestMigrateToLocationFailureKeepsDirectory(t *testing.T) {
	home := testStoreHome(t)
	s, err := New()
	if err != nil {
		t.Fatal(err)
	}
	base := s.Directory()
	first := filepath.Join(home, "first")
	if err := s.MigrateTo(first); err != nil {
		t.Fatal(err)
	}
	location := filepath.Join(base, locationFileName)
	if err := os.Remove(location); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(location, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := s.MigrateTo(filepath.Join(home, "second")); err == nil {
		t.Fatal("expected location write failure")
	}
	if s.Directory() != first {
		t.Errorf("failed migration changed active directory to %q", s.Directory())
	}
	if err := os.Remove(location); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(location, []byte(first), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveProfile(Profile{ID: "after-failure", Protocol: "local"}); err != nil {
		t.Fatal(err)
	}
	reopened, err := New()
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := reopened.Profile("after-failure"); !ok {
		t.Error("save after failed migration did not use original directory")
	}
}
