package main

import (
	"context"
	"fmt"
	"sync/atomic"

	wruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	appkit "lucas/internal/app"
	"lucas/internal/session"
	"lucas/internal/store"
)

type Snapshot struct {
	Groups     []store.Group   `json:"groups"`
	Profiles   []store.Profile `json:"profiles"`
	GroupOrder []string        `json:"groupOrder"`
	Sessions   []session.Info  `json:"sessions"`
}

type App struct {
	ctx       context.Context
	store     *store.Store
	sessions  *session.Manager
	prompts   *appkit.PromptBroker
	vimColors atomic.Bool
}

func NewApp() *App {
	a := &App{sessions: session.NewManager()}
	a.vimColors.Store(true)
	a.prompts = appkit.NewPromptBroker(func(request appkit.PromptRequest) {
		if a.ctx != nil {
			wruntime.EventsEmit(a.ctx, "lucas:prompt", request)
		}
	})
	a.registerConnectors()
	return a
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	st, err := store.New()
	if err != nil {
		panic(fmt.Sprintf("无法初始化 Lucas 配置: %v", err))
	}
	a.store = st
}

func (a *App) shutdown(context.Context) {
	a.prompts.Close()
	for _, item := range a.sessions.List() {
		_ = a.sessions.CloseAndWait(item.ID)
		a.sessions.Forget(item.ID)
	}
}

func (a *App) ListState() Snapshot {
	doc := a.store.Snapshot()
	return Snapshot{Groups: doc.Groups, Profiles: doc.Profiles, GroupOrder: doc.GroupOrder, Sessions: a.sessions.List()}
}
