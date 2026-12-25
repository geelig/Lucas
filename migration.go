package main

import (
	"io"
	"log"
	"os"
	"path/filepath"
)

// migrateWebKitDataAt copies only small LocalStorage stores from legacy Lucas
// and Nexio bundles into LucasTerm. Existing data is never overwritten.
func migrateWebKitDataAt(home string) error {
	target := filepath.Join(home, "Library", "WebKit", "com.lucasterm.desktop", "WebsiteData", "Default")
	for _, bundle := range []string{"com.nexio.terminal", "com.lucas.terminal", "com.lucas.independent"} {
		source := filepath.Join(home, "Library", "WebKit", bundle, "WebsiteData", "Default")
		if err := migrateWebKitSource(source, target); err != nil {
			return err
		}
	}
	return nil
}

func migrateWebKitSource(source, target string) error {
	firstEntries, err := directories(source)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	for _, first := range firstEntries {
		secondEntries, err := directories(filepath.Join(source, first.Name()))
		if err != nil {
			return err
		}
		for _, second := range secondEntries {
			storageEntries, err := directories(filepath.Join(source, first.Name(), second.Name()))
			if err != nil {
				return err
			}
			for _, storage := range storageEntries {
				if storage.Name() != "LocalStorage" {
					continue
				}
				sourceDir := filepath.Join(source, first.Name(), second.Name(), storage.Name())
				targetDir := filepath.Join(target, first.Name(), second.Name(), storage.Name())
				exists, err := pathExists(targetDir)
				if err != nil {
					return err
				}
				if exists {
					continue
				}
				if err := copyLocalStorage(sourceDir, targetDir); err != nil {
					return err
				}
			}
		}
	}
	return nil
}

func pathExists(path string) (bool, error) {
	if _, err := os.Lstat(path); err == nil {
		return true, nil
	} else if os.IsNotExist(err) {
		return false, nil
	} else {
		return false, err
	}
}

func copyLocalStorage(source, target string) error {
	parent := filepath.Dir(target)
	if err := os.MkdirAll(parent, 0o700); err != nil {
		return err
	}
	stage, err := os.MkdirTemp(parent, ".LocalStorage.migrate-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	if err := copyDirectoryExclusive(source, stage); err != nil {
		return err
	}
	exists, err := pathExists(target)
	if err != nil {
		return err
	}
	if exists {
		return nil
	}
	return os.Rename(stage, target)
}

func directories(path string) ([]os.DirEntry, error) {
	entries, err := os.ReadDir(path)
	if err != nil {
		return nil, err
	}
	result := make([]os.DirEntry, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() {
			result = append(result, entry)
		}
	}
	return result, nil
}

func copyDirectoryExclusive(source, target string) error {
	return filepath.WalkDir(source, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		relative, err := filepath.Rel(source, path)
		if err != nil {
			return err
		}
		destination := filepath.Join(target, relative)
		if entry.IsDir() {
			return os.MkdirAll(destination, 0o700)
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		return copyFileExclusive(path, destination, info.Mode().Perm())
	})
}

func copyFileExclusive(source, target string, mode os.FileMode) error {
	input, err := os.Open(source)
	if err != nil {
		return err
	}
	defer input.Close()
	output, err := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(output, input)
	closeErr := output.Close()
	if copyErr != nil {
		return copyErr
	}
	return closeErr
}

func migrateLegacyWebKitData() {
	home, err := os.UserHomeDir()
	if err != nil {
		log.Printf("LucasTerm WebKit migration: locate home directory: %v", err)
		return
	}
	if err := migrateWebKitDataAt(home); err != nil {
		log.Printf("LucasTerm WebKit migration: %v", err)
	}
}
