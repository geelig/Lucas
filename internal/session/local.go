package session

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"sync"
	"syscall"
	"time"

	"github.com/creack/pty"
	"hamel/internal/store"
)

func NewLocalFactory() Factory {
	return func(profile store.Profile) Connector { return NewLocalConnector(profile) }
}

func NewLocalConnector(profile store.Profile) Connector {
	return &localConnector{profile: profile}
}

type localConnector struct {
	profile store.Profile
}

func (c *localConnector) Connect(ctx context.Context, options ConnectOptions, _ Hooks) (Connection, FileSystem, error) {
	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}
	shell := c.profile.Shell
	if shell == "" {
		shell = os.Getenv("SHELL")
	}
	if shell == "" {
		shell = "/bin/sh"
	}
	command := exec.Command(shell)
	if c.profile.Directory != "" {
		directory, err := cleanLocalPath(c.profile.Directory)
		if err != nil {
			return nil, nil, err
		}
		info, err := os.Stat(directory)
		if err != nil {
			return nil, nil, err
		}
		if !info.IsDir() {
			return nil, nil, fmt.Errorf("not a directory: %s", directory)
		}
		command.Dir = directory
	}
	command.Env = append(os.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor")
	cols, rows, err := terminalSize(options)
	if err != nil {
		return nil, nil, err
	}
	terminal, err := pty.StartWithSize(command, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
	if err != nil {
		return nil, nil, err
	}
	connection := &localConnection{terminal: terminal, command: command, waitDone: make(chan struct{})}
	go func() {
		connection.waitErr = command.Wait()
		close(connection.waitDone)
	}()
	return connection, NewLocalFS(), nil
}

func terminalSize(options ConnectOptions) (int, int, error) {
	cols, rows := options.Cols, options.Rows
	if cols == 0 {
		cols = 80
	}
	if rows == 0 {
		rows = 24
	}
	if cols < 1 || rows < 1 || cols > 65535 || rows > 65535 {
		return 0, 0, errors.New("invalid terminal size")
	}
	return cols, rows, nil
}

type localConnection struct {
	terminal *os.File
	command  *exec.Cmd
	closeOne sync.Once
	closeErr error
	waitDone chan struct{}
	waitErr  error
}

func (c *localConnection) Read(data []byte) (int, error)  { return c.terminal.Read(data) }
func (c *localConnection) Write(data []byte) (int, error) { return c.terminal.Write(data) }
func (c *localConnection) Resize(cols, rows int) error {
	if cols < 1 || rows < 1 || cols > 65535 || rows > 65535 {
		return errors.New("invalid terminal size")
	}
	return pty.Setsize(c.terminal, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
}

func (c *localConnection) Close() error {
	c.closeOne.Do(func() {
		select {
		case <-c.waitDone:
			// The child has already been reaped; signaling its Process handle
			// now would be both unnecessary and potentially misleading.
		default:
			if c.command.Process != nil {
				_ = c.command.Process.Signal(syscall.SIGHUP)
			}
		}
		c.closeErr = c.terminal.Close()
		select {
		case <-c.waitDone:
		case <-time.After(2 * time.Second):
			if c.command.Process != nil {
				_ = c.command.Process.Kill()
			}
			<-c.waitDone
		}
	})
	return c.closeErr
}

func (c *localConnection) Wait() error {
	<-c.waitDone
	return c.waitErr
}
