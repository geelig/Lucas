package main

import (
	"lucasterm/internal/store"
)

func (a *App) SaveProfile(profile store.Profile) error { return a.store.SaveProfile(profile) }
func (a *App) DeleteProfile(id string) error           { return a.store.DeleteProfile(id) }
func (a *App) DuplicateProfile(id string) (store.Profile, error) {
	p, err := a.store.DuplicateProfile(id)
	p.Password, p.Passphrase = "", ""
	return p, err
}
func (a *App) SaveGroup(group store.Group) error { return a.store.SaveGroup(group) }
func (a *App) DeleteGroup(id string) error       { return a.store.DeleteGroup(id) }
func (a *App) SetGroupOrder(ids []string) error  { return a.store.SetGroupOrder(ids) }

func (a *App) ClearCredentials(id string) error { return a.store.ClearCredentials(id) }
