package main

import (
	"path/filepath"

	"github.com/google/uuid"
	wruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"lucasterm/internal/session"
)

func (a *App) ListFiles(id, path string) (session.Listing, error) {
	fs, err := a.sessions.Files(id)
	if err != nil {
		return session.Listing{}, err
	}
	if path == "" {
		path, err = fs.Home(a.ctx)
		if err != nil {
			return session.Listing{}, err
		}
	}
	return fs.List(a.ctx, path)
}

func (a *App) Upload(id, local, remote string) error {
	fs, err := a.sessions.Files(id)
	if err != nil {
		return err
	}
	transferID := uuid.NewString()
	wruntime.EventsEmit(a.ctx, "lucasterm:transfer", session.Transfer{ID: transferID, SessionID: id, Name: filepath.Base(local), Direction: "upload"})
	return fs.Upload(a.ctx, local, remote, transferID, nil)
}

func (a *App) Download(id, remote, local string) error {
	fs, err := a.sessions.Files(id)
	if err != nil {
		return err
	}
	transferID := uuid.NewString()
	wruntime.EventsEmit(a.ctx, "lucasterm:transfer", session.Transfer{ID: transferID, SessionID: id, Name: filepath.Base(remote), Direction: "download"})
	return fs.Download(a.ctx, remote, local, transferID, nil)
}

func (a *App) Mkdir(id, path string) error {
	fs, err := a.sessions.Files(id)
	if err != nil {
		return err
	}
	return fs.Mkdir(a.ctx, path)
}
func (a *App) RenameFile(id, oldPath, newPath string) error {
	fs, err := a.sessions.Files(id)
	if err != nil {
		return err
	}
	return fs.Rename(a.ctx, oldPath, newPath)
}
func (a *App) DeleteFile(id, path string) error {
	fs, err := a.sessions.Files(id)
	if err != nil {
		return err
	}
	return fs.Delete(a.ctx, path, true)
}
func (a *App) CancelTransfer(id string) error { return a.sessions.CancelTransfer(id) }
