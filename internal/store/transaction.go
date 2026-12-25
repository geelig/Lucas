package store

import (
	"crypto/aes"
	"crypto/cipher"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
)

const (
	transactionFileName      = ".store-transaction.json"
	transactionVersion       = 1
	transactionContext       = "lucasterm/store-transaction/v1"
	legacyTransactionContext = "lucas/store-transaction/v1"
)

type storeTransaction struct {
	Profiles    []byte `json:"profiles"`
	Credentials []byte `json:"credentials"`
}

type transactionEnvelope struct {
	Version    int    `json:"version"`
	Ciphertext []byte `json:"ciphertext"`
}

func transactionCipher(key []byte) (cipher.AEAD, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCMWithRandomNonce(block)
}

func encodeTransaction(key []byte, transaction storeTransaction) ([]byte, error) {
	data, err := json.Marshal(transaction)
	if err != nil {
		return nil, err
	}
	gcm, err := transactionCipher(key)
	if err != nil {
		return nil, err
	}
	return json.Marshal(transactionEnvelope{
		Version: transactionVersion, Ciphertext: gcm.Seal(nil, nil, data, []byte(transactionContext)),
	})
}

func readTransactionFile(path string) ([]byte, error) {
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return nil, nil
	}
	return data, err
}

func writeStorePair(dir string, key, profiles, credentials []byte, write func(string, []byte, os.FileMode) error) error {
	if err := recoverStoreTransaction(dir); err != nil {
		return err
	}
	oldProfiles, err := readTransactionFile(filepath.Join(dir, profilesFileName))
	if err != nil {
		return fmt.Errorf("store: back up profiles: %w", err)
	}
	oldCredentials, err := readTransactionFile(filepath.Join(dir, credentialsFileName))
	if err != nil {
		return fmt.Errorf("store: back up credentials: %w", err)
	}
	journal, err := encodeTransaction(key, storeTransaction{Profiles: oldProfiles, Credentials: oldCredentials})
	if err != nil {
		return fmt.Errorf("store: encode transaction: %w", err)
	}
	path := filepath.Join(dir, transactionFileName)
	if err := writeFileAtomic(path, journal, 0o600); err != nil {
		return fmt.Errorf("store: write transaction: %w", err)
	}
	if err := syncStoreDirectory(dir); err != nil {
		return err
	}
	rollback := func(err error) error {
		return errors.Join(err, recoverStoreTransaction(dir))
	}
	if err := write(filepath.Join(dir, profilesFileName), profiles, 0o600); err != nil {
		return rollback(fmt.Errorf("store: write profiles: %w", err))
	}
	if err := write(filepath.Join(dir, credentialsFileName), credentials, 0o600); err != nil {
		return rollback(fmt.Errorf("store: write credentials: %w", err))
	}
	if err := syncStoreDirectory(dir); err != nil {
		return rollback(err)
	}
	// Removing the durable undo journal commits both already-synced files.
	if err := os.Remove(path); err != nil {
		return rollback(fmt.Errorf("store: commit transaction: %w", err))
	}
	if err := syncStoreDirectory(dir); err != nil {
		if restoreErr := writeFileAtomic(path, journal, 0o600); restoreErr != nil {
			return errors.Join(err, fmt.Errorf("store: restore transaction: %w", restoreErr))
		}
		if syncErr := syncStoreDirectory(dir); syncErr != nil {
			return errors.Join(err, syncErr)
		}
		return rollback(err)
	}
	return nil
}

func recoverStoreTransaction(dir string) error {
	path := filepath.Join(dir, transactionFileName)
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("store: read transaction: %w", err)
	}
	var envelope transactionEnvelope
	if err := json.Unmarshal(data, &envelope); err != nil {
		return fmt.Errorf("store: decode transaction: %w", err)
	}
	if envelope.Version != transactionVersion {
		return fmt.Errorf("store: unsupported transaction version %d", envelope.Version)
	}
	key, err := os.ReadFile(filepath.Join(dir, keyFileName))
	if err != nil {
		return fmt.Errorf("store: read transaction key: %w", err)
	}
	gcm, err := transactionCipher(key)
	if err != nil {
		return fmt.Errorf("store: initialize transaction cipher: %w", err)
	}
	plaintext, err := gcm.Open(nil, nil, envelope.Ciphertext, []byte(transactionContext))
	if err != nil {
		plaintext, err = gcm.Open(nil, nil, envelope.Ciphertext, []byte(legacyTransactionContext))
		if err != nil {
			return fmt.Errorf("store: authenticate transaction: %w", err)
		}
	}
	var transaction storeTransaction
	if err := json.Unmarshal(plaintext, &transaction); err != nil {
		return fmt.Errorf("store: decode transaction backup: %w", err)
	}
	for _, file := range []struct {
		name string
		data []byte
	}{{profilesFileName, transaction.Profiles}, {credentialsFileName, transaction.Credentials}} {
		path := filepath.Join(dir, file.name)
		if file.data == nil {
			err = removeUncommittedFile(path)
		} else {
			err = writeFileAtomic(path, file.data, 0o600)
		}
		if err != nil {
			return fmt.Errorf("store: restore %s: %w", file.name, err)
		}
	}
	if err := syncStoreDirectory(dir); err != nil {
		return err
	}
	if err := os.Remove(path); err != nil {
		return fmt.Errorf("store: remove recovered transaction: %w", err)
	}
	return syncStoreDirectory(dir)
}

func removeUncommittedFile(path string) error {
	info, err := os.Lstat(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("not a regular file: %s", path)
	}
	return os.Remove(path)
}

func syncStoreDirectory(dir string) error {
	// Windows cannot flush directory handles with File.Sync.
	if runtime.GOOS == "windows" {
		return nil
	}
	file, err := os.Open(dir)
	if err != nil {
		return fmt.Errorf("store: open directory for sync: %w", err)
	}
	defer file.Close()
	if err := file.Sync(); err != nil {
		return fmt.Errorf("store: sync directory: %w", err)
	}
	return nil
}
