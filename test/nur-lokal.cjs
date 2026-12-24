// Sperre für Tests, mit --require vor alles andere geladen: Wer von hier aus etwas anderes als diesen Rechner anwählt, endet sofort mit 97.
// Ein frischer Datenordner kennt nur den echten Proxy als Vorgabe; vergisst ein Test, seinen eigenen einzustellen, soll das auffallen und nie dort ankommen.
const net = require('node:net');
const { connect } = net.Socket.prototype;
net.Socket.prototype.connect = function (...args) {
  const o = Array.isArray(args[0]) ? args[0][0] : args[0], host = o && typeof o === 'object' ? (o.path && !o.port ? '' : o.host ?? 'localhost') : typeof o === 'number' || /^\d+$/.test(o) ? (typeof args[1] === 'string' ? args[1] : 'localhost') : '';
  if (host && !/^(localhost|127(\.\d+){3}|::1|\[::1\])$/.test(host)) { require('node:fs').writeSync(2, `TEST WOLLTE NACH AUSSEN: ${host}\n`); process.exit(97); }
  return connect.apply(this, args);
};
