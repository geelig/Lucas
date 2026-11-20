package main

import (
	"path/filepath"
	"strings"
	"testing"

	appkit "hamel/internal/app"
	"hamel/internal/session"
	"hamel/internal/store"
)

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
