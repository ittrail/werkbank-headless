# Werkbank without a window

A service that makes a computer without a screen available to your other
[Werkbank](https://github.com/ittrail/werkbank) computers and phones. It finds the
[Claude Code](https://code.claude.com) sessions and projects on that computer and runs terminals and agents
there. You use it from Werkbank on another PC or from the app on your phone. To both it looks
like any other PC.

It runs on Windows 10 and 11 (x64), Linux with glibc 2.28 or newer (x64 and arm64, for example Debian 10,
Ubuntu 20.04 or RHEL 8) and macOS 13.5 or newer. Claude Code has to be installed on the computer
and signed in to your account.

This is an independent project. It is not affiliated with or endorsed by Anthropic.

**Website:** <https://werkbank.ittrail.at> · **Deutsch:** [README.de.md](README.de.md) ·
[Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

```console
$ werkbank status
Office server
■━■  Reachable via werkbank-proxy.ittrail.cloud

Started    3 days ago, version 1.3.0
Projects   3, plus 1 hidden
Agents     2 open, 1 of them working
Data       /home/anna/.local/share/werkbank

■━■   Laptop   Connected   can work
■━■   Phone    Connected   can work
```

## Before you start: whether Claude asks

Claude asks before it runs commands or changes files. The questions appear on the device you use the
service from, and the session waits until you answer. If you want agents to work without asking, enter:

```sh
werkbank config claude-args --dangerously-skip-permissions
```

They then have all the rights of your account. **Up to version 1.2.1 this was the default.** If you
update from there, your setting stays as it is. This is how you make Claude ask:

```sh
werkbank config claude-args --permission-mode default
```

## Installing

Every package from the [releases](https://github.com/ittrail/werkbank-headless/releases) brings
everything it needs and downloads nothing. On Windows and macOS the programs in the released
packages are signed by IT-Trail GmbH, Node.js by its own maker. The archives themselves and the
packages for Linux carry no signature, so compare the checksum with `SHA256SUMS` after downloading.

**Linux and macOS**

```sh
tar xzf werkbank-dienst-<version>-<system>.tar.gz
./werkbank-dienst-<version>-<system>/install.sh
```

This installs to `~/.local`, or with `sudo` for all accounts to `/usr/local`. On Debian and Ubuntu,
`sudo apt install ./werkbank-dienst_<version>_<amd64|arm64>.deb` works too.

If you downloaded the package on a Mac with the browser, macOS asks Apple on the first run whether
the programs are notarised. The Mac needs the internet this one time. A window may ask whether
you really want to open "node". If it says that Apple found no malware, choose "Open". `install.sh` tells
you beforehand and waits.

**Windows**, in an unpacked package and without administrator rights:

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1
```

This installs to `%LOCALAPPDATA%\Programs\werkbank-dienst`. The command `werkbank` works in every
terminal you open afterwards.

To update, run the installation from the new package. Connections and settings stay.
`uninstall.sh` and `uninstall.ps1` remove the service and the program and leave the data folder in place.

## Connecting for the first time

```sh
werkbank service install   # runs in the background, also after a restart
werkbank doctor            # is everything in order? If not, it says what to do
werkbank pair              # invites a phone or another PC
```

1. `pair` asks which projects the other side sees and whether it may only view or also work.
2. A QR code and a link then appear on the screen. Scan the code with the app, or open the link on
   the other PC. It is valid for 15 minutes and for one connection.
3. Both sides show six digits. Compare them and confirm on both sides. Only then is anything visible.

If the window is too small for the QR code, only the link is shown, and next to it how large the
window would have to be. If you close the terminal, the invitation is no longer valid.

**If you created the invitation on the other PC,** accept it here with `werkbank join` and paste
the link when the command asks for it.

**Connecting two services to each other achieves nothing.** A service can be used but calls nobody
itself. One of the two sides needs Werkbank with a window or the app.

### The proxy

The proxy brings the devices together and passes on encrypted data. The default is the public proxy
run by IT-Trail GmbH. It stays online until further notice but can go offline at any time. There is
no service guarantee. If you want to be independent, run your own with
[werkbank-proxy](https://github.com/ittrail/werkbank-proxy).

You enter nothing for the public proxy: its access code is built in, belongs to this proxy and is
not a secret. If Werkbank reports that the proxy no longer accepts your version, install the newest one.

You set another proxy with `werkbank config proxy https://…`. If it asks for an access code, its
operator gives you one. `pair` asks for it by itself when it is missing or wrong, and
`werkbank config proxy-code` changes it. The command does not show what you type and asks the proxy at
once whether the code is right. Invitations through this proxy contain the code, so that the other
side does not have to type it. Unlike the invitation it does not expire: only send such links to
people who may use the proxy.

## As a service

The service runs in your account, never as root or SYSTEM. That is where Claude is signed in and where
your projects are.

| System | `werkbank service install` | Alternative |
|---|---|---|
| Windows | A Windows service that starts with the PC. For this Windows asks for the password of your account and for administrator rights. Werkbank only passes the password on and does not keep it. | `--at-logon`: a task that runs when you sign in, without a password. The way for accounts with a PIN or passkey. |
| Linux | A user service of systemd that also runs when nobody is signed in | `sudo werkbank service install --system`: starts with the computer and still runs in your account |
| macOS | Starts as soon as you sign in at the screen | `sudo werkbank service install --system`: starts with the Mac |

**macOS with `--system`:** on a Mac, Claude keeps its sign-in in the keychain, and a service cannot
open that unless someone has signed in at the screen. Sign in once over SSH with `claude auth login`. The
sign-in is then in a file only your account can read. `werkbank doctor` tells you whether you need this.

**Accented characters on Linux:** When you sign in over SSH, the language of your own computer often comes
along. If the other machine does not have it, `service install` adds `LC_CTYPE=C.UTF-8` for the service, so that
characters such as ü arrive correctly in its terminals.

**Without systemd,** for example in a container, start `werkbank run`. It stays in the foreground
and ends cleanly on SIGTERM.

Stopping and restarting also ends the agents in the service. If any are working, the command asks
first. Their sessions can be continued afterwards.

**From your phone or another PC:** a terminal you open there runs inside the service and ends with it.
`werkbank service restart` works anyway, the service comes back by itself after a few seconds.
Werkbank refuses `stop`, `install` and `uninstall`, updating and removing from there, with `apt` too: the
service would stay off, and you could no longer reach the computer. Run them on the computer itself
or over SSH.

If you tried Werkbank with `werkbank run` first and that terminal is still open, `service install`
asks whether it may end that service.

**Usage, limits and schedules** appear on the devices you use the service from. The service counts the tokens in the
histories on its computer and passes on the limits of the Claude account that is signed in there. If a session stops at a
limit, you can tell it to go on afterwards, and you can let tasks start by themselves at set times. Both happen in the
service, your PC or phone may be off by then.

## Commands

Every command explains itself with `--help`. The output is in German or English like your system,
otherwise use `--lang de|en`.

| Command | What it does |
|---|---|
| `werkbank status` | Shows whether the service is running and who is connected |
| `werkbank pair [--projects all\|<names>] [--level view\|work] [--limits on\|off] [--no-qr]` | Invites a phone or another PC |
| `werkbank join` | Accepts an invitation |
| `werkbank peers` | Shows all connections and what they may do |
| `werkbank share [<name>]` | Changes what a connection may see and do; takes effect at once. `--limits on\|off` shows or hides the limits of your Claude account |
| `werkbank rename <name> <new name>` | Gives a connection another name |
| `werkbank unpair [<name>]` | Ends a connection, for both sides |
| `werkbank projects [--all]` | Shows what this computer offers |
| `werkbank project add <folder> [--name <name>]` | Adds a folder as a project |
| `werkbank project hide\|show <name>` | Hides a project and shows it again |
| `werkbank config [<setting> [<value>]]` | Shows and changes settings, `--reset` restores the default |
| `werkbank service install\|uninstall\|start\|stop\|restart\|status` | Sets up the service and controls it |
| `werkbank run` | Runs in this terminal instead of as a service |
| `werkbank logs [-f] [-n <number>]` | Shows the log |
| `werkbank doctor` | Checks Claude, the proxy, the access code, keys, permissions, terminal, clock and service |
| `werkbank completion bash\|zsh\|fish\|powershell` | Prints the completion for your shell |

**In scripts:** `--json` prints JSON, errors included. Whatever would ask then needs its options, such as
`--projects` and `--level`, or `--yes`. Pairing only works in a terminal, because someone has to compare the
digits. Exit codes: 0 fine, 1 did not work or someone said no, 2 called the wrong way, 3 the service is not
running. `werkbank run` ends with 4 if another attempt would change nothing, and with 5 if its
supervisor should restart it at once.

**Settings:** `name`, `connections`, `proxy`, `proxy-code`, `claude-path`, `claude-args`, `park-after`,
`project-folders`, `language`. `werkbank config --help` says what they mean.

## Security

**What is open.** After installation, connections are off. The service opens no port, neither on the
network nor on 127.0.0.1. It connects to the proxy itself, and the proxy only sees encrypted data.

**What the six digits do.** Whoever intercepts the link can answer it but cannot get in between
unnoticed: the digits would then differ. So do compare them, ideally on the phone or side by side. They
cannot be skipped.

**Whoever may work may do everything your account may do.** Choosing projects limits what the other side
sees. It locks nobody in: whoever uses a terminal here can reach every file of your account, the key
of this Werkbank included. Give this right to yourself and to people you would leave alone at your
unlocked computer. For everyone else there is "view".

**"Trust this folder?"** Claude asks this the first time it starts in a folder with Git. The service
never answers it for you. The session waits until you do, in the terminal of your Werkbank or on your phone.

**Where the keys are.** On Windows, DPAPI encrypts them with your Windows account, as in the desktop
app. On Linux and macOS the key for them is in the file `schluessel` in the data folder, readable only
by your account. A service cannot open a keychain that no person has unlocked. This protects from
other accounts and from someone who copies only the file with the connections. It does not protect from
root, nor from someone who has the whole data folder, for example from a backup. If a computer is
lost or a backup is in the wrong hands, end the connection on the other side. If the file is missing after
you restored a backup, `werkbank status` says what to do.

**Link and QR code** only appear in the terminal that started the invitation, and disappear from the
screen after pairing. They are never in the log. Two exceptions are up to you:

- `werkbank pair --json` prints the link. Whoever records the output has it too.
- `werkbank join <link>` puts the link into the history of your shell, and it is briefly in the process
  list. Without an argument, `join` asks for it. On Linux and macOS, `werkbank join -` also reads it from stdin.

**The log** contains no names, folders, digits, links or content. Its size is limited.

## Files

| System | Data folder |
|---|---|
| Windows | `%USERPROFILE%\Werkbank-Dienst` |
| Linux, macOS | `~/.local/share/werkbank`, or below `$XDG_DATA_HOME` |

`WERKBANK_DATA` sets another folder. The desktop app has a folder of its own. Both can run side by side and
see the same Claude sessions. What is running in the other one appears as "running in another terminal".

If a file with settings or connections is damaged, the service starts anyway and keeps the original next
to it. `werkbank status` points it out until you delete it.

## The repositories

| Repository | What it is |
|---|---|
| [werkbank](https://github.com/ittrail/werkbank) | The program with a window and the core that this service shares |
| **werkbank-headless** (this one) | The service without a window for Windows, macOS and Linux |
| [werkbank-proxy](https://github.com/ittrail/werkbank-proxy) | The relay through which the devices find each other |
| [werkbank-client-kern](https://github.com/ittrail/werkbank-client-kern) | The shared Rust core of the two apps |
| [werkbank-ios](https://github.com/ittrail/werkbank-ios) | The app for iPhone and iPad |
| [werkbank-android](https://github.com/ittrail/werkbank-android) | The app for Android |

## Building from source

You need Node.js 24 or newer; the packages ship 24.24. Older versions are not supported: with 22.14 on Windows
the service misses a link to the desktop app's folder, and right after a hard kill it sometimes cannot open
its own files. The core comes from the source of `werkbank`, which has to be next to this repository. It needs no `npm ci` of
its own. If it is somewhere else, set `WERKBANK_QUELLE` when building.

```sh
git clone https://github.com/ittrail/werkbank.git
git clone https://github.com/ittrail/werkbank-headless.git
cd werkbank-headless
npm ci
npm run build                      # to dist/
node dist/werkbank.js run          # try it out in this terminal
```

| Command | What it does |
|---|---|
| `npm run typecheck`, `npm test` | Types and units |
| `npm run praxis` | The real service, a real proxy and a second core on the other side. Needs [werkbank-proxy](https://github.com/ittrail/werkbank-proxy) next to this repository, built with `npm ci && npm run build` |
| `node scripts/paket.mjs win-x64` | The package for this system, to `release/`. Without a target it builds all five. `linux-*` needs Docker, `win-x64` needs Windows |

The packages are unsigned unless the details for signing are in the environment
([docs/DIENST.md](docs/DIENST.md), "Signieren"). The tests do not leave this computer:
`test/nur-lokal.cjs` ends every process that calls anything but localhost.

[docs/DIENST.md](docs/DIENST.md) explains how the service is built and why. The protocol and the
pairing are described in `docs/VERBINDUNGEN.md` of the `werkbank` repository. Both are in German,
as are the comments in the code.

## Licence

[MIT](LICENSE). The packages also contain software under other licences:
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
