package session

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"

	"github.com/pkg/sftp"
)

type sftpBackend interface {
	Getwd() (string, error)
	ReadDir(string) ([]os.FileInfo, error)
	MkdirAll(string) error
	Rename(string, string) error
	Remove(string) error
	RemoveDirectory(string) error
	Stat(string) (os.FileInfo, error)
	Lstat(string) (os.FileInfo, error)
	Open(string) (*sftp.File, error)
	Create(string) (*sftp.File, error)
	Chmod(string, os.FileMode) error
}

type sftpFile interface {
	io.Reader
	io.Writer
	io.Closer
	Stat() (os.FileInfo, error)
}

type sftpFileSystem struct {
	client     sftpBackend
	transfers  transferTracker
	openFile   func(string) (sftpFile, error)
	createFile func(string) (sftpFile, error)
}

func NewSFTPFileSystem(client *sftp.Client) FileSystem {
	return &sftpFileSystem{client: client}
}

func (f *sftpFileSystem) open(name string) (sftpFile, error) {
	if f.openFile != nil {
		return f.openFile(name)
	}
	return f.client.Open(name)
}

func (f *sftpFileSystem) create(name string) (sftpFile, error) {
	if f.createFile != nil {
		return f.createFile(name)
	}
	return f.client.Create(name)
}

func cleanRemotePath(name string) string {
	if name == "" {
		return "."
	}
	return path.Clean(name)
}

func remotePath(name string) (string, error) {
	if strings.IndexByte(name, 0) >= 0 {
		return "", errors.New("path contains NUL")
	}
	return cleanRemotePath(name), nil
}

func (f *sftpFileSystem) Home(ctx context.Context) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	name, err := f.client.Getwd()
	if err != nil {
		return "", err
	}
	return cleanRemotePath(name), nil
}

func (f *sftpFileSystem) List(ctx context.Context, name string) (Listing, error) {
	if err := ctx.Err(); err != nil {
		return Listing{}, err
	}
	name, err := remotePath(name)
	if err != nil {
		return Listing{}, err
	}
	items, err := f.client.ReadDir(name)
	if err != nil {
		return Listing{}, err
	}
	result := Listing{Path: name, Entries: make([]Entry, 0, len(items))}
	for _, item := range items {
		if err := ctx.Err(); err != nil {
			return Listing{}, err
		}
		result.Entries = append(result.Entries, sftpFileEntry(item.Name(), path.Join(name, item.Name()), item))
	}
	sort.Slice(result.Entries, func(i, j int) bool { return result.Entries[i].Name < result.Entries[j].Name })
	return result, nil
}

func sftpFileEntry(name, fullPath string, info os.FileInfo) Entry {
	entry := fileEntry(name, fullPath, info)
	uid, gid, ok := sftpOwnership(info)
	if !ok {
		return entry
	}
	entry.Owner = sftpIDName(uid)
	entry.Group = sftpIDName(gid)
	return entry
}

func sftpOwnership(info os.FileInfo) (uint32, uint32, bool) {
	if stat, ok := info.Sys().(*sftp.FileStat); ok && stat != nil {
		return stat.UID, stat.GID, true
	}
	if ids, ok := info.(sftp.FileInfoUidGid); ok {
		return ids.Uid(), ids.Gid(), true
	}
	return 0, 0, false
}

func sftpIDName(id uint32) string {
	if id == 0 {
		return "root"
	}
	return strconv.FormatUint(uint64(id), 10)
}

func (f *sftpFileSystem) Mkdir(ctx context.Context, name string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	name, err := remotePath(name)
	if err != nil {
		return err
	}
	return f.client.MkdirAll(name)
}

func (f *sftpFileSystem) Rename(ctx context.Context, oldName, newName string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	oldName, err := remotePath(oldName)
	if err != nil {
		return err
	}
	newName, err = remotePath(newName)
	if err != nil {
		return err
	}
	return f.client.Rename(oldName, newName)
}

func (f *sftpFileSystem) Delete(ctx context.Context, name string, recursive bool) error {
	if name == "" {
		return errors.New("path is required")
	}
	name, err := remotePath(name)
	if err != nil {
		return err
	}
	return f.delete(ctx, name, recursive)
}

func (f *sftpFileSystem) delete(ctx context.Context, name string, recursive bool) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	info, err := f.client.Lstat(name)
	if err != nil {
		return err
	}
	if info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
		return f.client.Remove(name)
	}
	if !recursive {
		return f.client.RemoveDirectory(name)
	}
	items, err := f.client.ReadDir(name)
	if err != nil {
		return err
	}
	for _, item := range items {
		if err := f.delete(ctx, path.Join(name, item.Name()), true); err != nil {
			return err
		}
	}
	return f.client.RemoveDirectory(name)
}

