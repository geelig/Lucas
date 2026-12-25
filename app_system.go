package main

import (
	"encoding/base64"
	"fmt"
	"os"
	"os/exec"

	wruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"lucasterm/internal/session"
)

func (a *App) SaveBinaryFile(name, data string) (string, error) {
	path, err := a.PickSavePath(name)
	if err != nil || path == "" {
		return "", err
	}
	raw, err := base64.StdEncoding.DecodeString(data)
	if err != nil {
		return "", err
	}
	if err := os.WriteFile(path, raw, 0o600); err != nil {
		return "", err
	}
	return path, nil
}

func (a *App) SaveTextFile(name, content string) (string, error) {
	path, err := a.PickSavePath(name)
	if err != nil || path == "" {
		return "", err
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		return "", err
	}
	return path, nil
}

func (a *App) ListSerialPorts() ([]string, error) { return session.ListSerialPorts() }
func (a *App) BaudRates() []int {
	return []int{300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600}
}
func (a *App) PickFile(title string) (string, error) {
	return wruntime.OpenFileDialog(a.ctx, wruntime.OpenDialogOptions{Title: title})
}
func (a *App) PickFolder(title string) (string, error) {
	return wruntime.OpenDirectoryDialog(a.ctx, wruntime.OpenDialogOptions{Title: title})
}
func (a *App) PickSavePath(name string) (string, error) {
	return wruntime.SaveFileDialog(a.ctx, wruntime.SaveDialogOptions{Title: "保存文件", DefaultFilename: name})
}

func (a *App) ConfigDirectory() (string, error) {
	return a.store.Directory(), nil
}

func (a *App) SetConfigDirectory(path string) (string, error) {
	if err := a.store.MigrateTo(path); err != nil {
		return "", err
	}
	return a.store.Directory(), nil
}

func (a *App) OpenConfigDirectory() error {
	dir, err := a.ConfigDirectory()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	return exec.Command("open", dir).Run()
}

func (a *App) RevealInFinder(path string) error {
	if path == "" {
		return fmt.Errorf("文件路径为空")
	}
	return exec.Command("open", "-R", path).Run()
}
