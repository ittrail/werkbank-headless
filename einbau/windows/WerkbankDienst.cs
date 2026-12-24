// Startet „werkbank run“ als Windows-Dienst (oder bei der Anmeldung), passt darauf auf und richtet den Dienst ein.
//
// Gebaut mit dem csc.exe, das jedes Windows 10 und 11 mitbringt, darum C# 5. Zwei Regeln bestimmen den Aufbau:
//  1. Ein Dienst meldet ein Administratorkonto mit vollen Rechten an, ohne Benutzerkontensteuerung. Dieses Programm liegt
//     deshalb unter „Programme“, wo nur Administratoren schreiben, und seine Angaben stehen in HKLM. Node und Claude
//     dagegen liegen im Ordner des Benutzers und bekommen dieselben beschränkten Rechte wie nach einer Anmeldung am
//     Bildschirm. Sonst könnte jedes Programm des Benutzers über den Dienst Administrator werden.
//  2. Das Kennwort steht nur im Speicher dieses Prozesses, nie in einer Befehlszeile, einer Datei oder einem Protokoll.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32;

[assembly: AssemblyTitle("Werkbank-Dienst")]
[assembly: AssemblyProduct("Werkbank")]
[assembly: AssemblyCompany("IT-Trail GmbH")]
[assembly: AssemblyCopyright("IT-Trail GmbH")]

/// <summary>Ergebnis als Exitcode: Über die Grenze der Benutzerkontensteuerung kommt nichts anderes zurück.</summary>
enum Ende
{
    Gut = 0, Fehler = 1, Aufruf = 2, KeineRechte = 10, Abgebrochen = 11, KennwortFalsch = 12, KennwortLeer = 13, KontoGesperrt = 14,
    DomaeneWeg = 15, Richtlinie = 16, FremderDienst = 17, OrdnerOffen = 18, StartetNicht = 19, KeinDienst = 20, KennwortGeaendert = 21, WirdGeloescht = 22
}

static class Programm
{
    [STAThread]
    static int Main(string[] args)
    {
        var a = new Angaben(args);
        Texte.Sprache = a["sprache"] ?? Texte.Sprache;
        string name = a["name"] ?? "Werkbank";
        try
        {
            switch (a.Befehl)
            {
                case "dienst": ServiceBase.Run(new Dienst(name)); return 0;
                case "wache": return Wache.Laufen(name, Plan.Aus(a));
                case "einrichten": return (int)Einrichtung.Einrichten(name, a);
                case "entfernen": return (int)Einrichtung.Entfernen(name, a);
                case "starten": return (int)Verwalter.Starten(name);
                case "anhalten": return (int)Verwalter.Anhalten(name);
                case "zustand": Console.Out.WriteLine(Verwalter.Zustand(name)); return 0;
                default: return (int)Ende.Aufruf;
            }
        }
        catch (Win32Exception e)
        {
            Melden(e.Message + " (" + e.NativeErrorCode + ")");
            return e.NativeErrorCode == Win.ZugriffVerweigert ? (int)Ende.KeineRechte : (int)Ende.Fehler;
        }
        catch (Exception e) { Melden(e.Message); return (int)Ende.Fehler; }
    }
    /// <summary>
    /// Ein Satz auf stderr. Ist das ein Terminal, gibt Windows es einem Programm ohne eigene Konsole nicht mit: Es muss sich selbst an das des Aufrufers
    /// hängen, sonst ist der Satz verloren. Umgeleitet schriebe .NET nicht in UTF-8, wie der Aufrufer es liest.
    /// </summary>
    public static void Melden(string text)
    {
        if (Win.GetStdHandle(-12) == IntPtr.Zero) using (var k = new Konsole(false)) k.Zeile(text);
        else using (var s = Console.OpenStandardError()) { byte[] b = new UTF8Encoding(false).GetBytes(text + "\r\n"); s.Write(b, 0, b.Length); }
    }
}

/// <summary>Befehlszeile: ein Befehl, danach „--name wert“; ein Schalter ohne Wert gilt als „ja“.</summary>
sealed class Angaben
{
    readonly Dictionary<string, string> werte = new Dictionary<string, string>();
    public readonly string Befehl;
    public Angaben(string[] args)
    {
        Befehl = args.Length > 0 ? args[0] : "";
        for (int i = 1; i < args.Length; i++)
        {
            if (!args[i].StartsWith("--")) continue;
            bool wert = i + 1 < args.Length && !args[i + 1].StartsWith("--");
            werte[args[i].Substring(2)] = wert ? args[++i] : "ja";
        }
    }
    public string this[string name] { get { string w; return werte.TryGetValue(name, out w) ? w : null; } }
}

/// <summary>Was laufen soll. Beim Dienst steht es in HKLM, wo es nur ein Administrator ändern kann.</summary>
sealed class Plan
{
    public string Node, Skript, Daten;
    public static Plan Aus(Angaben a) { return new Plan { Node = a["node"], Skript = a["skript"], Daten = a["daten"] }.Geprueft(); }
    public static Plan Aus(RegistryKey k)
    {
        return new Plan { Node = k.GetValue("Node") as string, Skript = k.GetValue("Skript") as string, Daten = k.GetValue("Daten") as string }.Geprueft();
    }
    public void Schreiben(RegistryKey k) { k.SetValue("Node", Node); k.SetValue("Skript", Skript); k.SetValue("Daten", Daten); }
    Plan Geprueft()
    {
        foreach (string p in new[] { Node, Skript, Daten })
            if (string.IsNullOrEmpty(p) || !Path.IsPathRooted(p) || p.IndexOf('"') >= 0) throw new ArgumentException(Texte.T("win.angabenFehlen"));
        return this;
    }
}

/// <summary>Dieselben Textdateien wie der Rest des Einbaus, beim Bauen eingebettet.</summary>
static class Texte
{
    static Dictionary<string, object> tafel;
    static string sprache = System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName;
    public static string Sprache { get { return sprache; } set { sprache = value; tafel = null; } }
    public static string T(string schluessel, params string[] werte)
    {
        if (tafel == null)
            using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream(sprache == "de" ? "de.json" : "en.json"))
            using (var r = new StreamReader(s, Encoding.UTF8)) tafel = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(r.ReadToEnd());
        object t;
        string text = tafel.TryGetValue(schluessel, out t) ? (string)t : schluessel;
        for (int i = 0; i + 1 < werte.Length; i += 2) text = text.Replace("{" + werte[i] + "}", werte[i + 1]);
        // `Befehle` hebt die Befehlszeile farbig hervor, hier stehen sie in Anführungszeichen
        return Regex.Replace(text, "`([^`]*)`", sprache == "de" ? "„$1“" : "\"$1\"");
    }
}

/// <summary>Der Dienst selbst.</summary>
sealed class Dienst : ServiceBase
{
    const int VorDemHerunterfahren = 15, NimmtVorherEntgegen = 0x100;
    Aufsicht aufsicht;
    public Dienst(string name)
    {
        ServiceName = name; AutoLog = false; CanStop = true; CanShutdown = true; CanHandlePowerEvent = true;
        // Beim Herunterfahren lässt Windows einem gewöhnlichen Dienst fünf Sekunden. Wer sich vorher rufen lässt, bekommt die
        // Zeit, die Agents zu beenden und alles zu speichern. ServiceBase kennt das nicht, das Feld heißt seit .NET 2 so.
        var f = typeof(ServiceBase).GetField("acceptedCommands", BindingFlags.Instance | BindingFlags.NonPublic);
        if (f != null) f.SetValue(this, (int)f.GetValue(this) | NimmtVorherEntgegen);
    }
    protected override void OnStart(string[] args)
    {
        Plan plan;
        using (var k = Registry.LocalMachine.OpenSubKey(Einrichtung.Schluessel(ServiceName)))
        {
            Texte.Sprache = k.GetValue("Sprache") as string ?? Texte.Sprache;
            plan = Plan.Aus(k);
        }
        aufsicht = new Aufsicht(plan, Melden);
        aufsicht.Fertig += delegate { Stop(); };
        aufsicht.Start();
    }
    protected override void OnStop() { if (aufsicht != null) { RequestAdditionalTime(Aufsicht.FristMs + 10000); aufsicht.Beenden(); } }
    protected override void OnShutdown() { if (aufsicht != null) aufsicht.Beenden(); }
    protected override void OnCustomCommand(int befehl) { if (befehl == VorDemHerunterfahren) Stop(); }
    protected override bool OnPowerEvent(PowerBroadcastStatus s)
    {
        if (s == PowerBroadcastStatus.ResumeAutomatic && aufsicht != null) aufsicht.Aufgewacht();
        return true;
    }
    void Melden(string text, bool fehler)
    {
        try { EventLog.WriteEntry(ServiceName, text, fehler ? EventLogEntryType.Error : EventLogEntryType.Information, fehler ? 2 : 1); }
        catch { /* ein volles Ereignisprotokoll hält den Dienst nicht auf */ }
    }
}

