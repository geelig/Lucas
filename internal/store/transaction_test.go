package store

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func readStorePair(t *testing.T, dir string) (profiles, secrets []byte) {
	t.Helper()
	var err error
	profiles, err = os.ReadFile(filepath.Join(dir, profilesFileName))
	if err != nil {
		t.Fatal(err)
	}
	secrets, err = os.ReadFile(filepath.Join(dir, credentialsFileName))
	if err != nil {
		t.Fatal(err)
	}
	return profiles, secrets
}

func writeRollbackFixture(t *testing.T, s *Store, profiles, secrets []byte) {
	t.Helper()
	data, err := encodeTransaction(s.key, storeTransaction{Profiles: profiles, Credentials: secrets})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(s.Directory(), transactionFileName), data, 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestSaveProfileCredentialFailureDoesNotPartiallyPersist(t *testing.T) {
	s, root := testStore(t)
	p := Profile{ID: "server", Name: "Before", Protocol: "ssh", Host: "before.invalid", Password: "before-secret", Passphrase: "before-phrase"}
	if err := s.SaveProfile(p); err != nil {
		t.Fatal(err)
	}
	beforeProfiles, beforeSecrets := readStorePair(t, s.Directory())
	path := filepath.Join(s.Directory(), credentialsFileName)
	backup := filepath.Join(root, "credentials-backup")
	if err := os.Rename(path, backup); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(path, 0o700); err != nil {
		t.Fatal(err)
	}
	p.Name, p.Host, p.Password, p.Passphrase = "After", "after.invalid", "after-secret", "after-phrase"
	if err := s.SaveProfile(p); err == nil {
		t.Fatal("expected credential write failure")
	}
	if got, ok := s.Profile(p.ID); !ok || got.Name != "Before" || got.Password != "before-secret" || got.Passphrase != "before-phrase" {
		t.Error("failed save changed in-memory state")
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(backup, path); err != nil {
		t.Fatal(err)
	}
	afterProfiles, afterSecrets := readStorePair(t, s.Directory())
	if !bytes.Equal(afterProfiles, beforeProfiles) || !bytes.Equal(afterSecrets, beforeSecrets) {
		t.Error("failed save partially changed persisted pair")
	}
	reopened, err := NewAt(s.Directory(), filepath.Join(root, "missing.json"))
	if err != nil {
		t.Fatal(err)
	}
	if got, ok := reopened.Profile(p.ID); !ok || got.Name != "Before" || got.Host != "before.invalid" || got.Password != "before-secret" || got.Passphrase != "before-phrase" {
		t.Error("reopened store contains a mixed generation")
	}
}

func TestSaveProfilesPersistenceFailureLeavesNoPartialBatch(t *testing.T) {
	s, root := testStore(t)
	if err := s.SaveProfile(Profile{ID: "existing", Name: "Existing", Protocol: "ssh", Password: "existing-secret"}); err != nil {
		t.Fatal(err)
	}
	beforeProfiles, beforeSecrets := readStorePair(t, s.Directory())
	credentialPath := filepath.Join(s.Directory(), credentialsFileName)
	backup := filepath.Join(root, "credentials-backup")
	if err := os.Rename(credentialPath, backup); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(credentialPath, 0o700); err != nil {
		t.Fatal(err)
	}
	err := s.SaveProfiles([]Profile{
		{ID: "first", Name: "First", Protocol: "ssh", Password: "first-secret"},
		{ID: "second", Name: "Second", Protocol: "ssh", Password: "second-secret"},
	})
	if err == nil {
		t.Fatal("expected batch persistence failure")
	}
	if got := len(s.Snapshot().Profiles); got != 1 {
		t.Fatalf("failed batch changed in-memory profile count to %d", got)
	}
	if _, ok := s.Profile("first"); ok {
		t.Fatal("failed batch retained an in-memory profile")
	}
	afterProfiles, err := os.ReadFile(filepath.Join(s.Directory(), profilesFileName))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(afterProfiles, beforeProfiles) {
		t.Fatal("failed batch partially changed profiles.json")
	}
	if err := os.Remove(credentialPath); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(backup, credentialPath); err != nil {
		t.Fatal(err)
	}
	reopened, err := NewAt(s.Directory(), filepath.Join(root, "missing.json"))
	if err != nil {
		t.Fatal(err)
	}
	if got := len(reopened.Snapshot().Profiles); got != 1 {
		t.Fatalf("reopened store contains %d profiles, want 1", got)
	}
	if got, ok := reopened.Profile("existing"); !ok || got.Password != "existing-secret" {
		t.Fatalf("existing profile or credential changed: %+v, %v", got, ok)
	}
	afterSecrets, err := os.ReadFile(credentialPath)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(afterSecrets, beforeSecrets) {
		t.Fatal("failed batch changed credentials.json after recovery")
	}
}

func TestWriteStorePairWriteFailuresRestoreOriginalBytes(t *testing.T) {
	for _, failure := range []string{"profiles", "credentials", "credentials after rename"} {
		t.Run(failure, func(t *testing.T) {
			s, root := testStore(t)
			p := Profile{ID: "server", Name: "Before", Protocol: "ssh", Password: "before-secret"}
			if err := s.SaveProfile(p); err != nil {
				t.Fatal(err)
			}
			oldProfiles, oldCredentials := readStorePair(t, s.Directory())
			p.Name, p.Password = "After", "after-secret"
			if err := s.SaveProfile(p); err != nil {
				t.Fatal(err)
			}
			newProfiles, newCredentials := readStorePair(t, s.Directory())
			for name, data := range map[string][]byte{profilesFileName: oldProfiles, credentialsFileName: oldCredentials} {
				if err := os.WriteFile(filepath.Join(s.Directory(), name), data, 0o600); err != nil {
					t.Fatal(err)
				}
			}
			injected := errors.New("injected write failure")
			calls := 0
			write := func(path string, data []byte, mode os.FileMode) error {
				calls++
				journalPath := filepath.Join(s.Directory(), transactionFileName)
				info, err := os.Stat(journalPath)
				if err != nil {
					t.Fatal("transaction journal missing before file write")
				}
				if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
					t.Errorf("journal permissions = %o", info.Mode().Perm())
				}
				journal, err := os.ReadFile(journalPath)
				if err != nil {
					t.Fatal(err)
				}
				if bytes.Contains(journal, []byte("before-secret")) || bytes.Contains(journal, []byte("after-secret")) {
					t.Error("journal contains plaintext credentials")
				}
				if filepath.Base(path) == profilesFileName && failure == "profiles" {
					return injected
				}
				if filepath.Base(path) == credentialsFileName {
					profiles, credentials := readStorePair(t, s.Directory())
					if !bytes.Equal(profiles, newProfiles) || !bytes.Equal(credentials, oldCredentials) {
						t.Fatal("second write did not follow a successful first write")
					}
					if failure == "credentials after rename" {
						if err := writeFileAtomic(path, data, mode); err != nil {
							t.Fatal(err)
						}
					}
					return injected
				}
				return writeFileAtomic(path, data, mode)
			}
			if err := writeStorePair(s.Directory(), s.key, newProfiles, newCredentials, write); !errors.Is(err, injected) {
				t.Fatalf("write error = %v, want injected failure", err)
			}
			wantCalls := 2
			if failure == "profiles" {
				wantCalls = 1
			}
			if calls != wantCalls {
				t.Errorf("write calls = %d, want %d", calls, wantCalls)
			}
			profiles, credentials := readStorePair(t, s.Directory())
			if !bytes.Equal(profiles, oldProfiles) || !bytes.Equal(credentials, oldCredentials) {
				t.Error("failed transaction did not restore original pair")
			}
			reopened, err := NewAt(s.Directory(), filepath.Join(root, "missing.json"))
			if err != nil {
				t.Fatal(err)
			}
			if got, ok := reopened.Profile(p.ID); !ok || got.Name != "Before" || got.Password != "before-secret" {
				t.Error("failed transaction survived reopening")
			}
			if err := reopened.SaveProfile(p); err != nil {
				t.Fatal(err)
			}
			if _, err := os.Stat(filepath.Join(s.Directory(), transactionFileName)); !os.IsNotExist(err) {
				t.Errorf("committed journal still exists: %v", err)
			}
		})
	}
}

func TestWriteStorePairSecondRenameFailureRetainsRecoveryJournal(t *testing.T) {
	s, root := testStore(t)
	p := Profile{ID: "server", Name: "Before", Protocol: "ssh", Password: "before-secret"}
	if err := s.SaveProfile(p); err != nil {
		t.Fatal(err)
	}
	oldProfiles, oldCredentials := readStorePair(t, s.Directory())
	newProfiles := bytes.Replace(oldProfiles, []byte("Before"), []byte("After"), 1)
	credentialPath := filepath.Join(s.Directory(), credentialsFileName)
	backup := filepath.Join(root, "credentials-backup")
	write := func(path string, data []byte, mode os.FileMode) error {
		if filepath.Base(path) == credentialsFileName {
			profiles, _ := readStorePair(t, s.Directory())
			if !bytes.Equal(profiles, newProfiles) {
				t.Fatal("first file was not written")
			}
			if err := os.Rename(path, backup); err != nil {
				t.Fatal(err)
			}
			if err := os.Mkdir(path, 0o700); err != nil {
				t.Fatal(err)
			}
		}
		return writeFileAtomic(path, data, mode)
	}
	if err := writeStorePair(s.Directory(), s.key, newProfiles, oldCredentials, write); err == nil {
		t.Fatal("expected second rename and rollback failure")
	}
	if _, err := os.Stat(filepath.Join(s.Directory(), transactionFileName)); err != nil {
		t.Fatal("failed recovery discarded journal")
	}
	if _, err := NewAt(s.Directory(), filepath.Join(root, "missing.json")); err == nil {
		t.Fatal("blocked recovery opened an inconsistent store")
	}
	p.Name = "Must not save"
	if err := s.SaveProfile(p); err == nil {
		t.Fatal("blocked recovery allowed another save")
	}
	if err := os.Remove(credentialPath); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(backup, credentialPath); err != nil {
		t.Fatal(err)
	}
	reopened, err := NewAt(s.Directory(), filepath.Join(root, "missing.json"))
	if err != nil {
		t.Fatal(err)
	}
	profiles, credentials := readStorePair(t, s.Directory())
	if !bytes.Equal(profiles, oldProfiles) || !bytes.Equal(credentials, oldCredentials) {
		t.Error("startup failed to restore original bytes after obstruction was removed")
	}
	if got, ok := reopened.Profile(p.ID); !ok || got.Name != "Before" || got.Password != "before-secret" {
		t.Error("startup recovered a mixed generation")
	}
}

func TestStartupRecoversUncommittedPair(t *testing.T) {
	for _, stage := range []string{"prepared", "profiles only", "credentials only", "both written", "interrupted recovery"} {
		t.Run(stage, func(t *testing.T) {
			s, root := testStore(t)
			p := Profile{ID: "server", Name: "Before", Protocol: "ssh", Password: "before-secret", Passphrase: "before-phrase"}
			if err := s.SaveProfile(p); err != nil {
				t.Fatal(err)
			}
			oldProfiles, oldSecrets := readStorePair(t, s.Directory())
			p.Name, p.Password, p.Passphrase = "After", "after-secret", "after-phrase"
			if err := s.SaveProfile(p); err != nil {
				t.Fatal(err)
			}
			newProfiles, newSecrets := readStorePair(t, s.Directory())
			profiles, secrets := oldProfiles, oldSecrets
			switch stage {
			case "profiles only":
				profiles = newProfiles
			case "credentials only", "interrupted recovery":
				secrets = newSecrets
			case "both written":
				profiles, secrets = newProfiles, newSecrets
			}
			for name, data := range map[string][]byte{profilesFileName: profiles, credentialsFileName: secrets} {
				if err := os.WriteFile(filepath.Join(s.Directory(), name), data, 0o600); err != nil {
					t.Fatal(err)
				}
			}
			if stage == "interrupted recovery" {
				if err := os.Remove(filepath.Join(s.Directory(), profilesFileName)); err != nil {
					t.Fatal(err)
				}
			}
			writeRollbackFixture(t, s, oldProfiles, oldSecrets)
			for attempt := 0; attempt < 2; attempt++ {
				reopened, err := NewAt(s.Directory(), filepath.Join(root, "missing.json"))
				if err != nil {
					t.Fatal(err)
				}
				if got, ok := reopened.Profile(p.ID); !ok || got.Name != "Before" || got.Password != "before-secret" || got.Passphrase != "before-phrase" {
					t.Error("startup did not recover the complete old generation")
				}
			}
			gotProfiles, gotSecrets := readStorePair(t, s.Directory())
			if !bytes.Equal(gotProfiles, oldProfiles) || !bytes.Equal(gotSecrets, oldSecrets) {
				t.Error("recovery did not restore exact original bytes")
			}
			if _, err := os.Stat(filepath.Join(s.Directory(), transactionFileName)); !os.IsNotExist(err) {
				t.Errorf("recovered journal still exists: %v", err)
			}
		})
	}
}

func TestStartupRecoversInterruptedInitialization(t *testing.T) {
	s, root := testStore(t)
	if err := s.SaveProfile(Profile{ID: "uncommitted", Protocol: "ssh", Password: "uncommitted-secret"}); err != nil {
		t.Fatal(err)
	}
	writeRollbackFixture(t, s, nil, nil)
	reopened, err := NewAt(s.Directory(), filepath.Join(root, "missing.json"))
	if err != nil {
		t.Fatal(err)
	}
	if len(reopened.Snapshot().Profiles) != 0 {
		t.Error("uncommitted initialization survived recovery")
	}
	if len(reopened.secrets) != 0 {
		t.Error("uncommitted credentials survived recovery")
	}
}

func TestStartupRejectsInvalidTransaction(t *testing.T) {
	for _, invalid := range []string{"malformed", "unsupported version", "tampered ciphertext"} {
		t.Run(invalid, func(t *testing.T) {
			s, root := testStore(t)
			beforeProfiles, beforeSecrets := readStorePair(t, s.Directory())
			data := []byte("{")
			switch invalid {
			case "unsupported version":
				data = []byte(`{"version":99}`)
			case "tampered ciphertext":
				encoded, err := encodeTransaction(s.key, storeTransaction{})
				if err != nil {
					t.Fatal(err)
				}
				var envelope transactionEnvelope
				if err := json.Unmarshal(encoded, &envelope); err != nil {
					t.Fatal(err)
				}
				envelope.Ciphertext[len(envelope.Ciphertext)-1] ^= 1
				data, err = json.Marshal(envelope)
				if err != nil {
					t.Fatal(err)
				}
			}
			path := filepath.Join(s.Directory(), transactionFileName)
			if err := os.WriteFile(path, data, 0o600); err != nil {
				t.Fatal(err)
			}
			if _, err := NewAt(s.Directory(), filepath.Join(root, "missing.json")); err == nil {
				t.Error("invalid transaction was ignored")
			}
			afterProfiles, afterSecrets := readStorePair(t, s.Directory())
			if !bytes.Equal(beforeProfiles, afterProfiles) || !bytes.Equal(beforeSecrets, afterSecrets) {
				t.Error("invalid journal changed store files")
			}
			if after, err := os.ReadFile(path); err != nil || !bytes.Equal(after, data) {
				t.Errorf("invalid journal was not retained: %v", err)
			}
		})
	}
}

func TestStoreTransactionEncryptsLegacyProfiles(t *testing.T) {
	s, _ := testStore(t)
	dir := s.Directory()
	legacy := []byte(`{"profiles":[{"id":"legacy","protocol":"ssh","password":"legacy-plaintext"}]}`)
	profilesPath := filepath.Join(dir, profilesFileName)
	if err := os.WriteFile(profilesPath, legacy, 0o600); err != nil {
		t.Fatal(err)
	}
	_, credentials := readStorePair(t, dir)
	injected := errors.New("injected credentials write failure")
	write := func(path string, data []byte, mode os.FileMode) error {
		if filepath.Base(path) != credentialsFileName {
			return writeFileAtomic(path, data, mode)
		}
		journal, err := os.ReadFile(filepath.Join(dir, transactionFileName))
		if err != nil {
			t.Fatal(err)
		}
		if bytes.Contains(journal, []byte("legacy-plaintext")) || bytes.Contains(journal, []byte(base64.StdEncoding.EncodeToString(legacy))) {
			t.Error("legacy profile backup is not encrypted")
		}
		return injected
	}
	if err := writeStorePair(dir, s.key, []byte("{}"), credentials, write); !errors.Is(err, injected) {
		t.Fatalf("write error = %v, want injected failure", err)
	}
	if restored, err := os.ReadFile(profilesPath); err != nil || !bytes.Equal(restored, legacy) {
		t.Errorf("could not restore legacy profiles: %v", err)
	}
}
