package session

import (
	"bytes"
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/pkg/sftp"
)

type remoteInfo struct {
	name string
	size int64
	dir  bool
	link bool
	sys  any
	mode os.FileMode
}

func (i remoteInfo) Name() string { return i.name }
func (i remoteInfo) Size() int64  { return i.size }
func (i remoteInfo) Mode() os.FileMode {
	if i.link {
		return os.ModeSymlink | 0o777
	}
	if i.dir {
		return os.ModeDir | 0o755
	}
	if i.mode != 0 {
		return i.mode
	}
	return 0o644
}
func (i remoteInfo) ModTime() time.Time { return time.Time{} }
func (i remoteInfo) IsDir() bool        { return i.dir }
func (i remoteInfo) Sys() any           { return i.sys }

type remoteIDInfo struct {
	remoteInfo
	uid uint32
	gid uint32
}

func (i remoteIDInfo) Uid() uint32 { return i.uid }
func (i remoteIDInfo) Gid() uint32 { return i.gid }

type fakeRemote struct {
	items      map[string]os.FileInfo
	deleted    []string
	lstatCalls int
}

func (f *fakeRemote) Getwd() (string, error) { return "/home/test", nil }
func (f *fakeRemote) ReadDir(name string) ([]os.FileInfo, error) {
	var result []os.FileInfo
	for itemPath, info := range f.items {
		if path.Dir(itemPath) == path.Clean(name) {
			result = append(result, info)
		}
	}
	return result, nil
}
func (f *fakeRemote) MkdirAll(string) error           { return nil }
func (f *fakeRemote) Rename(string, string) error     { return nil }
func (f *fakeRemote) Chmod(string, os.FileMode) error { return nil }
func (f *fakeRemote) RemoveDirectory(name string) error {
	f.deleted = append(f.deleted, name)
	return nil
}
func (f *fakeRemote) Remove(name string) error              { f.deleted = append(f.deleted, name); return nil }
func (f *fakeRemote) Open(string) (*sftp.File, error)       { return nil, fs.ErrInvalid }
func (f *fakeRemote) Create(string) (*sftp.File, error)     { return nil, fs.ErrInvalid }
func (f *fakeRemote) Stat(name string) (os.FileInfo, error) { return f.Lstat(name) }
func (f *fakeRemote) Lstat(name string) (os.FileInfo, error) {
	f.lstatCalls++
	info, ok := f.items[path.Clean(name)]
	if !ok {
		return nil, os.ErrNotExist
	}
	return info, nil
}

func TestSFTPDeleteRejectsRawEmptyPathBeforeBackend(t *testing.T) {
	for _, recursive := range []bool{false, true} {
		t.Run(map[bool]string{false: "non-recursive", true: "recursive"}[recursive], func(t *testing.T) {
			remote := &fakeRemote{}
			filesystem := &sftpFileSystem{client: remote}
			if err := filesystem.Delete(context.Background(), "", recursive); err == nil {
				t.Fatal("expected empty path error")
			}
			if remote.lstatCalls != 0 || len(remote.deleted) != 0 {
				t.Fatalf("backend called: lstat=%d deleted=%v", remote.lstatCalls, remote.deleted)
			}
		})
	}
}

func TestSFTPDeleteDoesNotFollowSymlink(t *testing.T) {
	remote := &fakeRemote{items: map[string]os.FileInfo{
		"/tree":         remoteInfo{name: "tree", dir: true},
		"/tree/link":    remoteInfo{name: "link", link: true},
		"/tree/file":    remoteInfo{name: "file"},
		"/outside/keep": remoteInfo{name: "keep"},
	}}
	filesystem := &sftpFileSystem{client: remote}
	if err := filesystem.Delete(context.Background(), "/tree/../tree", true); err != nil {
		t.Fatal(err)
	}
	if len(remote.deleted) != 3 {
		t.Fatalf("deleted = %v", remote.deleted)
	}
	for _, name := range remote.deleted {
		if name == "/outside/keep" || name == "/outside" {
			t.Fatalf("followed symlink: %v", remote.deleted)
		}
	}
}

