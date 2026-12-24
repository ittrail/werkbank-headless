# Changelog

## 1.2.1

The first version.

- A service for Windows 10 and 11 (x64), Linux with glibc 2.28 or newer (x64, arm64) and macOS 13.5 or
  newer. It makes the Claude Code sessions and projects of a computer without a screen available to
  Werkbank and to the apps for iOS and Android.
- Runs as a Windows service or at sign-in, with systemd or with launchd, always in your own account.
- The command `werkbank`, in German and English: pairing with QR code and six digits, sharing for each
  connection, projects, settings, log and `werkbank doctor`, which checks what is needed and says
  what to do.
- Packages that bring everything along, Node.js included, and a `.deb` for Debian and Ubuntu.
