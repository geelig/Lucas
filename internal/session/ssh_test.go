package session

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/pem"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/crypto/ssh"
	"lucas/internal/store"
)

type testAddr string

func (a testAddr) Network() string { return "tcp" }
func (a testAddr) String() string  { return string(a) }

func testPublicKey(t *testing.T) ssh.PublicKey {
	t.Helper()
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(private)
	if err != nil {
		t.Fatal(err)
	}
	return signer.PublicKey()
}

func TestKnownHostsAcceptsNewAndRejectsChanged(t *testing.T) {
	path := filepath.Join(t.TempDir(), "known_hosts")
	callback, err := newHostKeyCallback(path, func(_, _ string) (bool, error) { return true, nil })
	if err != nil {
		t.Fatal(err)
	}
	address := testAddr("example.test:22")
	key := testPublicKey(t)
	if err := callback(address.String(), address, key); err != nil {
		t.Fatalf("first trust: %v", err)
	}
	if err := callback(address.String(), address, key); err != nil {
		t.Fatalf("trusted key: %v", err)
	}
	if err := callback(address.String(), address, testPublicKey(t)); !errors.Is(err, ErrHostKeyChanged) {
		t.Fatalf("changed key error = %v", err)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("known_hosts mode = %o", info.Mode().Perm())
	}
}

func TestKnownHostsRequiresConfirmation(t *testing.T) {
	path := filepath.Join(t.TempDir(), "known_hosts")
	callback, err := newHostKeyCallback(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := callback("example.test", testAddr("example.test:22"), testPublicKey(t)); !errors.Is(err, ErrHostKeyUnknown) {
		t.Fatalf("unknown key without confirmation = %v", err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("declined key was written")
	}
	called := false
	callback, _ = newHostKeyCallback(path, func(host, fingerprint string) (bool, error) {
		called = true
		if host == "" || !strings.HasPrefix(fingerprint, "SHA256:") {
			t.Fatalf("bad confirmation: %q %q", host, fingerprint)
		}
		return true, nil
	})
	if err := callback("example.test", testAddr("example.test:22"), testPublicKey(t)); err != nil {
		t.Fatal(err)
	}
	if !called {
		t.Fatal("confirmation not called")
	}
}

func TestInteractiveAuthenticationAlias(t *testing.T) {
	connector := &sshConnector{profile: store.Profile{Username: "alice", Host: "example.test", Auth: "interactive"}}
	config, cleanup, err := connector.clientConfig(context.Background(), Hooks{Prompt: func(_, _ string, _ bool) (string, error) { return "answer", nil }})
	if err != nil {
		t.Fatal(err)
	}
	defer cleanup()
	if len(config.Auth) != 1 {
		t.Fatalf("auth methods = %d", len(config.Auth))
	}
}

func TestPrivateKeyWithAndWithoutPassphrase(t *testing.T) {
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	block, err := ssh.MarshalPrivateKey(private, "")
	if err != nil {
		t.Fatal(err)
	}
	plainPath := filepath.Join(t.TempDir(), "id_ed25519")
	if err := os.WriteFile(plainPath, pem.EncodeToMemory(block), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := loadPrivateKey(plainPath, ""); err != nil {
		t.Fatal(err)
	}
	encryptedBlock, err := ssh.MarshalPrivateKeyWithPassphrase(private, "", []byte("secret"))
	if err != nil {
		t.Fatal(err)
	}
	encryptedPath := filepath.Join(t.TempDir(), "id_ed25519_encrypted")
	if err := os.WriteFile(encryptedPath, pem.EncodeToMemory(encryptedBlock), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := loadPrivateKey(encryptedPath, "wrong"); err == nil {
		t.Fatal("expected wrong passphrase to fail")
	}
	if _, err := loadPrivateKey(encryptedPath, "secret"); err != nil {
		t.Fatal(err)
	}
}

func TestKeyboardInteractiveUsesPrompt(t *testing.T) {
	challenge := keyboardInteractiveChallenge("fallback", Hooks{
		Prompt: func(_ string, prompt string, echo bool) (string, error) {
			if prompt != "OTP:" || echo {
				t.Fatalf("unexpected prompt %q echo=%v", prompt, echo)
			}
			return "123456", nil
		},
	})
	answers, err := challenge("", "", []string{"OTP:"}, []bool{false})
	if err != nil || len(answers) != 1 || answers[0] != "123456" {
		t.Fatalf("answers = %v, %v", answers, err)
	}
}

func TestJumpRequiresInjectedResolver(t *testing.T) {
	connector := &sshConnector{profile: store.Profile{Host: "unused", JumpID: "jump"}}
	_, err := connector.openClient(context.Background(), Hooks{}, nil, 0)
	if err == nil {
		t.Fatal("expected missing jump resolver error")
	}
}