/// <summary>Ohne Dienst: von der Aufgabenplanung bei der Anmeldung gestartet, ohne Fenster.</summary>
static class Wache
{
    /// <summary>Für den ganzen PC sichtbar, damit „service stop“ sie auch über SSH findet, und je Konto ein eigener.</summary>
    static string Zeichen(string name, string wofuer) { return "Global\\Werkbank-" + wofuer + "-" + name + "-" + Zugriff.Ich.Value; }
    public static bool Laeuft(string name)
    {
        Mutex m;
        if (!Mutex.TryOpenExisting(Zeichen(name, "Wache"), out m)) return false;
        m.Dispose();
        return true;
    }
    public static int Laufen(string name, Plan plan)
    {
        bool erste;
        using (var sperre = new Mutex(true, Zeichen(name, "Wache"), out erste))
        using (var ende = new EventWaitHandle(false, EventResetMode.ManualReset, Zeichen(name, "Halt")))
        {
            if (!erste) return 0;
            ende.Reset();
            // Ein Ereignisprotokoll steht nur dem Dienst offen, hier gehört der Hinweis zu den Fehlern von Node
            var a = new Aufsicht(plan, delegate(string text, bool fehler) { try { File.AppendAllText(Path.Combine(plan.Daten, Kindprozess.Fehlerdatei), DateTime.Now.ToString("s") + " " + text + "\r\n"); } catch (IOException) { } });
            a.Fertig += delegate { ende.Set(); };
            SystemEvents.PowerModeChanged += delegate(object s, PowerModeChangedEventArgs e) { if (e.Mode == PowerModes.Resume) a.Aufgewacht(); };
            // Beim Abmelden bleiben wenige Sekunden: sauber beenden, statt die Agents mitten im Schreiben zu treffen
            SystemEvents.SessionEnding += delegate { a.Beenden(); ende.Set(); };
            a.Start();
            ende.WaitOne();
            a.Beenden();
            return 0;
        }
    }
    public static Ende Anhalten(string name)
    {
        EventWaitHandle halt;
        if (EventWaitHandle.TryOpenExisting(Zeichen(name, "Halt"), out halt)) using (halt) halt.Set();
        for (var uhr = Stopwatch.StartNew(); Laeuft(name); Thread.Sleep(100)) if (uhr.ElapsedMilliseconds > Aufsicht.FristMs + 10000) return Ende.Fehler;
        return Ende.Gut;
    }
}

/// <summary>Startet Node, startet es nach einem Absturz neu und beendet es sauber samt allem, was darin läuft.</summary>
sealed class Aufsicht
{
    public const int FristMs = 25000;
    const int LaengsterAbstandMs = 300000, StabilMs = 600000, GibtLautAb = 5, HilftNicht = 4, GleichWieder = 5;
    readonly Plan plan;
    readonly Action<string, bool> melden;
    readonly ManualResetEvent halt = new ManualResetEvent(false);
    Thread faden;
    volatile Kindprozess laufend;
    /// <summary>Das Programm hat sich selbst beendet und soll aus bleiben.</summary>
    public event Action Fertig;

    public Aufsicht(Plan plan, Action<string, bool> melden) { this.plan = plan; this.melden = melden; }
    public void Start() { faden = new Thread(Schleife) { IsBackground = true, Name = "Aufsicht" }; faden.Start(); }
    public void Beenden() { halt.Set(); if (faden != null) faden.Join(FristMs + 5000); }
    public void Aufgewacht() { var k = laufend; if (k != null) k.Sagen("wake"); }

    void Schleife()
    {
        int abstuerze = 0;
        while (!halt.WaitOne(0))
        {
            var uhr = Stopwatch.StartNew();
            string warum;
            try
            {
                using (var kind = laufend = Kindprozess.Starten(plan))
                {
                    if (WaitHandle.WaitAny(new WaitHandle[] { halt, kind.Lebt }) == 0)
                    {
                        // Erst bitten, dann schließen: Am Ende des Blocks geht das Auftragsobjekt zu und nimmt alles mit, was noch lebt
                        kind.Sagen("stop"); kind.Lebt.WaitOne(FristMs);
                        return;
                    }
                    uint code = kind.Exitcode;
                    // „service restart“ aus einem Terminal, das darin lief: Mit ihm endete auch der Aufruf, wieder starten kann nur noch dieses Programm
                    if (code == GleichWieder) { abstuerze = 0; continue; }
                    if (code == 0 || code == HilftNicht) { if (code != 0) melden(Texte.T("win.hilftNicht", "datei", Path.Combine(plan.Daten, "protokoll.log")), true); faden = null; if (Fertig != null) Fertig(); return; }
                    warum = Texte.T("win.abgestuerzt", "code", code > 255 ? "0x" + code.ToString("X8") : code.ToString());
                }
            }
            catch (Exception e) { warum = Texte.T("win.startFehler", "warum", e.Message); }
            if (uhr.ElapsedMilliseconds > StabilMs) abstuerze = 0;
            int pause = (int)Math.Min(LaengsterAbstandMs, 1000L << Math.Min(abstuerze, 20));
            abstuerze++;
            // Einmal beim ersten Mal, einmal wenn es nicht besser wird: Ein Admin braucht den Hinweis, nicht jede Wiederholung
            if (abstuerze == 1) melden(warum + " " + Texte.T("win.neustart"), true);
            else if (abstuerze == GibtLautAb) melden(warum + " " + Texte.T("win.immerWieder", "datei", Path.Combine(plan.Daten, Kindprozess.Fehlerdatei)), true);
            halt.WaitOne(pause);
        }
    }
}

/// <summary>Ein laufendes Node in einem Auftragsobjekt: Stirbt dieses Programm, stirbt alles darin mit.</summary>
sealed class Kindprozess : IDisposable
{
    public const string Fehlerdatei = "dienst-fehler.log";
    const long HoechstensBytes = 256 * 1024;
    IntPtr job, prozess;
    AnonymousPipeServerStream eingabe;
    public ManualResetEvent Lebt { get; private set; }
    public uint Exitcode { get { uint c; return Win.GetExitCodeProcess(prozess, out c) ? c : 1; } }

    public static Kindprozess Starten(Plan plan)
    {
        var k = new Kindprozess();
        IntPtr recht = IntPtr.Zero, umgebung = IntPtr.Zero, fehler = Win.KeinHandle, nichts = Win.KeinHandle;
        try
        {
            k.eingabe = new AnonymousPipeServerStream(PipeDirection.Out, HandleInheritability.Inheritable);
            k.job = Win.Pruefen(Win.CreateJobObject(IntPtr.Zero, null));
            var grenze = new Win.JobGrenzen(); grenze.Grund.LimitFlags = Win.JobStirbtMit;
            Win.Pruefen(Win.SetInformationJobObject(k.job, 9, ref grenze, Marshal.SizeOf(grenze)));

            bool beschraenkt;
            recht = Zugriff.WieAmBildschirm(out beschraenkt);
            umgebung = Umgebung(recht, plan);
            fehler = FehlerdateiOeffnen(recht, plan.Daten);
            var offen = new Win.Sicherheit { Laenge = Marshal.SizeOf(typeof(Win.Sicherheit)), Vererben = true };
            nichts = Win.CreateFile("NUL", 0xC0000000, 3, ref offen, 3, 0, IntPtr.Zero);

            var si = new Win.Startangaben(); si.Groesse = Marshal.SizeOf(si); si.Flags = 0x100; // STARTF_USESTDHANDLES
            si.Eingabe = k.eingabe.ClientSafePipeHandle.DangerousGetHandle(); si.Ausgabe = nichts; si.Fehler = fehler == Win.KeinHandle ? nichts : fehler;
            Win.Prozessangaben pi;
            var zeile = new StringBuilder("\"" + plan.Node + "\" \"" + plan.Skript + "\" run --supervised");
            // Angehalten starten: Es muss im Auftragsobjekt liegen, bevor es selbst etwas startet
            const uint art = 0x4 | 0x400 | 0x08000000 | 0x200; // CREATE_SUSPENDED, UNICODE_ENVIRONMENT, NO_WINDOW, NEW_PROCESS_GROUP
            string ordner = Path.GetDirectoryName(plan.Skript);
            Win.Pruefen(beschraenkt
                ? Win.CreateProcessAsUser(recht, plan.Node, zeile, IntPtr.Zero, IntPtr.Zero, true, art, umgebung, ordner, ref si, out pi)
                : Win.CreateProcess(plan.Node, zeile, IntPtr.Zero, IntPtr.Zero, true, art, umgebung, ordner, ref si, out pi));
            k.prozess = pi.Prozess;
            k.eingabe.DisposeLocalCopyOfClientHandle();
            bool drin = Win.AssignProcessToJobObject(k.job, pi.Prozess);
            int nr = Marshal.GetLastWin32Error();
            if (!drin) Win.TerminateProcess(pi.Prozess, 1);
            Win.ResumeThread(pi.Faden); Win.CloseHandle(pi.Faden);
            if (!drin) throw new Win32Exception(nr);
            k.Lebt = new ManualResetEvent(false) { SafeWaitHandle = new Microsoft.Win32.SafeHandles.SafeWaitHandle(pi.Prozess, false) };
            var fertig = k; k = null;
            return fertig;
        }
        finally
        {
            if (k != null) k.Dispose();
            if (recht != IntPtr.Zero) Win.CloseHandle(recht);
            if (umgebung != IntPtr.Zero) Marshal.FreeHGlobal(umgebung);
            if (fehler != Win.KeinHandle) Win.CloseHandle(fehler);
            if (nichts != Win.KeinHandle) Win.CloseHandle(nichts);
        }
    }
    /// <summary>Eine Zeile an die Eingabe von Node. Dieselbe Leitung zeigt ihm auch, dass die Aufsicht noch lebt.</summary>
    public void Sagen(string befehl)
    {
        try { byte[] b = Encoding.ASCII.GetBytes(befehl + "\n"); eingabe.Write(b, 0, b.Length); eingabe.Flush(); }
        catch (IOException) { } catch (ObjectDisposedException) { } // eben beendet
    }
    public void Dispose()
    {
        if (eingabe != null) eingabe.Dispose();
        if (job != IntPtr.Zero) { Win.CloseHandle(job); job = IntPtr.Zero; }
        if (prozess != IntPtr.Zero) { Win.WaitForSingleObject(prozess, 5000); Win.CloseHandle(prozess); prozess = IntPtr.Zero; }
    }

