package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"lucasterm/internal/store"
)

func (a *App) ExportData() (string, error) {
	data, err := a.store.ExportData()
	return string(data), err
}
func (a *App) ImportData(data string) error { return a.store.ImportData([]byte(data)) }

func (a *App) ExportDataTo(path string) (string, error) {
	data, err := a.store.ExportData()
	if err != nil {
		return "", err
	}
	return writeExportDocument(path, data)
}

// ExportDocumentTo writes the connection export enriched by the frontend with
// local command history and saved commands. Credentials are never accepted.
func (a *App) ExportDocumentTo(path string, document string) (string, error) {
	var content any
	if err := json.Unmarshal([]byte(document), &content); err != nil {
		return "", fmt.Errorf("export: invalid JSON document")
	}
	if err := rejectCredentialFields(content); err != nil {
		return "", err
	}
	return writeExportDocument(path, []byte(document))
}

func rejectCredentialFields(value any) error {
	switch typed := value.(type) {
	case map[string]any:
		for key, child := range typed {
			if strings.EqualFold(key, "password") || strings.EqualFold(key, "passphrase") {
				return fmt.Errorf("export: credential field %q is not allowed", key)
			}
			if err := rejectCredentialFields(child); err != nil {
				return err
			}
		}
	case []any:
		for _, child := range typed {
			if err := rejectCredentialFields(child); err != nil {
				return err
			}
		}
	}
	return nil
}

func writeExportDocument(path string, data []byte) (string, error) {
	if path == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		path = filepath.Join(home, "Downloads", "LucasTerm-"+time.Now().Format("2006-01-02")+".lucas")
	}
	if filepath.Ext(path) == "" {
		path += ".lucas"
	}
	if err := writeExportFileAtomic(path, data); err != nil {
		return "", err
	}
	return path, nil
}

var replaceExportFile = os.Rename

func writeExportFileAtomic(path string, data []byte) (err error) {
	output, err := os.CreateTemp(filepath.Dir(path), ".lucasterm-export-*")
	if err != nil {
		return err
	}
	temporary := output.Name()
	defer func() {
		output.Close()
		os.Remove(temporary)
	}()
	if _, err := output.Write(data); err != nil {
		return err
	}
	if err := output.Sync(); err != nil {
		return err
	}
	if err := output.Close(); err != nil {
		return err
	}
	return replaceExportFile(temporary, path)
}

func (a *App) ImportSSHConfig(path string) (int, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return 0, err
	}
	profiles, err := store.ParseSSHConfig(string(raw))
	if err != nil {
		return 0, err
	}
	if err := a.store.SaveProfiles(profiles); err != nil {
		return 0, err
	}
	return len(profiles), nil
}
