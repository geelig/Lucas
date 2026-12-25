package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	appkit "lucasterm/internal/app"
	"lucasterm/internal/session"
	"lucasterm/internal/store"
)

func TestMigrateWebKitDataAtPreservesLocalStorage(t *testing.T) {
	home := t.TempDir()
	source := filepath.Join(home, "Library", "WebKit", "com.lucas.independent", "WebsiteData", "Default", "one", "two", "LocalStorage")
	if err := os.MkdirAll(source, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(source, "localstorage.sqlite3"), []byte("preferences"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := migrateWebKitDataAt(home); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(home, "Library", "WebKit", "com.lucasterm.desktop", "WebsiteData", "Default", "one", "two", "LocalStorage", "localstorage.sqlite3"))
	if err != nil || string(data) != "preferences" {
		t.Fatalf("migrated local storage = %q, %v", data, err)
	}
}

func TestDetectProfileOperatingSystemPersistsAndCloses(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Unix shell required")
	}
	dir := t.TempDir()
	st, err := store.NewAt(dir, filepath.Join(dir, "missing.json"))
	if err != nil {
		t.Fatal(err)
	}
	a := &App{ctx: context.Background(), store: st, sessions: session.NewManager()}
	a.prompts = appkit.NewPromptBroker(func(appkit.PromptRequest) {})
	a.registerConnectors()
	if err := a.SaveProfile(store.Profile{Name: "Local probe", Protocol: "local", Shell: "/bin/sh", Directory: dir}); err != nil {
		t.Fatal(err)
	}
	id := a.ListState().Profiles[0].ID
	info, err := a.DetectProfileOperatingSystem(id)
	if err != nil {
		t.Fatal(err)
	}
	if info.OS != runtime.GOOS {
		t.Fatalf("detected OS = %q, want %q", info.OS, runtime.GOOS)
	}
	profile, _ := st.Profile(id)
	if profile.OS != runtime.GOOS {
		t.Fatalf("saved OS = %q, want %q", profile.OS, runtime.GOOS)
	}
	if items := a.sessions.List(); len(items) != 0 {
		t.Fatalf("probe session was not released: %+v", items)
	}
	if _, err := a.sessions.Output(info.ID); err != session.ErrSessionNotFound {
		t.Fatalf("probe output error = %v, want %v", err, session.ErrSessionNotFound)
	}
}