    /// <summary>Frisch vom System statt der eigenen: So gilt ein geänderter PATH schon nach einem Neustart des Dienstes.</summary>
    static IntPtr Umgebung(IntPtr recht, Plan plan)
    {
        var alle = new SortedDictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        IntPtr block;
        Win.Pruefen(Win.CreateEnvironmentBlock(out block, recht, false));
        try
        {
            for (IntPtr p = block; ; )
            {
                string s = Marshal.PtrToStringUni(p);
                if (s.Length == 0) break;
                p = new IntPtr(p.ToInt64() + (s.Length + 1) * 2);
                int g = s.IndexOf('=', 1);
                if (g > 0) alle[s.Substring(0, g)] = s.Substring(g + 1);
            }
        }
        finally { Win.DestroyEnvironmentBlock(block); }
        alle["WERKBANK_DATA"] = plan.Daten;
        alle["WERKBANK_AUFSICHT"] = "windows";
        var sb = new StringBuilder();
        foreach (var e in alle) sb.Append(e.Key).Append('=').Append(e.Value).Append('\0');
        sb.Append('\0');
        return Marshal.StringToHGlobalUni(sb.ToString());
    }

    /// <summary>Nur was Node vor dem eigenen Protokoll schreibt, etwa „Modul fehlt“. Geöffnet mit den Rechten des Benutzers: Der Ordner gehört ihm, eine Verknüpfung darin darf nicht an fremde Dateien führen.</summary>
    static IntPtr FehlerdateiOeffnen(IntPtr recht, string daten)
    {
        string datei = Path.Combine(daten, Fehlerdatei);
        return Zugriff.Als(recht, delegate
        {
            try { Directory.CreateDirectory(daten); if (File.Exists(datei) && new FileInfo(datei).Length > HoechstensBytes) File.Delete(datei); } catch { return Win.KeinHandle; }
            var offen = new Win.Sicherheit { Laenge = Marshal.SizeOf(typeof(Win.Sicherheit)), Vererben = true };
            return Win.CreateFile(datei, 0x4, 7, ref offen, 4, 0x80, IntPtr.Zero); // FILE_APPEND_DATA, OPEN_ALWAYS
        });
    }
}

/// <summary>Rechte: beschränkt wie nach der Anmeldung am Bildschirm, und wer in einen Ordner schreiben darf.</summary>
static class Zugriff
{
    public static bool Admin { get { using (var ich = WindowsIdentity.GetCurrent()) return new WindowsPrincipal(ich).IsInRole(WindowsBuiltInRole.Administrator); } }
    public static SecurityIdentifier Ich { get { using (var ich = WindowsIdentity.GetCurrent()) return ich.User; } }

    /// <summary>
    /// Bekommt dieses Konto am Bildschirm zuerst nur beschränkte Rechte? Ohne Benutzerkontensteuerung und beim eingebauten Administrator, wie er auf
    /// Servern üblich ist, gibt Windows gleich alle. Dann schützt eine Beschränkung hier nichts und nähme ihm nur, was er sonst kann.
    /// </summary>
    static bool Getrennt
    {
        get
        {
            using (var k = Registry.LocalMachine.OpenSubKey("SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System"))
            {
                Func<string, int, int> wert = delegate(string n, int sonst) { return k == null ? sonst : (k.GetValue(n) as int?) ?? sonst; };
                return wert("EnableLUA", 1) != 0 && (!Ich.IsWellKnown(WellKnownSidType.AccountAdministratorSid) || wert("FilterAdministratorToken", 0) != 0);
            }
        }
    }
    /// <summary>Hat dieser Prozess Administratorrechte, bekommt das Ergebnis die beschränkten Rechte, die Windows demselben Menschen am Bildschirm gibt.</summary>
    public static IntPtr WieAmBildschirm(out bool beschraenkt)
    {
        IntPtr ganz, weniger;
        Win.Pruefen(Win.OpenProcessToken(Process.GetCurrentProcess().Handle, 0xF01FF, out ganz)); // TOKEN_ALL_ACCESS
        beschraenkt = Admin && Getrennt;
        if (!beschraenkt) return ganz;
        try { Win.Pruefen(Win.CreateRestrictedToken(ganz, 4, 0, IntPtr.Zero, 0, IntPtr.Zero, 0, IntPtr.Zero, out weniger)); } // LUA_TOKEN
        finally { Win.CloseHandle(ganz); }
        string ich = Ich.Value;
        // Was damit angelegt wird, gehört dem Benutzer und steht ihm offen, sonst käme die CLI an die Steuerleitung nicht heran
        var acl = new RawSecurityDescriptor("D:(A;;GA;;;SY)(A;;GA;;;BA)(A;;GA;;;" + ich + ")").DiscretionaryAcl;
        var bytes = new byte[acl.BinaryLength]; acl.GetBinaryForm(bytes, 0);
        Setzen(weniger, 4, Bytes(Ich), false);   // TokenOwner
        Setzen(weniger, 6, bytes, false);        // TokenDefaultDacl
        Setzen(weniger, 25, Bytes(new SecurityIdentifier("S-1-16-8192")), true); // TokenIntegrityLevel: mittel
        return weniger;
    }
    static byte[] Bytes(SecurityIdentifier s) { var b = new byte[s.BinaryLength]; s.GetBinaryForm(b, 0); return b; }
    /// <summary>Alle drei Angaben beginnen mit einem Zeiger auf ihren Inhalt; die Stufe trägt dahinter noch eine Kennzeichnung.</summary>
    static void Setzen(IntPtr token, int was, byte[] inhalt, bool stufe)
    {
        int kopf = IntPtr.Size * (stufe ? 2 : 1);
        IntPtr p = Marshal.AllocHGlobal(kopf + inhalt.Length);
        try
        {
            Marshal.WriteIntPtr(p, new IntPtr(p.ToInt64() + kopf));
            if (stufe) Marshal.WriteIntPtr(p, IntPtr.Size, new IntPtr(0x20)); // SE_GROUP_INTEGRITY
            Marshal.Copy(inhalt, 0, new IntPtr(p.ToInt64() + kopf), inhalt.Length);
            Win.Pruefen(Win.SetTokenInformation(token, was, p, kopf + inhalt.Length));
        }
        finally { Marshal.FreeHGlobal(p); }
    }

    public static T Als<T>(IntPtr recht, Func<T> tun)
    {
        Win.Pruefen(Win.ImpersonateLoggedOnUser(recht));
        try { return tun(); } finally { Win.RevertToSelf(); }
    }