func TestSFTPListUsesOwnershipFromFileStat(t *testing.T) {
	remote := &fakeRemote{items: map[string]os.FileInfo{
		"/tree":      remoteInfo{name: "tree", dir: true},
		"/tree/root": remoteInfo{name: "root", sys: &sftp.FileStat{UID: 0, GID: 0}},
		"/tree/app":  remoteInfo{name: "app", sys: &sftp.FileStat{UID: 1000, GID: 1001}},
	}}
	listing, err := (&sftpFileSystem{client: remote}).List(context.Background(), "/tree")
	if err != nil {
		t.Fatal(err)
	}
	if len(listing.Entries) != 2 {
		t.Fatalf("entries = %+v", listing.Entries)
	}
	byName := make(map[string]Entry, len(listing.Entries))
	for _, entry := range listing.Entries {
		byName[entry.Name] = entry
	}
	if entry := byName["root"]; entry.Owner != "root" || entry.Group != "root" {
		t.Fatalf("root owner/group = %q/%q", entry.Owner, entry.Group)
	}
	if entry := byName["app"]; entry.Owner != "1000" || entry.Group != "1001" {
		t.Fatalf("app owner/group = %q/%q", entry.Owner, entry.Group)
	}
}

func TestSFTPListUsesUIDGIDInterfaceAndLeavesUnknownEmpty(t *testing.T) {
	remote := &fakeRemote{items: map[string]os.FileInfo{
		"/tree":      remoteInfo{name: "tree", dir: true},
		"/tree/root": remoteIDInfo{remoteInfo: remoteInfo{name: "root"}, uid: 0, gid: 0},
		"/tree/app":  remoteIDInfo{remoteInfo: remoteInfo{name: "app"}, uid: 2000, gid: 2001},
		"/tree/none": remoteInfo{name: "none"},
	}}
	listing, err := (&sftpFileSystem{client: remote}).List(context.Background(), "/tree")
	if err != nil {
		t.Fatal(err)
	}
	byName := make(map[string]Entry, len(listing.Entries))
	for _, entry := range listing.Entries {
		byName[entry.Name] = entry
	}
	if entry := byName["root"]; entry.Owner != "root" || entry.Group != "root" {
		t.Fatalf("root owner/group = %q/%q", entry.Owner, entry.Group)
	}
	if entry := byName["app"]; entry.Owner != "2000" || entry.Group != "2001" {
		t.Fatalf("app owner/group = %q/%q", entry.Owner, entry.Group)
	}
	if entry := byName["none"]; entry.Owner != "" || entry.Group != "" {
		t.Fatalf("unknown owner/group = %q/%q, want empty", entry.Owner, entry.Group)
	}
}

func TestRemotePathNormalization(t *testing.T) {
	if got := cleanRemotePath("a/../../b/./c"); got != "../b/c" {
		t.Fatalf("path = %q", got)
	}
	if got := cleanRemotePath("/a//b/"); got != "/a/b" {
		t.Fatalf("path = %q", got)
	}
	if _, err := cleanLocalPath("\x00"); err == nil {
		t.Fatal("expected NUL path error")
	}
}

type fakeSFTPFile struct {
	mu       sync.Mutex
	reader   *bytes.Reader
	data     bytes.Buffer
	info     os.FileInfo
	closeErr error
	onClose  func([]byte)
	closed   bool
}

func (f *fakeSFTPFile) Read(p []byte) (int, error) {
	if f.reader == nil {
		return 0, io.EOF
	}
	return f.reader.Read(p)
}
func (f *fakeSFTPFile) Write(p []byte) (int, error) { return f.data.Write(p) }
func (f *fakeSFTPFile) Stat() (os.FileInfo, error)  { return f.info, nil }
func (f *fakeSFTPFile) Close() error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.closed {
		return nil
	}
	f.closed = true
	if f.onClose != nil {
		f.onClose(append([]byte(nil), f.data.Bytes()...))
	}
	return f.closeErr
}

type fakeSFTPTransferRemote struct {
	*fakeRemote
	files           map[string][]byte
	created         []string
	outputs         map[string]*fakeSFTPFile
	removed         []string
	renameFrom      string
	renameTo        string
	closeErr        error
	posixRenameErr  error
	standardRenamed bool
	chmodMode       os.FileMode
	chmodHook       func()
}

func newFakeSFTPTransferRemote() *fakeSFTPTransferRemote {
	return &fakeSFTPTransferRemote{
		fakeRemote: &fakeRemote{items: make(map[string]os.FileInfo)},
		files:      make(map[string][]byte),
		outputs:    make(map[string]*fakeSFTPFile),
	}
}

func (f *fakeSFTPTransferRemote) addFile(name string, data []byte) {
	f.files[name] = append([]byte(nil), data...)
	f.items[name] = remoteInfo{name: path.Base(name), size: int64(len(data))}
}

func (f *fakeSFTPTransferRemote) open(name string) (sftpFile, error) {
	data, ok := f.files[name]
	if !ok {
		return nil, os.ErrNotExist
	}
	info, err := f.Stat(name)
	if err != nil {
		return nil, err
	}
	return &fakeSFTPFile{reader: bytes.NewReader(data), info: info}, nil
}