func TestAppStateAndExportStayRedacted(t *testing.T) {
	dir := t.TempDir()
	st, err := store.NewAt(dir, filepath.Join(dir, "missing.json"))
	if err != nil {
		t.Fatal(err)
	}
	a := &App{store: st, sessions: session.NewManager()}
	a.prompts = appkit.NewPromptBroker(func(appkit.PromptRequest) {})
	a.registerConnectors()
	profile := store.Profile{Name: "Example", Protocol: "ssh", Host: "example.test", Password: "never-write-this", Passphrase: "nor-this"}
	if err := a.SaveProfile(profile); err != nil {
		t.Fatal(err)
	}
	state := a.ListState()
	if len(state.Profiles) != 1 || state.Profiles[0].Password != "" || state.Profiles[0].Passphrase != "" {
		t.Fatalf("state contains credentials: %+v", state.Profiles)
	}
	exported, err := a.ExportData()
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(exported, "never-write-this") || strings.Contains(exported, "nor-this") {
		t.Fatal("export contains a secret")
	}
	copy, err := a.DuplicateProfile(state.Profiles[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if copy.Password != "" || copy.Passphrase != "" {
		t.Fatal("duplicate response contains credentials")
	}
}

func TestHostKeyChangedPromptRequiresVerification(t *testing.T) {
	events := make(chan appkit.PromptRequest, 1)
	a := &App{prompts: appkit.NewPromptBroker(func(request appkit.PromptRequest) { events <- request })}
	result := make(chan bool, 1)
	go func() {
		accepted, err := a.hooks().HostKeyChanged("example.test:22355", "SHA256:test")
		if err != nil {
			t.Errorf("changed host key prompt: %v", err)
		}
		result <- accepted
	}()
	request := <-events
	if !request.Changed || request.Kind != "hostkey" || request.Fingerprint != "SHA256:test" {
		t.Fatalf("changed host key request = %+v", request)
	}
	if !strings.Contains(request.Message, "可信渠道") {
		t.Fatalf("changed host key warning = %q", request.Message)
	}
	if err := a.prompts.Answer(request.ID, "yes"); err != nil {
		t.Fatal(err)
	}
	if !(<-result) {
		t.Fatal("changed host key was not accepted after explicit confirmation")
	}
}

func TestExportDocumentToPreservesHistory(t *testing.T) {
	path := filepath.Join(t.TempDir(), "backup")
	document := "{\"app\":\"Lucas\",\"history\":[{\"command\":\"ls\"}]}"
	a := &App{}
	saved, err := a.ExportDocumentTo(path, document)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Ext(saved) != ".lucas" {
		t.Fatalf("saved path = %q", saved)
	}
	data, err := os.ReadFile(saved)
	if err != nil || string(data) != document {
		t.Fatalf("saved document = %q, %v", data, err)
	}
	if _, err := a.ExportDocumentTo(path, "not-json"); err == nil {
		t.Fatal("expected invalid JSON to be rejected")
	}
	if _, err := a.ExportDocumentTo(path, "{\"profiles\":[{\"password\":\"must-not-write\"}]}"); err == nil {
		t.Fatal("expected credential fields to be rejected")
	}
	data, err = os.ReadFile(saved)
	if err != nil || string(data) != document {
		t.Fatalf("rejected export changed the existing file: %q, %v", data, err)
	}
}

func TestExportFailurePreservesExistingBackup(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "backup.lucas")
	if err := os.WriteFile(path, []byte("old backup"), 0o600); err != nil {
		t.Fatal(err)
	}
	originalRename := replaceExportFile
	replaceExportFile = func(string, string) error { return errors.New("injected replace failure") }
	defer func() { replaceExportFile = originalRename }()
	if _, err := writeExportDocument(path, []byte("partial new backup")); err == nil {
		t.Fatal("expected export failure")
	}
	data, err := os.ReadFile(path)
	if err != nil || string(data) != "old backup" {
		t.Fatalf("existing backup changed: %q, %v", data, err)
	}
	leftovers, err := filepath.Glob(filepath.Join(dir, ".lucasterm-export-*"))
	if err != nil || len(leftovers) != 0 {
		t.Fatalf("temporary exports remain: %v, %v", leftovers, err)
	}
}

func TestImportSSHConfigAddsConflictingIDsAndReturnsCount(t *testing.T) {
	dir := t.TempDir()
	st, err := store.NewAt(filepath.Join(dir, "store"), filepath.Join(dir, "missing.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SaveProfile(store.Profile{ID: "ssh-alpha", Name: "Existing", Protocol: "ssh", Host: "old.test", Password: "old-password", Passphrase: "old-passphrase"}); err != nil {
		t.Fatal(err)
	}
	configPath := filepath.Join(dir, "ssh_config")
	if err := os.WriteFile(configPath, []byte("Host alpha\n  HostName new.test\nHost beta\n  User bob\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	a := &App{store: st}
	count, err := a.ImportSSHConfig(configPath)
	if err != nil || count != 2 {
		t.Fatalf("ImportSSHConfig() = %d, %v; want 2, nil", count, err)
	}
	existing, ok := st.Profile("ssh-alpha")
	if !ok || existing.Name != "Existing" || existing.Host != "old.test" || existing.Password != "old-password" || existing.Passphrase != "old-passphrase" {
		t.Fatalf("existing profile was overwritten: %+v, %v", existing, ok)
	}
	alpha, ok := st.Profile("ssh-alpha-2")
	if !ok || alpha.Name != "alpha" || alpha.Host != "new.test" || alpha.Password != "" || alpha.Passphrase != "" {
		t.Fatalf("conflicting import = %+v, %v", alpha, ok)
	}
	if beta, ok := st.Profile("ssh-beta"); !ok || beta.Username != "bob" {
		t.Fatalf("second import = %+v, %v", beta, ok)
	}
}

func TestImportSSHConfigPersistenceFailureImportsNothing(t *testing.T) {
	dir := t.TempDir()
	storeDir := filepath.Join(dir, "store")
	st, err := store.NewAt(storeDir, filepath.Join(dir, "missing.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SaveProfile(store.Profile{ID: "existing", Name: "Existing", Protocol: "local"}); err != nil {
		t.Fatal(err)
	}
	credentialPath := filepath.Join(storeDir, "credentials.json")
	backup := filepath.Join(dir, "credentials-backup")
	if err := os.Rename(credentialPath, backup); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(credentialPath, 0o700); err != nil {
		t.Fatal(err)
	}
	configPath := filepath.Join(dir, "ssh_config")
	if err := os.WriteFile(configPath, []byte("Host first\nHost second\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	a := &App{store: st}
	count, err := a.ImportSSHConfig(configPath)
	if err == nil || count != 0 {
		t.Fatalf("ImportSSHConfig() = %d, %v; want 0, error", count, err)
	}
	if got := len(st.Snapshot().Profiles); got != 1 {
		t.Fatalf("failed import changed profile count to %d", got)
	}
	if _, ok := st.Profile("ssh-first"); ok {
		t.Fatal("failed import saved a prefix of the batch")
	}
	if err := os.Remove(credentialPath); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(backup, credentialPath); err != nil {
		t.Fatal(err)
	}
	reopened, err := store.NewAt(storeDir, filepath.Join(dir, "missing.json"))
	if err != nil {
		t.Fatal(err)
	}
	if got := len(reopened.Snapshot().Profiles); got != 1 {
		t.Fatalf("reopened store contains %d profiles after failed import, want 1", got)
	}
}
