package session

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
	"time"
)

func TestCleanLocalPathExpandsHome(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	got, err := cleanLocalPath("~")
	if err != nil {
		t.Fatal(err)
	}
	if got != home {
		t.Fatalf("home path = %q, want %q", got, home)
	}
}

func TestLocalFSOperationsAndSymlinkSafeDelete(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlink test requires Unix permissions")
	}
	root := t.TempDir()
	outside := filepath.Join(root, "outside")
	if err := os.Mkdir(outside, 0o755); err != nil {
		t.Fatal(err)
	}
	keep := filepath.Join(outside, "keep.txt")
	if err := os.WriteFile(keep, []byte("keep"), 0o600); err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(root, "tree")
	fs := NewLocalFS()
	ctx := context.Background()
	if err := fs.Mkdir(ctx, filepath.Join(target, "nested")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(target, "link")); err != nil {
		t.Fatal(err)
	}
	source := filepath.Join(root, "source.txt")
	destination := filepath.Join(target, "nested", "copy.txt")
	if err := fs.Upload(ctx, source, destination, "upload", func(int64, int64) {}); err == nil {
		t.Fatal("expected missing source error")
	}
	if err := os.WriteFile(source, []byte("payload"), 0o600); err != nil {
		t.Fatal(err)
	}
	var progress [][2]int64
	if err := fs.Upload(ctx, source, destination, "upload", func(done, total int64) {
		progress = append(progress, [2]int64{done, total})
	}); err != nil {
		t.Fatal(err)
	}
	listing, err := fs.List(ctx, target)
	if err != nil {
		t.Fatal(err)
	}
	if len(listing.Entries) != 2 {
		t.Fatalf("entries = %+v", listing.Entries)
	}
	for _, entry := range listing.Entries {
		if entry.Name == "link" && (!entry.Symlink || entry.Directory) {
			t.Fatalf("symlink followed: %+v", entry)
		}
	}
	download := filepath.Join(root, "download.txt")
	if err := fs.Download(ctx, destination, download, "download", nil); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(download)
	if err != nil || !bytes.Equal(got, []byte("payload")) {
		t.Fatalf("download = %q, %v", got, err)
	}
	renamed := filepath.Join(root, "renamed.txt")
	if err := fs.Rename(ctx, download, renamed); err != nil {
		t.Fatal(err)
	}
	if err := fs.Delete(ctx, target, false); err == nil {
		t.Fatal("expected non-recursive delete to fail")
	}
	if err := fs.Delete(ctx, target, true); err != nil {
		t.Fatal(err)
	}
	if got, err := os.ReadFile(keep); err != nil || string(got) != "keep" {
		t.Fatalf("symlink target was modified: %q, %v", got, err)
	}
	if len(progress) == 0 || progress[len(progress)-1] != [2]int64{7, 7} {
		t.Fatalf("progress = %v", progress)
	}
	home, err := fs.Home(ctx)
	if err != nil || !filepath.IsAbs(home) {
		t.Fatalf("home = %q, %v", home, err)
	}
}

type blockingFile struct {
	started chan struct{}
	release chan struct{}
	once    sync.Once
}

func (b *blockingFile) Read([]byte) (int, error) {
	b.once.Do(func() { close(b.started) })
	<-b.release
	return 0, os.ErrClosed
}
func (b *blockingFile) Write(p []byte) (int, error) { return len(p), nil }
func (b *blockingFile) Close() error {
	select {
	case <-b.release:
	default:
		close(b.release)
	}
	return nil
}

func TestTransferTrackerCancelClosesFiles(t *testing.T) {
	var tracker transferTracker
	ctx, err := tracker.begin(context.Background(), "t1")
	if err != nil {
		t.Fatal(err)
	}
	file := &blockingFile{started: make(chan struct{}), release: make(chan struct{})}
	tracker.setFiles("t1", file)
	done := make(chan error, 1)
	go func() {
		_, err := copyWithProgress(ctx, file, file, 1, nil)
		done <- err
	}()
	<-file.started
	if err := tracker.Cancel("t1"); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("copy error = %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("cancel did not unblock the transfer")
	}
	tracker.end("t1")
	if err := tracker.Cancel("t1"); !errors.Is(err, ErrTransferNotFound) {
		t.Fatalf("cancel error = %v", err)
	}
}

func TestTransferTrackerBeginChecksCanceledParent(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	var tracker transferTracker
	if _, err := tracker.begin(ctx, "canceled"); !errors.Is(err, context.Canceled) {
		t.Fatalf("begin error = %v, want context.Canceled", err)
	}
	if len(tracker.transfers) != 0 {
		t.Fatal("pre-canceled transfer was registered")
	}
}

func TestLocalFSCanceledTransfersPreserveDestination(t *testing.T) {
	for _, test := range []struct {
		name      string
		cancelMid bool
		transfer  func(*localFileSystem, context.Context, string, string, func(int64, int64)) error
	}{
		{name: "pre-canceled upload", transfer: func(fs *localFileSystem, ctx context.Context, source, destination string, progress func(int64, int64)) error {
			return fs.Upload(ctx, source, destination, "upload", progress)
		}},
		{name: "pre-canceled download", transfer: func(fs *localFileSystem, ctx context.Context, source, destination string, progress func(int64, int64)) error {
			return fs.Download(ctx, source, destination, "download", progress)
		}},
		{name: "cancel during copy", cancelMid: true, transfer: func(fs *localFileSystem, ctx context.Context, source, destination string, progress func(int64, int64)) error {
			return fs.Upload(ctx, source, destination, "upload", progress)
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			directory := t.TempDir()
			source := filepath.Join(directory, "source.txt")
			destination := filepath.Join(directory, "destination.txt")
			if err := os.WriteFile(source, []byte("replacement"), 0o600); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(destination, []byte("original"), 0o600); err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithCancel(context.Background())
			if !test.cancelMid {
				cancel()
			}
			var progress func(int64, int64)
			if test.cancelMid {
				progress = func(done, _ int64) {
					if done > 0 {
						cancel()
					}
				}
			}
			err := test.transfer(&localFileSystem{}, ctx, source, destination, progress)
			cancel()
			if !errors.Is(err, context.Canceled) {
				t.Fatalf("transfer error = %v, want context.Canceled", err)
			}
			data, err := os.ReadFile(destination)
			if err != nil || string(data) != "original" {
				t.Fatalf("destination = %q, err = %v", data, err)
			}
			assertNoTemporaryFiles(t, directory, ".lucasterm-transfer-*")
		})
	}
}

func TestLocalFSAtomicReplacementPreservesPermissions(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX permission bits")
	}
	directory := t.TempDir()
	source := filepath.Join(directory, "source.sh")
	destination := filepath.Join(directory, "destination.sh")
	if err := os.WriteFile(source, []byte("new"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(destination, []byte("old"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := (&localFileSystem{}).Upload(context.Background(), source, destination, "upload", nil); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(destination)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o755 {
		t.Fatalf("destination mode = %v, want 755", info.Mode().Perm())
	}
}

func assertNoTemporaryFiles(t *testing.T, directory, pattern string) {
	t.Helper()
	matches, err := filepath.Glob(filepath.Join(directory, pattern))
	if err != nil {
		t.Fatal(err)
	}
	if len(matches) != 0 {
		t.Fatalf("temporary files remain: %v", matches)
	}
}
