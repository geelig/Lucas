//go:build darwin

package session

import (
	"context"
	"errors"
	"unsafe"

	"golang.org/x/sys/unix"
)

// procCwd calls proc_pidinfo(PROC_PIDVNODEPATHINFO) — the same kernel query
// lsof uses — and returns the process's current working directory. It is
// read-only, needs no helper binary, and works for our own child processes.
func procCwd(pid int) (string, error) {
	const (
		procInfoCallPidInfo  = 2 // proc_info callnum: PROC_INFO_CALL_PIDINFO
		procPidVnodePathInfo = 9 // flavor: PROC_PIDVNODEPATHINFO
		maxPathLen           = 1024
		vnodeInfoSize        = 152                        // struct vnode_info
		vnodePathSize        = vnodeInfoSize + maxPathLen // struct vnode_info_path
		pathInfoSize         = 2 * vnodePathSize          // struct proc_vnodepathinfo
	)
	buffer := make([]byte, pathInfoSize)
	n, _, errno := unix.Syscall6(unix.SYS_PROC_INFO, uintptr(procInfoCallPidInfo),
		uintptr(pid), uintptr(procPidVnodePathInfo), 0, uintptr(unsafe.Pointer(&buffer[0])), uintptr(len(buffer)))
	if errno != 0 {
		return "", errno
	}
	if n < vnodePathSize {
		return "", errors.New("proc_pidinfo returned no path info")
	}
	// pvi_cdir.vip_path follows the first vnode_info.
	path := buffer[vnodeInfoSize:vnodePathSize]
	end := 0
	for end < len(path) && path[end] != 0 {
		end++
	}
	if end == 0 || path[0] != '/' {
		return "", errors.New("process has no absolute working directory")
	}
	return string(path[:end]), nil
}

// WorkingDirectory reports the real cwd of the local shell's foreground
// process group, straight from the kernel. Like the SSH implementation this
// never simulates input and never parses command text.
func (c *localConnection) WorkingDirectory(ctx context.Context) (string, error) {
	if c == nil || c.terminal == nil || c.command == nil || c.command.Process == nil {
		return "", errors.New("local terminal is not available")
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	pid := c.command.Process.Pid
	if foreground, err := unix.IoctlGetInt(int(c.terminal.Fd()), unix.TIOCGPGRP); err == nil && foreground > 0 {
		pid = foreground
	}
	cwd, err := procCwd(pid)
	if err != nil && pid != c.command.Process.Pid {
		cwd, err = procCwd(c.command.Process.Pid)
	}
	return cwd, err
}
