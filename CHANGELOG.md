# Changelog

## 1.4.0

- Shows connected devices with the permission "Work" the folder of a shared project, only for viewing. The other side needs 1.4 too.
- Passes on what subagents did and which files belong to an answer, so Werkbank 1.4 can show them in the history.
- Also finds files that Claude mentions only by name and files that subagents have written. After the update the service
  reads your histories once more in the background.

## 1.3.0

**Before you update**

- **New installations start Claude without `--dangerously-skip-permissions`:** Claude asks before it runs commands or changes files.
  Existing installations keep their launch options.
- **Existing connections that share all projects also show the limits of your Claude account from now on.** `werkbank share <name> --limits off`
  hides them.

**New**

- Counts the tokens of the sessions on this computer and passes on the limits of its Claude account.
- `werkbank share` and `werkbank pair` have `--limits on|off`.
- Runs schedules, continues sessions after the limit if you turn that on, and searches Claude's answers for connected devices.
- An answer from a connected device counts only for the question that device shows. This needs 1.3 on both sides.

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
