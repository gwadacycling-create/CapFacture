package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

var initialVersion = "1.4.0"

const packageLimit = 64 << 20

var versionPattern = regexp.MustCompile(`^(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})$`)

type installedVersion struct {
	Current  string `json:"current"`
	Previous string `json:"previous,omitempty"`
}

type packageInfo struct {
	Name    string `json:"name"`
	Version string `json:"version"`
}

func newer(candidate, current string) bool {
	if !versionPattern.MatchString(candidate) {
		return false
	}
	if !versionPattern.MatchString(current) {
		return true
	}
	old := strings.Split(current, ".")
	for i, part := range strings.Split(candidate, ".") {
		a, _ := strconv.Atoi(part)
		b, _ := strconv.Atoi(old[i])
		if a != b {
			return a > b
		}
	}
	return false
}

func currentVersion(root string) installedVersion {
	var active installedVersion
	content, err := os.ReadFile(filepath.Join(root, "version-active.json"))
	if err == nil && json.Unmarshal(content, &active) == nil && versionPattern.MatchString(active.Current) {
		return active
	}
	if _, err := os.Stat(filepath.Join(root, "Programmes", "1.2.0", "CapFacture.exe")); err == nil {
		return installedVersion{Current: "1.2.0"}
	}
	return installedVersion{}
}

func writeAtomic(target string, data []byte) error {
	directory := filepath.Dir(target)
	if err := os.MkdirAll(directory, 0755); err != nil {
		return err
	}
	temp, err := os.CreateTemp(directory, ".capfacture-")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	if _, err = temp.Write(data); err != nil {
		temp.Close()
		return err
	}
	if err = temp.Sync(); err != nil {
		temp.Close()
		return err
	}
	if err = temp.Close(); err != nil {
		return err
	}
	return os.Rename(temp.Name(), target)
}

func createOnce(target string, content []byte) error {
	if _, err := os.Stat(target); err == nil {
		return nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return writeAtomic(target, content)
}

func activate(root, version, previous string) error {
	state, err := json.Marshal(installedVersion{version, previous})
	if err != nil {
		return err
	}
	return writeAtomic(filepath.Join(root, "version-active.json"), state)
}

func readPackage(folder string) (packageInfo, error) {
	var info packageInfo
	data, err := os.ReadFile(filepath.Join(folder, "package.json"))
	if err != nil {
		return info, err
	}
	if err := json.Unmarshal(data, &info); err != nil {
		return info, err
	}
	if info.Name != "capfacture" || !versionPattern.MatchString(info.Version) {
		return info, errors.New("ce paquet ne correspond pas à CapFacture")
	}
	for _, name := range []string{"server.js", "public/index.html", "lib/document-template.js", "lib/document-pdf.js"} {
		file, err := os.Stat(filepath.Join(folder, filepath.FromSlash(name)))
		if err != nil || !file.Mode().IsRegular() {
			return info, fmt.Errorf("fichier de programme absent : %s", name)
		}
	}
	return info, nil
}

func stage(root, version string, content []byte) error {
	if !versionPattern.MatchString(version) {
		return errors.New("version de paquet invalide")
	}
	programs := filepath.Join(root, "Programmes")
	target := filepath.Join(programs, version)
	if info, err := readPackage(target); err == nil && info.Version == version {
		return nil
	}
	if err := os.MkdirAll(programs, 0755); err != nil {
		return err
	}
	temp, err := os.MkdirTemp(programs, ".installation-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(temp)
	archive, err := zip.NewReader(bytes.NewReader(content), int64(len(content)))
	if err != nil {
		return err
	}
	if err := extract(temp, archive); err != nil {
		return err
	}
	info, err := readPackage(temp)
	if err != nil {
		return err
	}
	if info.Version != version {
		return errors.New("le numéro du paquet diffère de la version annoncée")
	}
	return os.Rename(temp, target)
}

func extract(folder string, archive *zip.Reader) error {
	var total uint64
	seen := map[string]bool{}
	for _, file := range archive.File {
		name := strings.TrimSuffix(file.Name, "/")
		if name == "CapFacture" && file.FileInfo().IsDir() {
			continue
		}
		relative, found := strings.CutPrefix(name, "CapFacture/")
		components := strings.Split(relative, "/")
		invalid := !found || !fs.ValidPath(relative) || !filepath.IsLocal(filepath.FromSlash(relative)) || strings.ContainsAny(relative, "\\:") || len(components) > 15
		for _, component := range components {
			if strings.TrimRight(component, ". ") != component {
				invalid = true
			}
		}
		top := strings.ToLower(components[0])
		if invalid || top == "donnees" || top == "donnees." || top == ".git" {
			return errors.New("le paquet contient un chemin non autorisé")
		}
		if seen[strings.ToLower(relative)] {
			return errors.New("fichier de programme en double")
		}
		seen[strings.ToLower(relative)] = true
		if file.FileInfo().IsDir() {
			continue
		}
		if !file.Mode().IsRegular() || file.UncompressedSize64 > packageLimit-total {
			return errors.New("le contenu du paquet n’est pas valide")
		}
		total += file.UncompressedSize64
		target := filepath.Join(folder, filepath.FromSlash(relative))
		if err := os.MkdirAll(filepath.Dir(target), 0755); err != nil {
			return err
		}
		source, err := file.Open()
		if err != nil {
			return err
		}
		err = func() error {
			defer source.Close()
			dest, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644)
			if err != nil {
				return err
			}
			count, copyErr := io.Copy(dest, io.LimitReader(source, int64(file.UncompressedSize64)+1))
			closeErr := dest.Close()
			if copyErr != nil {
				return copyErr
			}
			if closeErr != nil {
				return closeErr
			}
			if count != int64(file.UncompressedSize64) {
				return errors.New("taille du fichier incorrecte")
			}
			return nil
		}()
		if err != nil {
			return err
		}
	}
	return nil
}
