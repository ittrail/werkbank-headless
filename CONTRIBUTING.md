# Contributing

Thank you for contributing. Issues and pull requests in English or German are welcome. For a
larger change, open an issue first, so that we can agree on the direction before you put work into it.

## Set up

You need Node.js 24 and the source of [werkbank](https://github.com/ittrail/werkbank) next to this
repository. For `npm run praxis` you also need
[werkbank-proxy](https://github.com/ittrail/werkbank-proxy), built with `npm ci && npm run build`. The
[README](README.md#building-from-source) has the commands.

## Checks

Run these before you open a pull request:

```sh
npm run typecheck
npm test
npm run praxis        # the real service, a real proxy, a second core on the other side
```

The tests create their own home and data folders and never touch your sessions. They cannot reach
anything beyond this computer: `test/nur-lokal.cjs` ends every process that tries.

`test/einbau/` tries out installing, updating and removing on real systems. These tests change the
computer they run on: use a container or a virtual machine. Each file says at the top how to run it.

This repository has no build pipeline. The maintainers run the checks and build the releases on
their own machines.

## Rules

- What the core can do belongs in the `werkbank` repository. This one only has what a computer without a
  screen needs.
- The service opens no port, also not on 127.0.0.1. Names, folders, digits, links and content never go
  into the log.
- Every command has `--help`, a German and an English text, and `--json` where a script might read it.
- Every text a person sees exists in German and English. The German one is written with "du",
  the English one in British spelling, both short and without advertising.
- Comments in the code and the documents in `docs/` are in German; names in the code are mostly
  English. Keep to what the file around your change does. If you write no German, comment in English.
- No values of real installations: no names, addresses, paths, invitation links, access codes or
  keys in code, tests, documents or pictures. Examples are made up.
- A new dependency needs a licence that fits the MIT licence. Add it to
  [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) if it ships with the product.
- Commit messages start with a prefix such as `feat:`, `fix:`, `docs:` or `test:` and say what
  changes for the person using it.

## Security and licence

Report a suspected vulnerability privately, see [SECURITY.md](SECURITY.md).

By contributing, you agree that your contribution is under the project's [MIT licence](LICENSE).
