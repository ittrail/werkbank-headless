// Eine Sitzung, wie Claude sie aufschreibt, ohne dass eine lief: Eine Nachricht kommt mitten in der Arbeit. Sie steht dort nicht als „user“, sondern als Anhang.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** claude: der Ordner, den Claude sonst unter ~/.claude führt. Liefert die Sitzung und was davon im Verlauf stehen muss */
export function writtenSession(claude, cwd) {
  const id = randomUUID(), at = Date.now() - 600_000, line = (o, s) => JSON.stringify({ parentUuid: null, isSidechain: false, cwd, sessionId: id, entrypoint: 'cli', timestamp: new Date(at + s * 1000).toISOString(), ...o });
  const queued = (prompt, more, s) => line({ type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', prompt, ...more } }, s), dir = path.join(claude, 'projects', 'probe-verlauf');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), [
    line({ type: 'user', message: { role: 'user', content: 'Räum den Keller auf' } }, 0), line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Ich fange links an.' }] } }, 5),
    queued('Lass die Kiste mit dem Werkzeug stehen', { origin: { kind: 'human' }, humanTurn: true }, 10), queued('Nachricht einer anderen Sitzung', { origin: { kind: 'peer' }, isMeta: true }, 12),
    line({ type: 'assistant', requestId: 'req_1', message: { id: 'msg_1', model: 'claude-opus-5-6', role: 'assistant', content: [{ type: 'text', text: 'Fertig, die Kiste steht noch.' }], usage: { input_tokens: 3, output_tokens: 1234, cache_read_input_tokens: 5000, cache_creation_input_tokens: 70 } } }, 20), line({ type: 'ai-title', aiTitle: 'Keller aufräumen' }, 21), ''].join('\n'));
  fs.appendFileSync(path.join(claude, 'history.jsonl'), JSON.stringify({ sessionId: id, display: 'Räum den Keller auf', timestamp: at, project: cwd }) + '\n');
  return { id, turns: ['du: Räum den Keller auf', 'claude: Ich fange links an.', 'du: Lass die Kiste mit dem Werkzeug stehen', 'claude: Fertig, die Kiste steht noch.'] };
}
/** Der Verlauf dieser Sitzung, wie ihn eine Gegenstelle über die Verbindung liest. Vorher muss der Dienst sie gefunden haben */
export async function readFrom(kern, id, until) {
  const s = await until('Sitzung drüben in der Liste', () => kern.mixed().sessions.find((x) => x.id.endsWith(id)), 60_000);
  return (await kern.call('history', [s.id])).turns.map((x) => `${x.role}: ${x.text}`);
}
