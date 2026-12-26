# Security policy

## Reporting a vulnerability

Please report a vulnerability privately, through GitHub: open the
[Security tab](https://github.com/ittrail/werkbank-headless/security) of this repository and choose
**Report a vulnerability**. Only the maintainers see the report. Please do not open a public
issue for anything you believe can be exploited.

If you have no GitHub account, write to [office@ittrail.at](mailto:office@ittrail.at) instead.

A useful report says:

- the version you tested, or the commit when you built from source, and the operating system;
- how the service runs (`werkbank service status`): as a user, with `--system`, with `--at-logon`;
- for a connection: which side had which rights ("view" or "work", all or chosen projects);
- what you did, what happened and what you expected.

Leave invitation links, access codes, keys and other people's data out of the report. You can
write in English or German.

## Which versions get fixes

The newest release. A fix ships as a new release, older ones get none. If you wish, the release
notes name you.

## What belongs here

The service, the command line, the installation and removal scripts and the packages. The sessions,
connections and sharing come from [werkbank](https://github.com/ittrail/werkbank); if you are not sure
where something belongs, report it here. Please report flaws in Claude Code to Anthropic and flaws in
Node.js or another dependency to its maintainers.

[docs/DIENST.md](docs/DIENST.md) (German) describes what the service protects and what it does not.

## Intended, not a finding

- **The built-in access code of the public proxy.** The service takes it from `PUBLIC_CODE` in the
  `werkbank` repository. It is in every copy on purpose, belongs to the public proxy run by
  IT-Trail GmbH and is not a secret. It opens no computer and decrypts nothing. It only allows the
  proxy to lock out old versions later by changing the code. No other proxy ever gets it.
- **Claude may work without asking.** If `claude-args` contains `--dangerously-skip-permissions`, Claude
  runs commands without permission. Up to version 1.2.1 this was the default, and an update keeps your
  setting. The README says so.
- **"Work" means full power.** Whoever may work can do everything your account can, and can read the
  key of this service too. Only "view" is limited to the chosen projects. A way out of "view" is a finding.
- **The key on Linux and macOS** is in a file that only your account can read, next to the data it
  encrypts. It does not protect from root or from someone who has the whole folder. The README says why.
- **What the proxy sees.** It knows which device IDs are online from which IP address, who is
  connected to whom, when, and how much is transferred. It can refuse, delay or cut connections.
  Reading or changing content, posing as a device or undoing a pairing would be a finding.
