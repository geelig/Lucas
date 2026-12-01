package main

import "testing"

func TestVimEnhancedColorsDefaultsOnAndToggles(t *testing.T) {
	a := NewApp()
	if !a.vimColors.Load() {
		t.Fatal("vim enhanced colors must default to enabled")
	}
	a.SetVimEnhancedColors(false)
	if a.vimColors.Load() {
		t.Fatal("toggle off was not applied")
	}
	a.SetVimEnhancedColors(true)
	if !a.vimColors.Load() {
		t.Fatal("toggle on was not applied")
	}
}