func (f *fakeSFTPTransferRemote) create(name string) (sftpFile, error) {
	file := &fakeSFTPFile{closeErr: f.closeErr}
	file.onClose = func(data []byte) { f.files[name] = data }
	f.created = append(f.created, name)
	f.outputs[name] = file
	return file, nil
}

func newFakeSFTPTransferFileSystem(remote *fakeSFTPTransferRemote) *sftpFileSystem {
	return &sftpFileSystem{client: remote, openFile: remote.open, createFile: remote.create}
}

func (f *fakeSFTPTransferRemote) Remove(name string) error {
	f.removed = append(f.removed, name)
	delete(f.files, name)
	delete(f.items, name)
	return nil
}

func (f *fakeSFTPTransferRemote) PosixRename(from, to string) error {
	f.renameFrom, f.renameTo = from, to
	if f.posixRenameErr != nil {
		return f.posixRenameErr
	}
	data, ok := f.files[from]
	if !ok {
		return os.ErrNotExist
	}
	f.files[to] = data
	f.items[to] = remoteInfo{name: path.Base(to), size: int64(len(data))}
	delete(f.files, from)
	delete(f.items, from)
	return nil
}

func (f *fakeSFTPTransferRemote) Rename(from, to string) error {
	f.standardRenamed = true
	data, ok := f.files[from]
	if !ok {
		return os.ErrNotExist
	}
	if _, exists := f.files[to]; exists {
		return os.ErrExist
	}
	f.files[to] = data
	f.items[to] = remoteInfo{name: path.Base(to), size: int64(len(data))}
	delete(f.files, from)
	delete(f.items, from)
	return nil
}

func (f *fakeSFTPTransferRemote) Chmod(_ string, mode os.FileMode) error {
	f.chmodMode = mode
	if f.chmodHook != nil {
		f.chmodHook()
	}
	return nil
}

func TestSFTPUploadCommitsClosedTemporaryFile(t *testing.T) {
	directory := t.TempDir()
	source := filepath.Join(directory, "source.txt")
	if err := os.WriteFile(source, []byte("replacement"), 0o600); err != nil {
		t.Fatal(err)
	}
	remote := newFakeSFTPTransferRemote()
	remote.addFile("/remote/destination.txt", []byte("original"))
	filesystem := newFakeSFTPTransferFileSystem(remote)
	if err := filesystem.Upload(context.Background(), source, "/remote/destination.txt", "upload", nil); err != nil {
		t.Fatal(err)
	}
	if len(remote.created) != 1 {
		t.Fatalf("created paths = %v", remote.created)
	}
	tempName := remote.created[0]
	if tempName == "/remote/destination.txt" || path.Dir(tempName) != "/remote" {
		t.Fatalf("temporary upload path = %q", tempName)
	}
	if !remote.outputs[tempName].closed {
		t.Fatal("output was not closed before commit")
	}
	if remote.renameFrom != tempName || remote.renameTo != "/remote/destination.txt" {
		t.Fatalf("POSIX rename = %q -> %q", remote.renameFrom, remote.renameTo)
	}
	if got := string(remote.files["/remote/destination.txt"]); got != "replacement" {
		t.Fatalf("destination = %q", got)
	}
	if _, exists := remote.files[tempName]; exists || len(remote.removed) != 0 {
		t.Fatalf("temporary file not committed cleanly: files=%v removed=%v", remote.files, remote.removed)
	}
}

func TestSFTPUploadNewFileDoesNotRequirePosixRename(t *testing.T) {
	directory := t.TempDir()
	source := filepath.Join(directory, "source.txt")
	if err := os.WriteFile(source, []byte("new content"), 0o600); err != nil {
		t.Fatal(err)
	}
	remote := newFakeSFTPTransferRemote()
	remote.posixRenameErr = errors.New("must not be called for a new destination")
	if err := newFakeSFTPTransferFileSystem(remote).Upload(context.Background(), source, "/remote/new.txt", "upload", nil); err != nil {
		t.Fatal(err)
	}
	if !remote.standardRenamed || string(remote.files["/remote/new.txt"]) != "new content" {
		t.Fatalf("standard rename was not committed: %+v", remote.files)
	}
}