// Upload copies a local file to a remote SFTP path. Download reverses the
// direction. A directory destination receives the source's base name.
func (f *sftpFileSystem) Upload(ctx context.Context, source, destination, transferID string, progress func(int64, int64)) error {
	ctx, err := f.transfers.begin(ctx, transferID)
	if err != nil {
		return err
	}
	defer f.transfers.end(transferID)
	source, err = cleanLocalPath(source)
	if err != nil {
		return err
	}
	destination, err = remotePath(destination)
	if err != nil {
		return err
	}
	input, err := os.Open(source)
	if err != nil {
		return err
	}
	defer input.Close()
	info, err := input.Stat()
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("source is not a regular file: %s", source)
	}
	if destinationInfo, statErr := f.client.Stat(destination); statErr == nil && destinationInfo.IsDir() {
		destination = path.Join(destination, filepath.Base(source))
	} else if statErr != nil && !os.IsNotExist(statErr) {
		return statErr
	}
	mode := os.FileMode(0o600)
	if destinationInfo, statErr := f.client.Stat(destination); statErr == nil {
		mode = destinationInfo.Mode().Perm()
	} else if !os.IsNotExist(statErr) {
		return statErr
	}
	tempName, err := remoteTransferTempPath(destination)
	if err != nil {
		return err
	}
	output, err := f.create(tempName)
	if err != nil {
		return err
	}
	committed := false
	defer func() {
		_ = output.Close()
		if !committed {
			_ = f.client.Remove(tempName)
		}
	}()
	f.transfers.setFiles(transferID, input, output)
	_, copyErr := copyWithProgress(ctx, input, output, info.Size(), progress)
	closeErr := output.Close()
	if err := errors.Join(copyErr, closeErr); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := f.client.Chmod(tempName, mode); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if _, statErr := f.client.Stat(destination); os.IsNotExist(statErr) {
		// Standard SFTP rename is sufficient when no destination can be lost.
		if err := f.client.Rename(tempName, destination); err != nil {
			return fmt.Errorf("atomic SFTP rename %q: %w", destination, err)
		}
	} else if statErr != nil {
		return statErr
	} else {
		renamer, ok := f.client.(interface{ PosixRename(string, string) error })
		if !ok {
			return fmt.Errorf("atomic SFTP replace %q: POSIX rename extension is unavailable", destination)
		}
		if err := renamer.PosixRename(tempName, destination); err != nil {
			return fmt.Errorf("atomic SFTP replace %q: %w", destination, err)
		}
	}
	committed = true
	return nil
}

func (f *sftpFileSystem) Download(ctx context.Context, source, destination, transferID string, progress func(int64, int64)) error {
	ctx, err := f.transfers.begin(ctx, transferID)
	if err != nil {
		return err
	}
	defer f.transfers.end(transferID)
	source, err = remotePath(source)
	if err != nil {
		return err
	}
	destination, err = cleanLocalPath(destination)
	if err != nil {
		return err
	}
	input, err := f.open(source)
	if err != nil {
		return err
	}
	defer input.Close()
	info, err := input.Stat()
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("source is not a regular file: %s", source)
	}
	if destinationInfo, statErr := os.Stat(destination); statErr == nil && destinationInfo.IsDir() {
		destination = filepath.Join(destination, path.Base(source))
	} else if statErr != nil && !os.IsNotExist(statErr) {
		return statErr
	}
	mode, err := replacementFileMode(destination)
	if err != nil {
		return err
	}
	output, err := os.CreateTemp(filepath.Dir(destination), ".lucasterm-download-*")
	if err != nil {
		return err
	}
	tempName := output.Name()
	committed := false
	defer func() {
		_ = output.Close()
		if !committed {
			_ = os.Remove(tempName)
		}
	}()
	f.transfers.setFiles(transferID, input, output)
	_, copyErr := copyWithProgress(ctx, input, output, info.Size(), progress)
	chmodErr := output.Chmod(mode)
	closeErr := output.Close()
	if err := errors.Join(copyErr, chmodErr, closeErr); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := os.Rename(tempName, destination); err != nil {
		return err
	}
	committed = true
	return nil
}

func remoteTransferTempPath(destination string) (string, error) {
	var suffix [16]byte
	if _, err := rand.Read(suffix[:]); err != nil {
		return "", fmt.Errorf("create temporary remote path: %w", err)
	}
	name := ".lucasterm-transfer-" + hex.EncodeToString(suffix[:])
	return path.Join(path.Dir(destination), name), nil
}

func (f *sftpFileSystem) Cancel(transferID string) error {
	return f.transfers.Cancel(transferID)
}