    /// <summary>
    /// Nennt den Ordner, den außer dem Benutzer, dem System und Administratoren noch jemand austauschen könnte, sonst null.
    /// Bei den Ordnern darüber zählt nur, was ein Umbenennen oder Löschen erlaubt: Unter C:\ darf jeder Ordner anlegen, das ist kein Loch.
    /// </summary>
    public static string OffenerOrdner(string pfad, SecurityIdentifier benutzer)
    {
        const FileSystemRights tauschen = FileSystemRights.Delete | FileSystemRights.DeleteSubdirectoriesAndFiles | FileSystemRights.ChangePermissions | FileSystemRights.TakeOwnership;
        const FileSystemRights schreiben = tauschen | FileSystemRights.WriteData | FileSystemRights.AppendData;
        bool innen = true;
        for (var d = new DirectoryInfo(pfad); d != null; d = d.Parent, innen = false)
        {
            var rechte = d.GetAccessControl(AccessControlSections.Access | AccessControlSections.Owner);
            // Wem ein Ordner gehört, der darf seine Rechte ändern
            if (!Vertraut((SecurityIdentifier)rechte.GetOwner(typeof(SecurityIdentifier)), benutzer)) return d.FullName;
            var regeln = rechte.GetAccessRules(true, true, typeof(SecurityIdentifier));
            foreach (FileSystemAccessRule r in regeln)
            {
                if (r.AccessControlType != AccessControlType.Allow || (r.PropagationFlags & PropagationFlags.InheritOnly) != 0) continue;
                if (Vertraut((SecurityIdentifier)r.IdentityReference, benutzer)) continue;
                var recht = innen ? schreiben : tauschen;
                // 0x10000000 und 0x40000000: „alles“ und „schreiben“ in der allgemeinen Form
                if ((r.FileSystemRights & recht) != 0 || ((int)r.FileSystemRights & 0x50000000) != 0) return d.FullName;
            }
        }
        return null;
    }
    /// <summary>TrustedInstaller gehört Windows; ein App-Container (S-1-15) darf nie mehr als der Benutzer, der ihn startet.</summary>
    static bool Vertraut(SecurityIdentifier s, SecurityIdentifier benutzer)
    {
        return s == benutzer || s.IsWellKnown(WellKnownSidType.LocalSystemSid) || s.IsWellKnown(WellKnownSidType.BuiltinAdministratorsSid) || s.IsWellKnown(WellKnownSidType.CreatorOwnerSid)
            || s.Value.StartsWith("S-1-5-80-956008885-") || s.Value.StartsWith("S-1-15-");
    }
}

/// <summary>Starten, anhalten, nachsehen: geht nach dem Einrichten ohne Administratorrechte.</summary>
static class Verwalter
{
    static readonly TimeSpan Warten = TimeSpan.FromMilliseconds(Aufsicht.FristMs + 15000);
    public static bool Laeuft(string name) { if (!Da(name)) return false; using (var d = new ServiceController(name)) return d.Status != ServiceControllerStatus.Stopped; }
    public static bool Da(string name) { using (var k = Registry.LocalMachine.OpenSubKey(Einrichtung.Schluessel(name, ""))) return k != null && !Vorgemerkt(k, name); }
    /// <summary>
    /// Entfernt, aber ein anderes Programm hat ihn noch offen, etwa das Fenster „Dienste“: Bis es loslässt, bleibt der Eintrag stehen. Von Hand mit sc.exe
    /// entfernt, läuft ein Dienst bis zum Anhalten trotzdem weiter, und solange ist er da.
    /// </summary>
    static bool Vorgemerkt(RegistryKey dienst, string name)
    {
        if ((dienst.GetValue("DeleteFlag") as int? ?? 0) == 0) return false;
        try { using (var d = new ServiceController(name)) return d.Status == ServiceControllerStatus.Stopped; }
        catch (InvalidOperationException) { return true; } // in diesem Augenblick gestrichen
    }
    /// <summary>Wartet, bis Windows einen entfernten Dienst ganz gestrichen hat. Meist dauert das nur einen Augenblick. false = jemand hält ihn weiter offen</summary>
    public static bool Gestrichen(string name)
    {
        for (var uhr = Stopwatch.StartNew(); ; Thread.Sleep(100))
        {
            using (var k = Registry.LocalMachine.OpenSubKey(Einrichtung.Schluessel(name, ""))) if (k == null || !Vorgemerkt(k, name)) return true;
            if (uhr.ElapsedMilliseconds > 5000) return false;
        }
    }
    public static Ende Starten(string name)
    {
        if (!Da(name)) return Ende.KeinDienst;
        using (var d = new ServiceController(name))
        {
            if (d.Status == ServiceControllerStatus.StopPending) d.WaitForStatus(ServiceControllerStatus.Stopped, Warten);
            if (d.Status == ServiceControllerStatus.Running) return Ende.Gut;
            try { if (d.Status != ServiceControllerStatus.StartPending) d.Start(); d.WaitForStatus(ServiceControllerStatus.Running, Warten); }
            catch (System.ServiceProcess.TimeoutException) { return Ende.StartetNicht; }
            catch (InvalidOperationException e)
            {
                var w = e.InnerException as Win32Exception;
                if (w == null) throw;
                if (w.NativeErrorCode == Win.AnmeldungDesDienstes) return Ende.KennwortGeaendert;
                Programm.Melden(w.Message + " (" + w.NativeErrorCode + ")");
                return w.NativeErrorCode == Win.ZugriffVerweigert ? Ende.KeineRechte : Ende.StartetNicht;
            }
            return Ende.Gut;
        }
    }
    public static Ende Anhalten(string name)
    {
        if (!Da(name)) return Wache.Anhalten(name);
        using (var d = new ServiceController(name))
        {
            if (d.Status == ServiceControllerStatus.Stopped) return Ende.Gut;
            try { if (d.Status != ServiceControllerStatus.StopPending) d.Stop(); d.WaitForStatus(ServiceControllerStatus.Stopped, Warten); }
            catch (System.ServiceProcess.TimeoutException) { return Ende.Fehler; }
            catch (InvalidOperationException e)
            {
                var w = e.InnerException as Win32Exception;
                if (w == null) throw;
                Programm.Melden(w.Message + " (" + w.NativeErrorCode + ")");
                return w.NativeErrorCode == Win.ZugriffVerweigert ? Ende.KeineRechte : Ende.Fehler;
            }
            return Ende.Gut;
        }
    }
    /// <summary>
    /// Unter „Programme“ schreibt nur ein Administrator, eine Aktualisierung lässt das Dienstprogramm dort darum stehen. scripts/paket.mjs trägt als
    /// Produktversion die Prüfsumme des Quelltexts ein: Nur wenn der sich geändert hat, lohnt es, den Menschen damit zu behelligen.
    /// </summary>
    static bool Veraltet(string name)
    {
        try { return FileVersionInfo.GetVersionInfo(Einrichtung.Programmdatei(name)).ProductVersion != FileVersionInfo.GetVersionInfo(Assembly.GetExecutingAssembly().Location).ProductVersion; }
        catch (IOException) { return false; }
    }
    /// <summary>Als JSON, denn die Ausgabe von sc.exe ist je nach Sprache von Windows eine andere.</summary>
    public static string Zustand(string name)
    {
        var aus = new Dictionary<string, object>();
        aus["installed"] = false; aus["watching"] = Wache.Laeuft(name); Aufgabe(name, aus);
        using (var k = Registry.LocalMachine.OpenSubKey(Einrichtung.Schluessel(name, "")))
            if (k != null && !Vorgemerkt(k, name))
                using (var d = new ServiceController(name))
                {
                    aus["installed"] = true; aus["state"] = d.Status.ToString(); aus["account"] = k.GetValue("ObjectName"); aus["image"] = k.GetValue("ImagePath"); aus["outdated"] = Veraltet(name);
                    using (var p = k.OpenSubKey("Parameters")) if (p != null) { aus["sid"] = p.GetValue("Konto"); aus["script"] = p.GetValue("Skript"); aus["data"] = p.GetValue("Daten"); }
                }
        // Ohne Fenster schreibt .NET nicht in UTF-8. Umlaute in Pfaden kommen darum als \uXXXX, das liest jeder gleich
        return Regex.Replace(new JavaScriptSerializer().Serialize(aus), "[^\\x00-\\x7f]", delegate(Match m) { return "\\u" + ((int)m.Value[0]).ToString("x4"); });
    }
    /// <summary>
    /// Skript und Datenordner der Aufgabe, die bei der Anmeldung startet; nichts, wenn es keine gibt. Gefragt wird die Aufgabenplanung selbst, denn schtasks.exe
    /// verliert in seiner Ausgabe Zeichen, die es in der Zeichentabelle der Eingabeaufforderung nicht gibt.
    /// </summary>
    static void Aufgabe(string name, Dictionary<string, object> aus)
    {
        try
        {
            object planung = Activator.CreateInstance(Type.GetTypeFromProgID("Schedule.Service", true));
            Rufen(planung, "Connect");
            object aufgabe = Rufen(Rufen(planung, "GetFolder", "\\"), "GetTask", name);
            string xml = (string)aufgabe.GetType().InvokeMember("Xml", BindingFlags.GetProperty, null, aufgabe, null);
            // Rückstriche vor dem schließenden Anführungszeichen stehen dort doppelt, GetFullPath macht wieder einen daraus
            foreach (Match m in Regex.Matches(System.Net.WebUtility.HtmlDecode(xml), "--(skript|daten) \"([^\"]+)\"")) aus[m.Groups[1].Value == "skript" ? "task" : "data"] = Path.GetFullPath(m.Groups[2].Value);
        }
        catch (Exception e)
        {
            // Keine Aufgabe dieses Namens, eine von einem anderen Konto, oder die Aufgabenplanung ist abgeschaltet. .NET meldet das je nach Fehlernummer verpackt oder als eigene Ausnahme
            if (e is TargetInvocationException || e is COMException || e is IOException || e is UnauthorizedAccessException) return;
            throw;
        }
    }
    static object Rufen(object wen, string was, params object[] womit) { return wen.GetType().InvokeMember(was, BindingFlags.InvokeMethod, null, wen, womit); }
}