func TestSFTPUploadPreservesDestinationPermissions(t *testing.T) {
	directory := t.TempDir()
	source := filepath.Join(directory, "source.txt")
	if err := os.WriteFile(source, []byte("replacement"), 0o600); err != nil {
		t.Fatal(err)
	}
	remote := newFakeSFTPTransferRemote()
	remote.addFile("/remote/destination.txt", []byte("original"))
	remote.items["/remote/destination.txt"] = remoteInfo{name: "destination.txt", size: 8, mode: 0o755}
	if err := newFakeSFTPTransferFileSystem(remote).Upload(context.Background(), source, "/remote/destination.txt", "upload", nil); err != nil {
		t.Fatal(err)
	}
	if remote.chmodMode != 0o755 {
		t.Fatalf("temporary upload mode = %o, want 755", remote.chmodMode)
	}
}

func TestSFTPUploadFailurePreservesDestinationAndCleansTemporaryFile(t *testing.T) {
	closeErr := errors.New("output close failed")
	renameErr := errors.New("POSIX rename unsupported")
	for _, test := range []struct {
		name        string
		closeErr    error
		renameErr   error
		cancel      bool
		cancelChmod bool
		wantErr     error
	}{
		{name: "close error", closeErr: closeErr, wantErr: closeErr},
		{name: "atomic rename error", renameErr: renameErr, wantErr: renameErr},
		{name: "cancellation", cancel: true, wantErr: context.Canceled},
		{name: "cancellation during chmod", cancelChmod: true, wantErr: context.Canceled},
	} {
		t.Run(test.name, func(t *testing.T) {
			directory := t.TempDir()
			source := filepath.Join(directory, "source.txt")
			if err := os.WriteFile(source, []byte("replacement"), 0o600); err != nil {
				t.Fatal(err)
			}
			remote := newFakeSFTPTransferRemote()
			remote.closeErr = test.closeErr
			remote.posixRenameErr = test.renameErr
			remote.addFile("/remote/destination.txt", []byte("original"))
			ctx, cancel := context.WithCancel(context.Background())
			if test.cancelChmod {
				remote.chmodHook = cancel
			}
			var progress func(int64, int64)
			if test.cancel {
				progress = func(done, _ int64) {
					if done > 0 {
						cancel()
					}
				}
			}
			err := newFakeSFTPTransferFileSystem(remote).Upload(ctx, source, "/remote/destination.txt", "upload", progress)
			cancel()
			if !errors.Is(err, test.wantErr) {
				t.Fatalf("upload error = %v, want %v", err, test.wantErr)
			}
			if got := string(remote.files["/remote/destination.txt"]); got != "original" {
				t.Fatalf("destination = %q", got)
			}
			if len(remote.created) != 1 || len(remote.removed) != 1 || remote.removed[0] != remote.created[0] {
				t.Fatalf("created = %v, removed = %v", remote.created, remote.removed)
			}
			if _, exists := remote.files[remote.created[0]]; exists {
				t.Fatal("temporary upload remains")
			}
			if test.closeErr != nil || test.cancel {
				if remote.renameTo != "" {
					t.Fatalf("rename attempted after failed copy/close: %q", remote.renameTo)
				}
			}
		})
	}
}

func TestSFTPDownloadCancellationPreservesDestination(t *testing.T) {
	directory := t.TempDir()
	destination := filepath.Join(directory, "destination.txt")
	if err := os.WriteFile(destination, []byte("original"), 0o600); err != nil {
		t.Fatal(err)
	}
	remote := newFakeSFTPTransferRemote()
	remote.addFile("/remote/source.txt", []byte("replacement"))
	ctx, cancel := context.WithCancel(context.Background())
	err := newFakeSFTPTransferFileSystem(remote).Download(ctx, "/remote/source.txt", destination, "download", func(done, _ int64) {
		if done > 0 {
			cancel()
		}
	})
	cancel()
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("download error = %v", err)
	}
	data, err := os.ReadFile(destination)
	if err != nil || string(data) != "original" {
		t.Fatalf("destination = %q, err = %v", data, err)
	}
	assertNoTemporaryFiles(t, directory, ".lucasterm-download-*")
}

func TestSFTPDownloadCommitsTemporaryFile(t *testing.T) {
	directory := t.TempDir()
	destination := filepath.Join(directory, "destination.txt")
	if err := os.WriteFile(destination, []byte("original"), 0o600); err != nil {
		t.Fatal(err)
	}
	remote := newFakeSFTPTransferRemote()
	remote.addFile("/remote/source.txt", []byte("replacement"))
	if err := newFakeSFTPTransferFileSystem(remote).Download(context.Background(), "/remote/source.txt", destination, "download", nil); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(destination)
	if err != nil || string(data) != "replacement" {
		t.Fatalf("destination = %q, err = %v", data, err)
	}
	assertNoTemporaryFiles(t, directory, ".lucasterm-download-*")
}
