//go:build !darwin

package session

import (
	"context"
	"errors"
)

// WorkingDirectory is only implemented where the kernel exposes process cwd
// without helper binaries. Elsewhere the panel keeps its last known directory.
func (c *localConnection) WorkingDirectory(context.Context) (string, error) {
	return "", errors.New("local cwd observation is not supported on this platform")
}