/// <summary>Anlegen und entfernen. Braucht Administratorrechte und holt sie sich nur für diesen Schritt.</summary>
static class Einrichtung
{
    public static string Schluessel(string name, string unter = "\\Parameters") { return "SYSTEM\\CurrentControlSet\\Services\\" + name + unter; }
    static string Ordner(string name) { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), name + "-Dienst"); }
    public static string Programmdatei(string name) { return Path.Combine(Ordner(name), "WerkbankDienst.exe"); }

    public static Ende Einrichten(string name, Angaben a)
    {
        var plan = Plan.Aus(a);
        var sid = a["sid"] == null ? Zugriff.Ich : new SecurityIdentifier(a["sid"]);
        if (!Zugriff.Admin) return Erhoeht("einrichten", name, sid, "--node", plan.Node, "--skript", plan.Skript, "--daten", plan.Daten);
        using (var konsole = new Konsole(a["fenster"] != null))
        {
            Ende e;
            bool lief = Verwalter.Laeuft(name);
            try { e = Anlegen(name, plan, sid, konsole); }
            catch (Win32Exception w) { konsole.Zeile(w.Message + " (" + w.NativeErrorCode + ")"); e = Ende.Fehler; }
            catch (Exception x) { konsole.Zeile(x.Message); e = Ende.Fehler; }
            // Was auch schiefging: Ein Dienst, der vorher lief, soll es danach wieder tun
            if (e != Ende.Gut && lief && !Verwalter.Laeuft(name))
            {
                Ende wieder;
                try { wieder = Verwalter.Starten(name); } catch (Exception) { wieder = Ende.StartetNicht; }
                konsole.Zeile(Texte.T(wieder == Ende.Gut ? "win.laeuftWieder" : "win.bleibtStehen"));
                // „Abgebrochen, es bleibt alles, wie es war“ stimmte dann nicht
                if (wieder != Ende.Gut && e == Ende.Abgebrochen) e = wieder;
            }
            if (e != Ende.Gut) konsole.Lesenlassen();
            return e;
        }
    }

    static Ende Anlegen(string name, Plan plan, SecurityIdentifier sid, Konsole konsole)
    {
        var konto = Konto.Aus(sid);
        string offen = Zugriff.OffenerOrdner(Path.GetDirectoryName(plan.Skript), sid) ?? Zugriff.OffenerOrdner(Path.GetDirectoryName(plan.Node), sid);
        if (offen != null) { konsole.Zeile(Texte.T("win.ordnerOffen", "ordner", offen)); return Ende.OrdnerOffen; }

        if (!Verwalter.Gestrichen(name)) { konsole.Zeile(Texte.T("win.wirdGeloescht", "name", name)); return Ende.WirdGeloescht; }
        bool gibtEs = Verwalter.Da(name);
        if (gibtEs)
            using (var p = Registry.LocalMachine.OpenSubKey(Schluessel(name)))
                if (p == null || (p.GetValue("Konto") as string) != sid.Value) { konsole.Zeile(Texte.T("win.fremderDienst", "name", name)); return Ende.FremderDienst; }
        if (gibtEs)
        {
            // Neuer Programmstand, gleiches Konto: Das Kennwort kennt Windows schon
            var e = Verwalter.Anhalten(name);
            if (e != Ende.Gut) return e;
            Ablegen(name, plan, sid, null);
            e = Verwalter.Starten(name);
            if (e != Ende.KennwortGeaendert) return e;
        }

        konsole.Zeile(Texte.T("win.kopf", "konto", konto.Anzeige));
        konsole.Zeile(Texte.T(konto.Frage));
        for (int versuch = 1; ; versuch++)
        {
            using (var kennwort = konsole.Verdeckt(Texte.T("win.kennwort", "konto", konto.Anzeige)))
            {
                if (kennwort == null) return Ende.Abgebrochen;
                if (kennwort.Laenge == 0) { konsole.Zeile(Texte.T("win.kennwortLeer")); return Ende.KennwortLeer; }
                int nr = konto.Pruefen(kennwort);
                if (nr == 0) return MitKennwort(name, plan, sid, konto, kennwort, gibtEs, konsole);
                Ende e = Einordnen(nr);
                konsole.Zeile(e == Ende.Fehler ? new Win32Exception(nr).Message + " (" + nr + ")" : Texte.T("win." + char.ToLower(e.ToString()[0]) + e.ToString().Substring(1)));
                if (e != Ende.KennwortFalsch || versuch == 3) return e;
            }
        }
    }
    static Ende Einordnen(int nr)
    {
        switch (nr)
        {
            case 1326: return Ende.KennwortFalsch;
            case 1327: case 1328: case 1329: case 1330: case 1331: case 1793: case 1907: case 1909: return Ende.KontoGesperrt;
            case 1311: case 1355: case 1788: case 1789: return Ende.DomaeneWeg;
            case 1385: return Ende.Richtlinie;
            default: return Ende.Fehler;
        }
    }

    static Ende MitKennwort(string name, Plan plan, SecurityIdentifier sid, Konto konto, Kennwort kennwort, bool gibtEs, Konsole konsole)
    {
        bool vergeben = Anmelderecht.Geben(sid), fertig = false;
        try
        {
            // Eine Richtlinie kann das Recht wieder nehmen. Das soll hier auffallen und nicht erst beim nächsten Start des PCs
            int nr = konto.Pruefen(kennwort, 5);
            if (nr != 0)
            {
                var e = Einordnen(nr);
                konsole.Zeile(e == Ende.Richtlinie ? Texte.T("win.richtlinie") : new Win32Exception(nr).Message + " (" + nr + ")");
                return e;
            }
            if (gibtEs) Ablegen(name, plan, sid, delegate(IntPtr d) { return Win.ChangeServiceConfig(d, Win.Unveraendert, Win.Unveraendert, Win.Unveraendert, null, null, IntPtr.Zero, null, konto.FuerDienst, kennwort.Zeiger, null); });
            else
            {
                Ablegen(name, plan, sid, null, delegate(IntPtr scm)
                {
                    // Anführungszeichen gehören dazu: Ohne sie sucht Windows bei „C:\Program Files\…“ zuerst nach C:\Program.exe
                    return Win.CreateService(scm, name, Texte.T("win.anzeigename") + (name == "Werkbank" ? "" : " (" + name + ")"), 0xF01FF, 0x10, 2, 1,
                        "\"" + Programmdatei(name) + "\" dienst --name " + name, null, IntPtr.Zero, null, konto.FuerDienst, kennwort.Zeiger);
                });
            }
            if (vergeben) using (var p = Registry.LocalMachine.OpenSubKey(Schluessel(name), true)) p.SetValue("RechtVergeben", 1);
            fertig = true;
        }
        finally { if (!fertig && vergeben) Anmelderecht.Nehmen(sid); }
        var start = Verwalter.Starten(name);
        if (start == Ende.Gut) konsole.Zeile(Texte.T("win.eingerichtet"));
        else konsole.Zeile(Texte.T("win.startetNicht"));
        return start;
    }

    /// <summary>Erst daneben ablegen, dann tauschen: Ist die Platte voll oder die Datei gesperrt, bleibt die bisherige ganz.</summary>
    static void Ersetzen(string quelle, string ziel)
    {
        string neu = ziel + ".neu";
        try
        {
            File.Copy(quelle, neu, true);
            for (int i = 0; ; i++)
                try { if (File.Exists(ziel)) File.Replace(neu, ziel, null); else File.Move(neu, ziel); return; }
                catch (Exception e) { if (i == 60 || !(e is IOException || e is UnauthorizedAccessException)) throw; Thread.Sleep(250); } // der angehaltene Dienst gibt sie gleich frei
        }
        finally { File.Delete(neu); }
    }

    /// <summary>Programmdatei, Dienst und Angaben an ihren Platz. Scheitert etwas bei einem neuen Dienst, bleibt nichts davon zurück.</summary>
    static void Ablegen(string name, Plan plan, SecurityIdentifier sid, Func<IntPtr, bool> aendern, Func<IntPtr, IntPtr> anlegen = null)
    {
        Directory.CreateDirectory(Ordner(name));
        string ziel = Programmdatei(name), quelle = Assembly.GetExecutingAssembly().Location;
        if (!string.Equals(ziel, quelle, StringComparison.OrdinalIgnoreCase)) Ersetzen(quelle, ziel);
        IntPtr scm = Win.Pruefen(Win.OpenSCManager(null, null, 0x3)), dienst = IntPtr.Zero; // CONNECT, CREATE_SERVICE
        bool fertig = false;
        try
        {
            dienst = Win.Pruefen(anlegen != null ? anlegen(scm) : Win.OpenService(scm, name, 0xF01FF));
            if (aendern != null) Win.Pruefen(aendern(dienst));
            using (var k = Registry.LocalMachine.CreateSubKey(Schluessel(name))) { plan.Schreiben(k); k.SetValue("Konto", sid.Value); k.SetValue("Sprache", Texte.Sprache); }
            Win.Beschreiben(dienst, Texte.T("win.beschreibung"));
            Win.NachAbsturz(dienst);
            Win.ZeitVorDemHerunterfahren(dienst, Aufsicht.FristMs + 10000);
            // Der Benutzer darf seinen Dienst ohne Administratorrechte starten und anhalten, aber nicht umbauen
            Win.Erlauben(dienst, "(A;;CCLCSWRPWPLOCRRC;;;" + sid.Value + ")");
            if (!EventLog.SourceExists(name)) EventLog.CreateEventSource(name, "Application");
            fertig = true;
        }
        finally
        {
            if (!fertig && anlegen != null) { if (dienst != IntPtr.Zero) Win.DeleteService(dienst); Aufraeumen(name); }
            if (dienst != IntPtr.Zero) Win.CloseServiceHandle(dienst);
            Win.CloseServiceHandle(scm);
        }
    }

    public static Ende Entfernen(string name, Angaben a)
    {
        if (!Verwalter.Da(name)) return Ende.KeinDienst;
        var sid = a["sid"] == null ? Zugriff.Ich : new SecurityIdentifier(a["sid"]);
        if (!Zugriff.Admin) return Erhoeht("entfernen", name, sid);
        bool vergeben;
        string konto;
        using (var p = Registry.LocalMachine.OpenSubKey(Schluessel(name)))
        {
            konto = p == null ? null : p.GetValue("Konto") as string;
            if (konto != sid.Value) return Ende.FremderDienst;
            vergeben = p.GetValue("RechtVergeben") != null;
        }
        var e = Verwalter.Anhalten(name);
        if (e != Ende.Gut) return e;
        IntPtr scm = Win.Pruefen(Win.OpenSCManager(null, null, 1)), dienst = IntPtr.Zero;
        try
        {
            dienst = Win.OpenService(scm, name, 0x10000);
            bool weg = dienst != IntPtr.Zero && Win.DeleteService(dienst);
            int nr = Marshal.GetLastWin32Error();
            if (!weg && nr != 1060 && nr != 1072) throw new Win32Exception(nr); // war schon vorgemerkt und ist mit dem Anhalten gestrichen oder gleich so weit
        }
        finally { if (dienst != IntPtr.Zero) Win.CloseServiceHandle(dienst); Win.CloseServiceHandle(scm); }
        if (vergeben && !AndererDienst(name, sid)) Anmelderecht.Nehmen(sid);
        Aufraeumen(name);
        Verwalter.Gestrichen(name); // damit ein neues Einrichten gleich danach geht; hält ihn jemand offen, ist er trotzdem entfernt
        return Ende.Gut;
    }
    static void Aufraeumen(string name)
    {
        try { if (EventLog.SourceExists(name)) EventLog.DeleteEventSource(name); } catch { /* die Quelle stört niemanden */ }
        // Nur die eigene Datei: Der Name des Dienstes ist frei wählbar, und ein Ordner dieses Namens kann schon einem anderen Programm gehören
        for (int i = 0; ; i++)
            try
            {
                if (!Directory.Exists(Ordner(name))) return;
                File.Delete(Programmdatei(name));
                if (Directory.GetFileSystemEntries(Ordner(name)).Length == 0) Directory.Delete(Ordner(name));
                return;
            }
            catch (Exception) { if (i == 60) throw; Thread.Sleep(250); } // der beendete Dienst gibt seine Datei gleich frei
    }
    /// <summary>Läuft inzwischen ein weiterer Dienst mit diesem Konto, braucht er das Recht noch.</summary>
    static bool AndererDienst(string name, SecurityIdentifier sid)
    {
        using (var alle = Registry.LocalMachine.OpenSubKey("SYSTEM\\CurrentControlSet\\Services"))
            foreach (string n in alle.GetSubKeyNames())
                using (var k = alle.OpenSubKey(n))
                {
                    string wer = k == null ? null : k.GetValue("ObjectName") as string;
                    if (string.IsNullOrEmpty(wer) || string.Equals(n, name, StringComparison.OrdinalIgnoreCase) || wer.StartsWith("NT ", StringComparison.OrdinalIgnoreCase) || wer == "LocalSystem") continue;
                    if (wer.StartsWith(".\\")) wer = Environment.MachineName + wer.Substring(1);
                    try { if (new NTAccount(wer).Translate(typeof(SecurityIdentifier)).Equals(sid)) return true; } catch (IdentityNotMappedException) { }
                }
        return false;
    }

    /// <summary>Rückstriche unmittelbar vor dem schließenden Anführungszeichen zählen doppelt, sonst gehörte es zum Wert. Kürzen geht nicht: „D:“ ist ein anderer Ordner als „D:\“.</summary>
    static string Zitat(string s) { return "\"" + s + new string('\\', s.Length - s.TrimEnd('\\').Length) + "\""; }

    static Ende Erhoeht(string befehl, string name, SecurityIdentifier sid, params string[] mehr)
    {
        // Ohne Bildschirm (SSH, Dienst) kann niemand der Benutzerkontensteuerung zustimmen
        if (!Environment.UserInteractive) return Ende.KeineRechte;
        var sb = new StringBuilder(befehl);
        foreach (string s in new[] { "--name", name, "--sid", sid.Value, "--sprache", Texte.Sprache }) sb.Append(' ').Append(s);
        foreach (string s in mehr) sb.Append(' ').Append(Zitat(s));
        if (befehl == "einrichten") sb.Append(" --fenster");
        try
        {
            using (var p = Process.Start(new ProcessStartInfo(Assembly.GetExecutingAssembly().Location, sb.ToString()) { UseShellExecute = true, Verb = "runas" }))
            { p.WaitForExit(); return (Ende)p.ExitCode; }
        }
        catch (Win32Exception e) { if (e.NativeErrorCode == 1223) return Ende.Abgebrochen; throw; }
    }
}

