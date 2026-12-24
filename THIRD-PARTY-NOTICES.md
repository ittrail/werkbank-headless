# Third-party notices

Werkbank itself is under the [MIT licence](LICENSE). The packages also bring the software listed here.
`scripts/paket.mjs` collects the full licence texts into the file `LIZENZEN.txt` of every package
and stops if a text is missing.

The source code in this repository contains none of these parts. npm fetches them in the versions from
`package-lock.json`, Node.js comes from nodejs.org and is checked against `einbau/laufzeit.json`.

| Part | Version | Licence | Source |
|---|---|---|---|
| Node.js with V8, OpenSSL, ICU and others | 24.24.0 | MIT and the licences named in its text | <https://github.com/nodejs/node> |
| node-pty | 1.1.0 | MIT | <https://github.com/microsoft/node-pty> |
| winpty (in node-pty, Windows) | | MIT | <https://github.com/rprichard/winpty> |
| `conpty.dll`, `OpenConsole.exe` (in node-pty, Windows) | 1.23.251008001 | MIT | <https://github.com/microsoft/terminal> |
| node-addon-api (compiled into node-pty, Linux) | 7.1.1 | MIT | <https://github.com/nodejs/node-addon-api> |
| GCC runtime (compiled into node-pty, Linux) | | GPL-3.0-or-later with the GCC runtime exception | <https://gcc.gnu.org> |
| koffi | 3.5.1 | MIT | <https://github.com/Koromix/koffi> |
| ws | 8.23.4 | MIT | <https://github.com/websockets/ws> |
| uqr | 0.1.3 | MIT | <https://github.com/unjs/uqr> |
| jSquash: jpeg, png, resize, webp | 1.6.0, 3.1.1, 2.1.1, 1.5.0 | Apache-2.0 | <https://github.com/jamsinclair/jSquash> |
| MozJPEG (in jSquash) | | IJG, BSD-3-Clause and zlib | <https://github.com/mozilla/mozjpeg> |
| libwebp (in jSquash) | | BSD-3-Clause | <https://chromium.googlesource.com/webm/libwebp> |
| Squoosh codecs, resize, magic-kernel, hqx (in jSquash) | | Apache-2.0, MIT | <https://github.com/GoogleChromeLabs/squoosh> |

This software is based in part on the work of the Independent JPEG Group.

The service program for Windows is compiled from `einbau/windows/WerkbankDienst.cs` with the compiler that
Windows brings and contains nothing else.

esbuild, TypeScript, jsQR and @xterm/headless are only used for building and testing and are not in the
packages.
