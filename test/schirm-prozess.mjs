// Ein Terminal in einem eigenen Prozess, siehe schirm.mjs. Aufträge und Antworten gehen über den Kanal von fork.
import nodePty from 'node-pty';

let pty;
process.on('message', ({ start, write, size, kill }) => {
  if (start) {
    const [file, args, o] = start; pty = nodePty.spawn(file, args, o);
    if (process.platform === 'win32') onlyOwn(pty);
    pty.onData((data) => process.send?.({ data }, undefined, undefined, () => {}));
    pty.onExit(({ exitCode }) => { pty = undefined; process.send?.({ exit: exitCode }, undefined, undefined, () => {}); setTimeout(() => process.exit(), 6000); }); // so lange räumt node-pty die Konsole noch auf
  }
  if (write !== undefined) pty?.write(write);
  if (size) pty?.resize(...size);
  if (kill) end();
});
const end = () => { try { pty?.kill(); } catch { /* schon zu Ende */ } pty = undefined; };
process.on('disconnect', () => { end(); setTimeout(() => process.exit(), 6000); });
/**
 * Wie im Kern (terminal-host.ts): Beim Schließen kommt node-pty mit seiner Frage, wer noch an der Konsole hängt, meist zu spät und beendet fünf Sekunden später blind die Nummer der Shell.
 * Hat Windows sie inzwischen vergeben, endet irgendein Programm mit 1 und ohne ein Wort, auch eines aus einer Prüfung nebenan.
 */
function onlyOwn(t) {
  const agent = t._agent, ask = agent?._getConsoleProcessList;
  if (ask) agent._getConsoleProcessList = async () => (await ask.call(agent)).filter((pid) => pid !== t.pid || agent.exitCode === undefined);
}
