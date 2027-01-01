package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const assetName = "CapFacture-Windows-amd64.zip"

var repositoryPattern = regexp.MustCompile(`^[a-zA-Z0-9-]{1,39}/[a-zA-Z0-9_.-]{1,100}$`)

type channel struct {
	Repository string `json:"repository"`
}

func configure(root, repository string) error {
	repository = strings.TrimSuffix(strings.TrimPrefix(strings.TrimSpace(repository), "https://github.com/"), "/")
	if !repositoryPattern.MatchString(repository) || strings.HasSuffix(repository, "/..") || strings.HasSuffix(repository, "/.") {
		return errors.New("indique un dépôt GitHub au format propriétaire/dépôt")
	}
	data, _ := json.Marshal(channel{Repository: repository})
	return writeAtomic(filepath.Join(root, "canal-github.json"), data)
}

type releaseAsset struct {
	ID     int64  `json:"id"`
	Name   string `json:"name"`
	State  string `json:"state"`
	Digest string `json:"digest"`
	Size   int64  `json:"size"`
}

type release struct {
	Tag        string         `json:"tag_name"`
	Draft      bool           `json:"draft"`
	Prerelease bool           `json:"prerelease"`
	Assets     []releaseAsset `json:"assets"`
}

func httpClient() *http.Client {
	return &http.Client{Timeout: 7 * time.Second, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		host := req.URL.Hostname()
		if len(via) > 4 || req.URL.Scheme != "https" ||
			(host != "api.github.com" && host != "github.com" && !strings.HasSuffix(host, ".githubusercontent.com")) {
			return errors.New("redirection GitHub inattendue")
		}
		if host != "api.github.com" {
			req.Header.Del("Authorization")
		}
		return nil
	}}
}

func githubGet(ctx context.Context, client *http.Client, uri, accept, token string, limit int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, uri, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", accept)
	req.Header.Set("User-Agent", "CapFacture-Windows")
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	reply, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer reply.Body.Close()
	if reply.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GitHub a répondu %d", reply.StatusCode)
	}
	content, err := io.ReadAll(io.LimitReader(reply.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(content)) > limit {
		return nil, errors.New("la taille du fichier GitHub dépasse la taille annoncée")
	}
	return content, nil
}

func checkRelease(ctx context.Context, client *http.Client, api, repo, token, root string, prepare bool) (bool, error) {
	if !repositoryPattern.MatchString(repo) {
		return false, errors.New("dépôt GitHub invalide")
	}
	origin := api + "/repos/" + repo + "/releases"
	data, err := githubGet(ctx, client, origin+"/latest", "application/vnd.github+json", token, 1<<20)
	if err != nil {
		return false, err
	}
	var latest release
	if err := json.Unmarshal(data, &latest); err != nil {
		return false, err
	}
	version := strings.TrimPrefix(latest.Tag, "v")
	previous := currentVersion(root).Current
	if data, err := os.ReadFile(filepath.Join(root, "version-en-echec.json")); err == nil {
		var failed installedVersion
		if json.Unmarshal(data, &failed) == nil && failed.Current == version {
			return false, nil
		}
	}
	if latest.Draft || latest.Prerelease || !newer(version, previous) {
		return false, nil
	}
	for _, asset := range latest.Assets {
		if asset.Name != assetName || asset.State != "uploaded" {
			continue
		}
		digest, ok := strings.CutPrefix(asset.Digest, "sha256:")
		decoded, err := hex.DecodeString(digest)
		if !ok || err != nil || len(decoded) != sha256.Size || asset.Size <= 0 || asset.Size > packageLimit || asset.ID <= 0 {
			return false, errors.New("empreinte SHA-256 ou taille GitHub absente ou invalide")
		}
		if prepare {
			folder := filepath.Join(root, "Programmes", version)
			if data, err := os.ReadFile(filepath.Join(folder, ".release-sha256")); err == nil && strings.EqualFold(string(data), digest) {
				if info, err := readPackage(folder); err == nil && info.Version == version {
					return true, markReady(root, version, previous)
				}
			}
		}
		download := origin + "/assets/" + fmt.Sprint(asset.ID)
		if api == "https://api.github.com" && token == "" {
			download = "https://github.com/" + repo + "/releases/download/" + latest.Tag + "/" + assetName
		}
		content, err := githubGet(ctx, client, download, "application/octet-stream", token, asset.Size)
		if err != nil {
			return false, err
		}
		check := sha256.Sum256(content)
		if int64(len(content)) != asset.Size || hex.EncodeToString(check[:]) != strings.ToLower(digest) {
			return false, errors.New("le fichier téléchargé ne correspond pas à la version déclarée par GitHub")
		}
		if err := stage(root, version, content); err != nil {
			return false, err
		}
		if currentVersion(root).Current != previous {
			return false, errors.New("une autre version a été activée entre-temps")
		}
		if prepare {
			if err := writeAtomic(filepath.Join(root, "Programmes", version, ".release-sha256"), []byte(digest)); err != nil {
				return false, err
			}
			return true, markReady(root, version, previous)
		}
		return true, activate(root, version, previous)
	}
	return false, fmt.Errorf("fichier de version manquant sur GitHub : %s", assetName)
}

func markReady(root, version, previous string) error {
	data, _ := json.Marshal(installedVersion{version, previous})
	return writeAtomic(filepath.Join(root, "version-prete.json"), data)
}

func checkAtStartup(root string, prepare bool) error {
	return checkChannel(root, prepare, httpClient(), "https://api.github.com")
}

func checkChannel(root string, prepare bool, client *http.Client, api string) (result error) {
	defer func() {
		status := "verifie"
		if result != nil {
			status = "indisponible"
		}
		data, _ := json.Marshal(map[string]string{"checkedAt": time.Now().UTC().Format(time.RFC3339), "status": status})
		if err := writeAtomic(filepath.Join(root, "verification-mise-a-jour.json"), data); result == nil {
			result = err
		}
	}()
	path := filepath.Join(root, "canal-github.json")
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var config channel
	if err := json.Unmarshal(data, &config); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 7*time.Second)
	defer cancel()
	_, err = checkRelease(ctx, client, api, config.Repository,
		os.Getenv("CAPFACTURE_GITHUB_TOKEN"), root, prepare)
	return err
}
