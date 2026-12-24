// Für den Abschnitt „Standardproxy“ in praxis.mjs: Wer ihn anwählt, landet auf dem örtlichen Proxy des Tests, WB_STANDARDPROXY nennt den Port.
// nur-lokal.cjs bleibt davor und hält alles andere auf. Griffe die Umleitung nicht, endete der Dienst also mit 97, statt draußen anzukommen.
const net = require('node:net'), tls = require('node:tls');
const { connect } = tls, { fetch } = globalThis, port = Number(process.env.WB_STANDARDPROXY), HOST = 'werkbank-proxy.ittrail.cloud';
if (port) {
  tls.connect = (...a) => ((a[0]?.servername || a[0]?.host) === HOST ? net.connect(port, '127.0.0.1') : connect.apply(tls, a));
  globalThis.fetch = (url, o) => { const u = new URL(url); return fetch(u.host === HOST ? `http://127.0.0.1:${port}${u.pathname}` : url, o); };
}