/// <summary>Das Konto, in dem der Dienst läuft, und was der Mensch über sein Kennwort wissen muss.</summary>
sealed class Konto
{
    public string Domaene, Name, Frage, Anzeige;
    public string FuerDienst { get { return (Domaene == Environment.MachineName ? "." : Domaene) + "\\" + Name; } }
    public static Konto Aus(SecurityIdentifier sid)
    {
        var teile = ((NTAccount)sid.Translate(typeof(NTAccount))).Value.Split(new[] { '\\' }, 2);
        var k = new Konto { Domaene = teile[0], Name = teile[1], Anzeige = teile[1], Frage = "win.frageLokal" };
        if (sid.Value.StartsWith("S-1-12-1-")) k.Frage = "win.frageEntra";
        else if (!string.Equals(k.Domaene, Environment.MachineName, StringComparison.OrdinalIgnoreCase)) { k.Frage = "win.frageDomaene"; k.Anzeige = k.Domaene + "\\" + k.Name; }
        else
        {
            k.Domaene = Environment.MachineName;
            string mail = Win.InternetName(k.Name);
            if (!string.IsNullOrEmpty(mail)) { k.Frage = "win.frageMicrosoft"; k.Anzeige = k.Name + " (" + mail + ")"; }
        }
        return k;
    }
    /// <summary>0 = stimmt, sonst die Fehlernummer von Windows. Art 3: wie über das Netz, braucht kein besonderes Recht; Art 5: als Dienst.</summary>
    public int Pruefen(Kennwort w, int art = 3)
    {
        IntPtr token;
        if (!Win.LogonUser(Name, Domaene == Environment.MachineName ? "." : Domaene, w.Zeiger, art, 0, out token)) return Marshal.GetLastWin32Error();
        Win.CloseHandle(token);
        return 0;
    }
}

/// <summary>Das Kennwort liegt nur in diesem Puffer, nie in einem String, den die Laufzeit irgendwohin kopiert, und wird danach überschrieben.</summary>
sealed class Kennwort : IDisposable
{
    const int Platz = 512;
    public readonly IntPtr Zeiger = Marshal.AllocHGlobal(Platz * 2);
    public int Laenge { get; private set; }
    public Kennwort() { Leeren(); }
    void Leeren() { for (int i = 0; i < Platz; i++) Marshal.WriteInt16(Zeiger, i * 2, 0); }
    public void Dazu(char c) { if (Laenge < Platz - 1) Marshal.WriteInt16(Zeiger, Laenge++ * 2, c); }
    public void Zurueck() { if (Laenge > 0) Marshal.WriteInt16(Zeiger, --Laenge * 2, 0); }
    public void Dispose() { Leeren(); Laenge = 0; Marshal.FreeHGlobal(Zeiger); GC.SuppressFinalize(this); }
}

