package main

import (
	"context"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	appkit "hamel/internal/app"
	"hamel/internal/session"
	"hamel/internal/store"
)

func TestDetectProfileOperatingSystemPersistsAndCloses(t *testing.T) {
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
	items := a.sessions.List()
	if len(items) != 1 || items[0].State != session.StateClosed {
		t.Fatalf("probe session was not closed: %+v", items)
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
