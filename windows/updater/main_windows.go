package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

var defaultRepository string

var (
	kernel       = syscall.NewLazyDLL("kernel32.dll")
	messageBox   = syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW")
	createEvent  = kernel.NewProc("CreateEventW")
	processImage = kernel.NewProc("QueryFullProcessImageNameW")
)

const (
	limitedQuery    = 0x1000
	terminateAccess = 0x0001
	synchronize     = 0x00100000
	createNoWindow  = 0x08000000
)

func main() {
	local := os.Getenv("LOCALAPPDATA")
	if local == "" || !filepath.IsAbs(local) {
		dialog("L’emplacement des applications Windows est inaccessible.", 0x10)
		return
	}
	root := filepath.Join(local, "CapFacture")
	lock, err := updateLock()
	if err != nil {
		if len(os.Args) <= 1 {
			dialog(err.Error(), 0x30)
		}
		return
	}
	defer syscall.CloseHandle(lock)
	if len(os.Args) == 2 && (os.Args[1] == "--check" || os.Args[1] == "--prepare") {
		_ = checkAtStartup(root, os.Args[1] == "--prepare")
		return
	}
	if len(os.Args) == 3 && os.Args[1] == "--github" {
		if err := configure(root, os.Args[2]); err != nil {
			dialog(err.Error(), 0x10)
			return
		}
		dialog("Le dépôt GitHub est enregistré. CapFacture vérifiera les nouvelles versions à son prochain démarrage complet.", 0x40)
		return
	}
	if len(os.Args) > 1 {
		dialog("Pour configurer le canal de mise à jour, indique « --github propriétaire/dépôt ».", 0x30)
		return
	}
	if len(application) == 0 {
		dialog("Le contrôle des versions est intégré à CapFacture.", 0x40)
		return
	}
	active := currentVersion(root)
	prompt := "Mettre CapFacture à jour vers la version " + initialVersion + " ?\n\nEnregistre les saisies ouvertes. CapFacture redémarrera depuis le même raccourci Bureau."
	if active.Current == "" {
		prompt = "Installer CapFacture " + initialVersion + " pour ce compte Windows et créer le raccourci Bureau ?"
	}
	if newer(active.Current, initialVersion) {
		dialog("Une version plus récente de CapFacture est déjà installée.", 0x40)
		return
	}
	if dialog(prompt, 0x21) != 1 {
		return
	}
	repository := defaultRepository
	if _, err := os.Stat(filepath.Join(root, "canal-github.json")); repository == "" && errors.Is(err, os.ErrNotExist) {
		repository = askRepository()
	}
	if err := install(root, active, repository); err != nil {
		dialog("La mise à jour a rencontré une erreur.\n\n"+err.Error(), 0x10)
	}
}

func updateLock() (syscall.Handle, error) {
	name, _ := syscall.UTF16PtrFromString("Local\\CapFacture.Windows.Update")
	handle, _, lastError := createEvent.Call(0, 0, 0, uintptr(unsafe.Pointer(name)))
	if handle == 0 {
		return 0, lastError
	}
	if lastError == syscall.Errno(183) {
		syscall.CloseHandle(syscall.Handle(handle))
		return 0, errors.New("Une mise à jour de CapFacture est déjà en cours.")
	}
	return syscall.Handle(handle), nil
}

func dialog(message string, flags uintptr) uintptr {
	text, _ := syscall.UTF16PtrFromString(message)
	title, _ := syscall.UTF16PtrFromString("CapFacture")
	result, _, _ := messageBox.Call(0, uintptr(unsafe.Pointer(text)), uintptr(unsafe.Pointer(title)), flags)
	return result
}

func askRepository() string {
	script := `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName Microsoft.VisualBasic
[Microsoft.VisualBasic.Interaction]::InputBox(
  'Colle l''adresse HTTPS de ton dépôt GitHub CapFacture pour activer les mises à jour au démarrage. Tu peux laisser ce champ vide pour installer la version 1.3 seule.',
  'CapFacture — mises à jour', '')
`
	command := exec.Command(windowsPowerShell(), "-NoProfile", "-NonInteractive", "-Command", script)
	command.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
	output, err := command.Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(output))
}

func windowsPowerShell() string {
	return filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
}