/// <summary>
/// Ein- und Ausgabe im Terminal. Mit eigenen Administratorrechten in einem eigenen Fenster: An das Fenster des Aufrufers
/// darf sich jedes Programm des Benutzers hängen und dort mitlesen oder mittippen.
/// </summary>
sealed class Konsole : IDisposable
{
    readonly IntPtr ein, aus;
    readonly bool eigene;
    public Konsole(bool eigenesFenster)
    {
        eigene = eigenesFenster;
        if (eigene) { Win.AllocConsole(); Win.SetConsoleTitle(Texte.T("win.anzeigename")); } else Win.AttachConsole(-1);
        var s = new Win.Sicherheit { Laenge = Marshal.SizeOf(typeof(Win.Sicherheit)) };
        ein = Win.CreateFile("CONIN$", 0xC0000000, 3, ref s, 3, 0, IntPtr.Zero);
        aus = Win.CreateFile("CONOUT$", 0xC0000000, 3, ref s, 3, 0, IntPtr.Zero);
    }
    public void Zeile(string text) { Schreiben(text + "\r\n"); }
    void Schreiben(string text) { uint n; if (aus != Win.KeinHandle) Win.WriteConsole(aus, text, (uint)text.Length, out n, IntPtr.Zero); else Console.Error.Write(text); }
    /// <summary>null = mit Strg+C abgebrochen</summary>
    public Kennwort Verdeckt(string frage)
    {
        uint modus, n;
        if (ein == Win.KeinHandle || !Win.GetConsoleMode(ein, out modus)) throw new InvalidOperationException(Texte.T("win.keinTerminal"));
        Schreiben(frage + " ");
        var k = new Kennwort();
        // Ohne Echo, Zeichen für Zeichen. Auch Strg+C kommt als Zeichen an: Es beendete sonst dieses Programm, und ein dafür angehaltener Dienst bliebe stehen
        Win.SetConsoleMode(ein, modus & ~7u);
        try
        {
            char c;
            while (Win.ReadConsole(ein, out c, 1, out n, IntPtr.Zero) && n == 1 && c != '\r' && c != '\n')
                if (c == '\x3') { k.Dispose(); return null; }
                else if (c == '\b') k.Zurueck(); else if (c >= ' ') k.Dazu(c);
        }
        finally { Win.SetConsoleMode(ein, modus); Zeile(""); }
        return k;
    }
    /// <summary>Ein eigenes Fenster schließt sich mit dem Programm; eine Fehlermeldung darin muss stehen bleiben.</summary>
    public void Lesenlassen() { if (eigene) using (Verdeckt(Texte.T("win.weiter"))) { } }
    public void Dispose() { if (ein != Win.KeinHandle) Win.CloseHandle(ein); if (aus != Win.KeinHandle) Win.CloseHandle(aus); }
}

/// <summary>Das Recht „Anmelden als Dienst“.</summary>
static class Anmelderecht
{
    const string Recht = "SeServiceLogonRight";
    /// <summary>true, wenn es das Konto vorher nicht hatte.</summary>
    public static bool Geben(SecurityIdentifier sid)
    {
        return MitRichtlinie(sid, delegate(IntPtr lsa, byte[] s)
        {
            IntPtr liste; uint n;
            if (Win.LsaEnumerateAccountRights(lsa, s, out liste, out n) == 0)
            {
                try
                {
                    int groesse = Marshal.SizeOf(typeof(Win.LsaText));
                    for (int i = 0; i < n; i++)
                    {
                        var t = (Win.LsaText)Marshal.PtrToStructure(new IntPtr(liste.ToInt64() + i * groesse), typeof(Win.LsaText));
                        if (Marshal.PtrToStringUni(t.Puffer, t.Laenge / 2) == Recht) return false;
                    }
                }
                finally { Win.LsaFreeMemory(liste); }
            }
            var r = new[] { new Win.LsaText(Recht) };
            try { Win.PruefenLsa(Win.LsaAddAccountRights(lsa, s, r, 1)); } finally { r[0].Frei(); }
            return true;
        });
    }
    public static void Nehmen(SecurityIdentifier sid)
    {
        MitRichtlinie(sid, delegate(IntPtr lsa, byte[] s)
        {
            var r = new[] { new Win.LsaText(Recht) };
            try { Win.LsaRemoveAccountRights(lsa, s, false, r, 1); } finally { r[0].Frei(); }
            return true;
        });
    }
    static bool MitRichtlinie(SecurityIdentifier sid, Func<IntPtr, byte[], bool> tun)
    {
        var b = new byte[sid.BinaryLength]; sid.GetBinaryForm(b, 0);
        var o = new Win.LsaObjekt(); o.Laenge = Marshal.SizeOf(o);
        IntPtr lsa;
        Win.PruefenLsa(Win.LsaOpenPolicy(IntPtr.Zero, ref o, 0x811, out lsa)); // VIEW_LOCAL_INFORMATION, CREATE_ACCOUNT, LOOKUP_NAMES
        try { return tun(lsa, b); } finally { Win.LsaClose(lsa); }
    }
}

/// <summary>Die Aufrufe von Windows, die .NET nicht mitbringt.</summary>
static class Win
{
    public const int ZugriffVerweigert = 5, AnmeldungDesDienstes = 1069;
    public const uint JobStirbtMit = 0x2000, Unveraendert = 0xFFFFFFFF;
    public static readonly IntPtr KeinHandle = new IntPtr(-1);
    public static void Pruefen(bool gut) { if (!gut) throw new Win32Exception(Marshal.GetLastWin32Error()); }
    public static IntPtr Pruefen(IntPtr h) { if (h == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error()); return h; }
    public static void PruefenLsa(uint status) { if (status != 0) throw new Win32Exception((int)LsaNtStatusToWinError(status)); }

