//go:build installateur

package main

import _ "embed"

//go:embed app.zip
var application []byte

//go:embed launcher.exe
var launcher []byte

//go:embed bootstrap-1.3.js
var bootstrap []byte
