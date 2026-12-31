package main

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/google/uuid"
	wruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	appkit "lucasterm/internal/app"
	"lucasterm/internal/session"
	"lucasterm/internal/store"
)

// SetVimEnhancedColors mirrors the frontend preference so new local sessions
// know whether to provide the fallback Vim color configuration.
func (a *App) SetVimEnhancedColors(enabled bool) { a.vimColors.Store(enabled) }

func (a *App) hooks() session.Hooks {
	emit := a.emitEvent
	if emit == nil {
		emit = func(name string, data ...any) { wruntime.EventsEmit(a.ctx, name, data...) }
	}
	return session.Hooks{
		Sequence: func(id string, sequence uint64, data []byte) {
			emit("lucasterm:data", map[string]any{"id": id, "data": base64.StdEncoding.EncodeToString(data), "sequence": sequence})
		},
		State: func(id, state, message string) {
			emit("lucasterm:state", map[string]any{"id": id, "state": state, "message": message})
		},
		Transfer: func(update session.Transfer) { emit("lucasterm:transfer", update) },
		Prompt:   a.prompts.Ask,
		HostKey: func(host, fingerprint string) (bool, error) {
			return a.prompts.Confirm(appkit.PromptRequest{Kind: "hostkey", Title: "验证主机身份", Message: "首次连接到 " + host + "。请核对指纹后再接受。", Fingerprint: fingerprint})
		},
		HostKeyChanged: func(host, fingerprint string) (bool, error) {
			return a.prompts.Confirm(appkit.PromptRequest{Kind: "hostkey", Title: "主机密钥已变更", Message: host + " 返回了与已保存记录不同的主机密钥。请通过可信渠道核实新指纹；只有确认服务器变更可信后才接受。", Fingerprint: fingerprint, Changed: true})
		},
		Cwd: func(id, cwd string) {
			emit("lucasterm:cwd", map[string]string{"id": id, "cwd": cwd})
		},
	}
}

func (a *App) OpenSession(profileID string, cols, rows int) (session.Info, error) {
	p, ok := a.store.Profile(profileID)
	if !ok {
		return session.Info{}, fmt.Errorf("连接配置不存在或已删除")
	}
	info, err := a.sessions.Open(a.ctx, p, session.ConnectOptions{Cols: cols, Rows: rows, VimColors: a.vimColors.Load()}, a.hooks())
	if err == nil && info.OS != "" && info.OS != p.OS {
		_ = a.store.UpdateProfileOS(profileID, info.OS)
	}
	return info, err
}

// ReconnectSession re-dials a stopped session in place: the same session ID,
// terminal tab and retained scrollback are kept, so reconnecting never opens
// a duplicate tab. The profile captured when the session was opened is used.
func (a *App) ReconnectSession(id string, cols, rows int) (session.Info, error) {
	info, err := a.sessions.Reconnect(a.ctx, id, session.ConnectOptions{Cols: cols, Rows: rows, VimColors: a.vimColors.Load()}, a.hooks())
	if err == nil && info.ProfileID != "" && info.OS != "" {
		if p, ok := a.store.Profile(info.ProfileID); ok && p.OS != info.OS {
			_ = a.store.UpdateProfileOS(info.ProfileID, info.OS)
		}
	}
	return info, err
}

// CloneSession opens an independent new session from the source session's
// original connection settings (including unsaved ad-hoc profiles). The
// source session keeps running; the clone arrives as its own terminal tab.
func (a *App) CloneSession(id string, cols, rows int) (session.Info, error) {
	info, err := a.sessions.Clone(a.ctx, id, session.ConnectOptions{Cols: cols, Rows: rows, VimColors: a.vimColors.Load()}, a.hooks())
	if errors.Is(err, session.ErrSessionNotFound) {
		return session.Info{}, fmt.Errorf("会话不存在或已删除")
	}
	if err == nil && info.ProfileID != "" && info.OS != "" {
		if p, ok := a.store.Profile(info.ProfileID); ok && p.OS != info.OS {
			_ = a.store.UpdateProfileOS(info.ProfileID, info.OS)
		}
	}
	return info, err
}