    [StructLayout(LayoutKind.Sequential)] public struct Sicherheit { public int Laenge; public IntPtr Beschreibung; [MarshalAs(UnmanagedType.Bool)] public bool Vererben; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct Startangaben
    {
        public int Groesse; public string Reserviert, Tisch, Titel; public int X, Y, Breite, Hoehe, Spalten, Zeilen, Farbe, Flags; public short Zeigen, Mehr; public IntPtr MehrDaten, Eingabe, Ausgabe, Fehler;
    }
    [StructLayout(LayoutKind.Sequential)] public struct Prozessangaben { public IntPtr Prozess, Faden; public uint Pid, Tid; }
    [StructLayout(LayoutKind.Sequential)]
    public struct JobGrund { public long ProzessZeit, JobZeit; public uint LimitFlags; public UIntPtr Min, Max; public uint Anzahl; public UIntPtr Kerne; public uint Rang, Plan; }
    [StructLayout(LayoutKind.Sequential)]
    public struct JobGrenzen { public JobGrund Grund; public ulong Io1, Io2, Io3, Io4, Io5, Io6; public UIntPtr ProzessSpeicher, JobSpeicher, SpitzeProzess, SpitzeJob; }
    [StructLayout(LayoutKind.Sequential)]
    public struct LsaObjekt { public int Laenge; public IntPtr Wurzel, Name; public uint Merkmale; public IntPtr Sicherheit, Guete; }
    [StructLayout(LayoutKind.Sequential)]
    public struct LsaText
    {
        public ushort Laenge, Platz; public IntPtr Puffer;
        public LsaText(string s) { Puffer = Marshal.StringToHGlobalUni(s); Laenge = (ushort)(s.Length * 2); Platz = (ushort)(s.Length * 2 + 2); }
        public void Frei() { Marshal.FreeHGlobal(Puffer); }
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Beschreibung { public string Text; }
    [StructLayout(LayoutKind.Sequential)] struct Zahl { public uint Wert; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Ausfall { public uint Ruecksetzen; public string Neustart, Befehl; public int Anzahl; public IntPtr Taten; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Internetkonto { [MarshalAs(UnmanagedType.Bool)] public bool Ist; public uint Flags; public string Anbieter, Name; public IntPtr Sid; }

    public static void Beschreiben(IntPtr dienst, string text) { Aendern(dienst, 1, new Beschreibung { Text = text }); }
    /// <summary>Stürzt dieses Programm selbst ab, startet Windows es nach einer Minute wieder.</summary>
    public static void NachAbsturz(IntPtr dienst)
    {
        IntPtr taten = Marshal.AllocHGlobal(24);
        try
        {
            for (int i = 0; i < 3; i++) { Marshal.WriteInt32(taten, i * 8, 1); Marshal.WriteInt32(taten, i * 8 + 4, 60000); }
            Aendern(dienst, 2, new Ausfall { Ruecksetzen = 86400, Anzahl = 3, Taten = taten });
        }
        finally { Marshal.FreeHGlobal(taten); }
    }
    public static void ZeitVorDemHerunterfahren(IntPtr dienst, int ms) { Aendern(dienst, 7, new Zahl { Wert = (uint)ms }); }
    static void Aendern<T>(IntPtr dienst, uint was, T angabe) where T : struct
    {
        IntPtr p = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(T)));
        try { Marshal.StructureToPtr(angabe, p, false); Pruefen(ChangeServiceConfig2(dienst, was, p)); Marshal.DestroyStructure(p, typeof(T)); }
        finally { Marshal.FreeHGlobal(p); }
    }
    /// <summary>Hängt eine Erlaubnis an die vorhandenen an; ein zweites Mal ändert nichts.</summary>
    public static void Erlauben(IntPtr dienst, string ace)
    {
        uint n;
        var b = new byte[8192];
        Pruefen(QueryServiceObjectSecurity(dienst, 4, b, (uint)b.Length, out n));
        var sd = new RawSecurityDescriptor(b, 0);
        var neu = new RawSecurityDescriptor("D:" + ace).DiscretionaryAcl[0];
        foreach (GenericAce alt in sd.DiscretionaryAcl) if (alt.Equals(neu)) return;
        sd.DiscretionaryAcl.InsertAce(sd.DiscretionaryAcl.Count, neu);
        var fertig = new byte[sd.BinaryLength]; sd.GetBinaryForm(fertig, 0);
        Pruefen(SetServiceObjectSecurity(dienst, 4, fertig));
    }
    /// <summary>Mailadresse, wenn hinter dem örtlichen Konto ein Microsoft-Konto steht.</summary>
    public static string InternetName(string benutzer)
    {
        IntPtr p;
        if (NetUserGetInfo(null, benutzer, 24, out p) != 0) return null;
        try { var k = (Internetkonto)Marshal.PtrToStructure(p, typeof(Internetkonto)); return k.Ist ? k.Name : null; } finally { NetApiBufferFree(p); }
    }

    const string K = "kernel32.dll", A = "advapi32.dll", N = "netapi32.dll";
    [DllImport(K)] public static extern bool CloseHandle(IntPtr h);
    [DllImport(K, SetLastError = true, CharSet = CharSet.Unicode)] public static extern IntPtr CreateFile(string name, uint zugriff, uint teilen, ref Sicherheit s, uint wie, uint art, IntPtr vorlage);
    [DllImport(K, SetLastError = true, CharSet = CharSet.Unicode)] public static extern IntPtr CreateJobObject(IntPtr s, string name);
    [DllImport(K, SetLastError = true)] public static extern bool SetInformationJobObject(IntPtr job, int was, ref JobGrenzen g, int groesse);
    [DllImport(K, SetLastError = true)] public static extern bool AssignProcessToJobObject(IntPtr job, IntPtr prozess);
    [DllImport(K, SetLastError = true, CharSet = CharSet.Unicode)] public static extern bool CreateProcess(string datei, StringBuilder zeile, IntPtr ps, IntPtr fs, bool vererben, uint art, IntPtr umgebung, string ordner, ref Startangaben si, out Prozessangaben pi);
    [DllImport(A, SetLastError = true, CharSet = CharSet.Unicode)] public static extern bool CreateProcessAsUser(IntPtr token, string datei, StringBuilder zeile, IntPtr ps, IntPtr fs, bool vererben, uint art, IntPtr umgebung, string ordner, ref Startangaben si, out Prozessangaben pi);
    [DllImport(K)] public static extern uint ResumeThread(IntPtr faden);
    [DllImport(K)] public static extern bool TerminateProcess(IntPtr prozess, uint code);
    [DllImport(K)] public static extern bool GetExitCodeProcess(IntPtr prozess, out uint code);
    [DllImport(K)] public static extern uint WaitForSingleObject(IntPtr h, uint ms);
    [DllImport(K, SetLastError = true)] public static extern bool AllocConsole();
    [DllImport(K, SetLastError = true)] public static extern bool AttachConsole(int pid);
    [DllImport(K)] public static extern IntPtr GetStdHandle(int welches);
    [DllImport(K, CharSet = CharSet.Unicode)] public static extern bool SetConsoleTitle(string t);
    [DllImport(K)] public static extern bool GetConsoleMode(IntPtr h, out uint modus);
    [DllImport(K)] public static extern bool SetConsoleMode(IntPtr h, uint modus);
    [DllImport(K, EntryPoint = "ReadConsoleW", CharSet = CharSet.Unicode)] public static extern bool ReadConsole(IntPtr h, out char c, uint n, out uint gelesen, IntPtr x);
    [DllImport(K, EntryPoint = "WriteConsoleW", CharSet = CharSet.Unicode)] public static extern bool WriteConsole(IntPtr h, string s, uint n, out uint geschrieben, IntPtr x);
    [DllImport("userenv.dll", SetLastError = true)] public static extern bool CreateEnvironmentBlock(out IntPtr block, IntPtr token, bool erben);
    [DllImport("userenv.dll")] public static extern bool DestroyEnvironmentBlock(IntPtr block);
    [DllImport(A, SetLastError = true)] public static extern bool OpenProcessToken(IntPtr prozess, uint zugriff, out IntPtr token);
    [DllImport(A, SetLastError = true)] public static extern bool CreateRestrictedToken(IntPtr token, uint art, uint n1, IntPtr sids, uint n2, IntPtr rechte, uint n3, IntPtr nur, out IntPtr neu);
    [DllImport(A, SetLastError = true)] public static extern bool SetTokenInformation(IntPtr token, int was, IntPtr angabe, int groesse);
    [DllImport(A, SetLastError = true)] public static extern bool ImpersonateLoggedOnUser(IntPtr token);
    [DllImport(A)] public static extern bool RevertToSelf();
    [DllImport(A, EntryPoint = "LogonUserW", SetLastError = true, CharSet = CharSet.Unicode)] public static extern bool LogonUser(string name, string domaene, IntPtr kennwort, int art, int anbieter, out IntPtr token);
    [DllImport(A, SetLastError = true, CharSet = CharSet.Unicode)] public static extern IntPtr OpenSCManager(string pc, string db, uint zugriff);
    [DllImport(A, SetLastError = true, CharSet = CharSet.Unicode)] public static extern IntPtr OpenService(IntPtr scm, string name, uint zugriff);
    [DllImport(A, EntryPoint = "CreateServiceW", SetLastError = true, CharSet = CharSet.Unicode)] public static extern IntPtr CreateService(IntPtr scm, string name, string anzeige, uint zugriff, uint art, uint start, uint fehler, string datei, string gruppe, IntPtr marke, string nach, string konto, IntPtr kennwort);
    [DllImport(A, EntryPoint = "ChangeServiceConfigW", SetLastError = true, CharSet = CharSet.Unicode)] public static extern bool ChangeServiceConfig(IntPtr d, uint art, uint start, uint fehler, string datei, string gruppe, IntPtr marke, string nach, string konto, IntPtr kennwort, string anzeige);
    [DllImport(A, EntryPoint = "ChangeServiceConfig2W", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ChangeServiceConfig2(IntPtr d, uint was, IntPtr angabe);
    [DllImport(A, SetLastError = true)] public static extern bool DeleteService(IntPtr d);
    [DllImport(A)] public static extern bool CloseServiceHandle(IntPtr d);
    [DllImport(A, SetLastError = true)] static extern bool QueryServiceObjectSecurity(IntPtr d, uint was, byte[] sd, uint platz, out uint braucht);
    [DllImport(A, SetLastError = true)] static extern bool SetServiceObjectSecurity(IntPtr d, uint was, byte[] sd);
    [DllImport(A)] public static extern uint LsaOpenPolicy(IntPtr pc, ref LsaObjekt o, uint zugriff, out IntPtr lsa);
    [DllImport(A)] public static extern uint LsaClose(IntPtr lsa);
    [DllImport(A)] public static extern uint LsaFreeMemory(IntPtr p);
    [DllImport(A)] public static extern uint LsaNtStatusToWinError(uint s);
    [DllImport(A)] public static extern uint LsaEnumerateAccountRights(IntPtr lsa, byte[] sid, out IntPtr rechte, out uint n);
    [DllImport(A)] public static extern uint LsaAddAccountRights(IntPtr lsa, byte[] sid, LsaText[] rechte, uint n);
    [DllImport(A)] public static extern uint LsaRemoveAccountRights(IntPtr lsa, byte[] sid, bool alle, LsaText[] rechte, uint n);
    [DllImport(N, CharSet = CharSet.Unicode)] static extern int NetUserGetInfo(string pc, string name, int stufe, out IntPtr p);
    [DllImport(N)] static extern int NetApiBufferFree(IntPtr p);
}