func install(root string, active installedVersion, repository string) error {
	node := filepath.Join(os.Getenv("ProgramFiles"), "nodejs", "node.exe")
	if _, err := os.Stat(node); err != nil {
		node, err = exec.LookPath("node.exe")
		if err != nil {
			return errors.New("Node.js est introuvable. CapFacture utilise Node.js 22.13 ou une version plus récente.")
		}
	}
	probe := exec.Command(node, "-e", "require('node:sqlite')")
	probe.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
	if err := probe.Run(); err != nil {
		return errors.New("CapFacture nécessite Node.js 22.13 ou une version plus récente avec SQLite.")
	}

	if err := stage(root, initialVersion, application); err != nil {
		return err
	}
	stable := filepath.Join(root, "Programmes", "1.2.0")
	launcherPath := filepath.Join(stable, "CapFacture.exe")
	if err := createOnce(launcherPath, launcher); err != nil {
		return err
	}
	if err := ensureShortcut(launcherPath, stable); err != nil {
		return err
	}
	updaterPath := filepath.Join(root, "CapFacture-Updates.exe")
	if _, err := os.Stat(updaterPath); errors.Is(err, os.ErrNotExist) {
		exe, err := os.Executable()
		if err != nil {
			return err
		}
		content, err := os.ReadFile(exe)
		if err != nil {
			return err
		}
		if err := createOnce(updaterPath, content); err != nil {
			return err
		}
	}
	if repository != "" {
		config := filepath.Join(root, "canal-github.json")
		if _, err := os.Stat(config); errors.Is(err, os.ErrNotExist) {
			if err := configure(root, repository); err != nil {
				return err
			}
		}
	}

	if err := stopInstalledLauncher(launcherPath); err != nil {
		return err
	}
	if err := writeAtomic(filepath.Join(stable, "windows-server.js"), bootstrap); err != nil {
		return err
	}
	if active.Current != initialVersion {
		if err := activate(root, initialVersion, active.Current); err != nil {
			return err
		}
	}
	cmd := exec.Command(launcherPath)
	cmd.Dir = stable
	return cmd.Start()
}

func ensureShortcut(executable, workingDirectory string) error {
	script := `
$ErrorActionPreference = 'Stop'
$desktop = [Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory)
if (-not $desktop) { throw 'Bureau inaccessible' }
$file = Join-Path $desktop 'CapFacture.lnk'
if (-not (Test-Path -LiteralPath $file)) {
  $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($file)
  $shortcut.TargetPath = $env:CAPFACTURE_SETUP_LAUNCHER
  $shortcut.WorkingDirectory = $env:CAPFACTURE_SETUP_PROGRAM
  $shortcut.IconLocation = $env:CAPFACTURE_SETUP_LAUNCHER + ',0'
  $shortcut.Description = 'Ouvrir CapFacture'
  $shortcut.Save()
}
`
	command := exec.Command(windowsPowerShell(), "-NoProfile", "-NonInteractive", "-Command", script)
	command.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
	command.Env = append(os.Environ(), "CAPFACTURE_SETUP_LAUNCHER="+executable, "CAPFACTURE_SETUP_PROGRAM="+workingDirectory)
	if err := command.Run(); err != nil {
		return errors.New("Impossible de vérifier le raccourci CapFacture sur le Bureau.")
	}
	return nil
}

func processPath(handle syscall.Handle) (string, error) {
	buffer := make([]uint16, 32768)
	size := uint32(len(buffer))
	result, _, err := processImage.Call(uintptr(handle), 0, uintptr(unsafe.Pointer(&buffer[0])), uintptr(unsafe.Pointer(&size)))
	if result == 0 {
		return "", err
	}
	return syscall.UTF16ToString(buffer[:size]), nil
}

func processHandle(pid uint32, expected func(string) bool) syscall.Handle {
	handle, err := syscall.OpenProcess(limitedQuery|terminateAccess|synchronize, false, pid)
	if err != nil {
		return 0
	}
	path, err := processPath(handle)
	if err != nil || !expected(path) {
		syscall.CloseHandle(handle)
		return 0
	}
	return handle
}

func stopInstalledLauncher(executable string) error {
	snapshot, err := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return err
	}
	defer syscall.CloseHandle(snapshot)
	entry := syscall.ProcessEntry32{Size: uint32(unsafe.Sizeof(syscall.ProcessEntry32{}))}
	var entries []syscall.ProcessEntry32
	for err = syscall.Process32First(snapshot, &entry); err == nil; err = syscall.Process32Next(snapshot, &entry) {
		entries = append(entries, entry)
	}

	for _, parent := range entries {
		if !strings.EqualFold(syscall.UTF16ToString(parent.ExeFile[:]), "CapFacture.exe") {
			continue
		}
		handle := processHandle(parent.ProcessID, func(path string) bool { return strings.EqualFold(filepath.Clean(path), executable) })
		if handle == 0 {
			continue
		}
		var children []syscall.Handle
		for _, child := range entries {
			if child.ParentProcessID != parent.ProcessID || !strings.EqualFold(syscall.UTF16ToString(child.ExeFile[:]), "node.exe") {
				continue
			}
			h := processHandle(child.ProcessID, func(path string) bool { return strings.EqualFold(filepath.Base(path), "node.exe") })
			if h != 0 {
				children = append(children, h)
			}
		}
		err := stop(handle)
		syscall.CloseHandle(handle)
		for _, child := range children {
			if childErr := stop(child); err == nil {
				err = childErr
			}
			syscall.CloseHandle(child)
		}
		if err != nil {
			return fmt.Errorf("CapFacture n’a pas pu être arrêté : %w", err)
		}
	}
	return nil
}

func stop(handle syscall.Handle) error {
	if status, _ := syscall.WaitForSingleObject(handle, 0); status == 0 {
		return nil
	}
	if err := syscall.TerminateProcess(handle, 0); err != nil {
		return err
	}
	status, err := syscall.WaitForSingleObject(handle, 4000)
	if err != nil {
		return err
	}
	if status != 0 {
		return errors.New("le processus ne s’est pas arrêté à temps")
	}
	return nil
}