func (a *App) OpenAdHoc(p store.Profile, save bool, cols, rows int) (session.Info, error) {
	if p.ID == "" {
		p.ID = uuid.NewString()
	}
	if save {
		if err := a.store.SaveProfile(p); err != nil {
			return session.Info{}, err
		}
	}
	info, err := a.sessions.Open(a.ctx, p, session.ConnectOptions{Cols: cols, Rows: rows, VimColors: a.vimColors.Load()}, a.hooks())
	if save && err == nil && info.OS != "" && info.OS != p.OS {
		_ = a.store.UpdateProfileOS(p.ID, info.OS)
	}
	return info, err
}

// DetectProfileOperatingSystem performs one bounded probe without emitting a
// terminal tab. The temporary session is always closed before returning.
func (a *App) DetectProfileOperatingSystem(profileID string) (info session.Info, err error) {
	p, ok := a.store.Profile(profileID)
	if !ok {
		return info, fmt.Errorf("连接配置不存在或已删除")
	}
	ctx, cancel := context.WithTimeout(a.ctx, 8*time.Second)
	defer cancel()
	info, err = a.sessions.Open(ctx, p, session.ConnectOptions{Cols: 80, Rows: 24}, session.Hooks{})
	if info.ID != "" {
		defer func() {
			if closeErr := a.sessions.CloseAndWait(info.ID); err == nil {
				err = closeErr
			}
			// The probe has no terminal tab to review; release its retained output.
			a.sessions.Forget(info.ID)
		}()
	}
	if err != nil {
		return info, err
	}
	if info.OS == "" {
		return info, fmt.Errorf("无法识别操作系统")
	}
	if err = a.store.UpdateProfileOS(profileID, info.OS); err != nil {
		return info, err
	}
	return info, nil
}

func (a *App) Write(id, text string) error             { return a.sessions.Write(id, []byte(text)) }
func (a *App) GetSessionCwd(id string) (string, error) { return a.sessions.Cwd(id) }

// RefreshSessionCwd observes the shell's real working directory from the
// remote kernel and returns it. The file panel polls this instead of guessing
// directories from typed commands.
func (a *App) RefreshSessionCwd(id string) (string, error) {
	return a.sessions.RefreshCwd(a.ctx, id)
}
func (a *App) WriteBinary(id, data string) error {
	raw, err := base64.StdEncoding.DecodeString(data)
	if err != nil {
		return err
	}
	return a.sessions.Write(id, raw)
}

func (a *App) Resize(id string, cols, rows int) error { return a.sessions.Resize(id, cols, rows) }

// CloseSession ends a session the user explicitly closed. The tab is already
// gone on the frontend, so its retained output is released as well.
func (a *App) CloseSession(id string) error {
	err := a.sessions.CloseAndWait(id)
	a.sessions.Forget(id)
	return err
}

func (a *App) AnswerPrompt(id, answer string) error { return a.prompts.Answer(id, answer) }

func (a *App) GetOutput(id string) (string, error) {
	data, err := a.sessions.Output(id)
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(data), nil
}

type OutputView struct {
	Data     string `json:"data"`
	Sequence uint64 `json:"sequence"`
}

func (a *App) GetOutputState(id string) (OutputView, error) {
	state, err := a.sessions.OutputWithSequence(id)
	if err != nil {
		return OutputView{}, err
	}
	return OutputView{Data: base64.StdEncoding.EncodeToString(state.Data), Sequence: state.Sequence}, nil
}

func (a *App) SetRecording(id string, enabled bool) error {
	if !enabled {
		return a.sessions.SetRecording(id, "")
	}
	dir, err := a.ConfigDirectory()
	if err != nil {
		return err
	}
	dir = filepath.Join(dir, "recordings")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	name := time.Now().Format("20060102-150405") + "-" + id + ".log"
	return a.sessions.SetRecording(id, filepath.Join(dir, name))
}

func (a *App) GetSessionMetrics(id string) (session.Metrics, error) {
	ctx, cancel := context.WithTimeout(a.ctx, 5*time.Second)
	defer cancel()
	return a.sessions.Metrics(ctx, id)
}

func (a *App) TerminateProcess(id string, pid int) error {
	ctx, cancel := context.WithTimeout(a.ctx, 5*time.Second)
	defer cancel()
	return a.sessions.TerminateProcess(ctx, id, pid, "TERM")
}
