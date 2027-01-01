package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func testArchive(t *testing.T, version, additional string) []byte {
	t.Helper()
	var b bytes.Buffer
	z := zip.NewWriter(&b)
	contents := map[string]string{
		"package.json": `{"name":"capfacture","version":"` + version + `"}`,
		"server.js":    "module.exports={};", "public/index.html": "test",
		"lib/document-template.js": "test", "lib/document-pdf.js": "test",
	}
	if additional != "" {
		contents[additional] = "hors paquet"
	}
	for path, data := range contents {
		w, err := z.Create("CapFacture/" + path)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(data)); err != nil {
			t.Fatal(err)
		}
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestUpdatePreservesExistingPaths(t *testing.T) {
	root := t.TempDir()
	old := filepath.Join(root, "Programmes", "1.2.0", "CapFacture.exe")
	data := filepath.Join(root, "Donnees", "live.sqlite")
	for _, path := range []string{old, data} {
		if err := writeAtomic(path, []byte(path)); err != nil {
			t.Fatal(err)
		}
	}
	if currentVersion(root).Current != "1.2.0" {
		t.Fatal("ancienne installation non détectée")
	}
	zip := testArchive(t, initialVersion, "")
	if err := stage(root, initialVersion, zip); err != nil {
		t.Fatal(err)
	}
	if err := activate(root, initialVersion, "1.2.0"); err != nil {
		t.Fatal(err)
	}
	if active := currentVersion(root); active.Current != initialVersion || active.Previous != "1.2.0" {
		t.Fatal(active)
	}
	if err := stage(root, initialVersion, zip); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{old, data} {
		content, err := os.ReadFile(path)
		if err != nil || string(content) != path {
			t.Fatalf("%s a été modifié", path)
		}
	}
}

func TestRejectsForeignPathsAndVersions(t *testing.T) {
	root := t.TempDir()
	for _, path := range []string{"..\\Donnees\\live.sqlite", "../Donnees/live.sqlite", "Donnees/live.sqlite", "foo:bar", ".git/config"} {
		if err := stage(root, "1.4.0", testArchive(t, "1.4.0", path)); err == nil {
			t.Fatal(path)
		}
	}
	if err := stage(root, "1.4.0", testArchive(t, "1.3.0", "")); err == nil {
		t.Fatal("incohérence de version ignorée")
	}
	if newer("1.2.0", "1.3.0") || newer("1.3.0", "1.3.0") || !newer("1.10.0", "1.3.0") {
		t.Fatal("comparaison incorrecte")
	}
}

func TestAutomaticGitHubUpdateChecksDigest(t *testing.T) {
	root := t.TempDir()
	if err := activate(root, "1.3.0", "1.2.0"); err != nil {
		t.Fatal(err)
	}
	content := testArchive(t, "1.4.0", "")
	digest := sha256.Sum256(content)
	good := false
	published := release{
		Tag: "v1.4.0", Assets: []releaseAsset{{ID: 1, Name: assetName, State: "uploaded",
			Digest: "sha256:" + hex.EncodeToString(digest[:]), Size: int64(len(content))}},
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/repos/atelier/CapFacture/releases/latest":
			json.NewEncoder(w).Encode(published)
		case "/repos/atelier/CapFacture/releases/assets/1":
			if r.Header.Get("Authorization") != "Bearer test" {
				t.Error("accès privé simulé manquant")
			}
			if good {
				w.Write(content)
			} else {
				fmt.Fprint(w, "fichier modifié")
			}
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	check := func() (bool, error) {
		return checkRelease(context.Background(), server.Client(), server.URL, "atelier/CapFacture", "test", root, false)
	}
	activated, err := check()
	if err == nil || activated || currentVersion(root).Current != "1.3.0" {
		t.Fatalf("paquet altéré accepté : %v", err)
	}
	good = true
	activated, err = check()
	if err != nil || !activated || currentVersion(root).Current != "1.4.0" {
		t.Fatalf("mise à jour échouée : %v", err)
	}
	activated, err = check()
	if err != nil || activated {
		t.Fatal("version réappliquée inutilement")
	}
}

func TestPreparationNeChangePasLaVersionActive(t *testing.T) {
	root := t.TempDir()
	if err := activate(root, "1.4.0", "1.3.0"); err != nil {
		t.Fatal(err)
	}
	content := testArchive(t, "1.5.0", "")
	digest := sha256.Sum256(content)
	requests := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/repos/atelier/CapFacture/releases/latest" {
			json.NewEncoder(w).Encode(release{Tag: "v1.5.0", Assets: []releaseAsset{{
				ID: 1, Name: assetName, State: "uploaded", Digest: "sha256:" + hex.EncodeToString(digest[:]),
				Size: int64(len(content)),
			}}})
			return
		}
		requests++
		w.Write(content)
	}))
	defer server.Close()
	for range 2 {
		ok, err := checkRelease(context.Background(), server.Client(), server.URL, "atelier/CapFacture", "", root, true)
		if !ok || err != nil {
			t.Fatalf("préparation impossible : %v", err)
		}
	}
	if requests != 1 {
		t.Fatalf("%d téléchargements pour la même archive", requests)
	}
	if currentVersion(root).Current != "1.4.0" {
		t.Fatal("la version a changé avant le redémarrage")
	}
	ready, err := os.ReadFile(filepath.Join(root, "version-prete.json"))
	var staged installedVersion
	if err != nil || json.Unmarshal(ready, &staged) != nil || staged.Current != "1.5.0" || staged.Previous != "1.4.0" {
		t.Fatal("mise à jour non signalée")
	}
}
