# Ein kleiner Rechner mit echtem systemd, SSH und einem Benutzer, der sudo darf
ARG BASIS
FROM $BASIS
ARG BASIS
RUN set -e; case "$BASIS" in \
  *rocky*|*alma*) dnf -y -q install systemd openssh-server openssh-clients sudo procps-ng util-linux findutils tar gzip && dnf clean all ;; \
  *) apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq systemd systemd-sysv dbus dbus-user-session libpam-systemd openssh-server openssh-client sudo procps >/dev/null && rm -rf /var/lib/apt/lists/* ;; esac
RUN useradd -m -s /bin/bash anna && echo 'anna ALL=(ALL) NOPASSWD: ALL' > /etc/sudoers.d/anna && ssh-keygen -A && mkdir -p /run/sshd \
 && install -d -m 700 -o anna /home/anna/.ssh && ssh-keygen -q -t ed25519 -N '' -f /root/schluessel && install -m 600 -o anna /root/schluessel.pub /home/anna/.ssh/authorized_keys \
 && printf 'export PATH="$HOME/werkzeug/bin:$PATH"\n' >> /home/anna/.bashrc && install -d -o anna /home/anna/werkzeug /home/anna/werkzeug/bin \
 && rm -f /run/nologin /etc/nologin
# Die binfmt-Einträge gehören dem Kern, also dem Rechner darunter: Ein privilegierter Container löschte sie beim Herunterfahren für alle, und amd64 liefe
# dort nicht mehr. Das Abbild von Rocky schaltet logind ab; auf einem richtigen Rechner läuft es, und ohne es gibt es keine Benutzerdienste.
RUN for u in systemd-binfmt.service proc-sys-fs-binfmt_misc.automount proc-sys-fs-binfmt_misc.mount systemd-logind-varlink.socket systemd-networkd-wait-online.service; do ln -sf /dev/null /etc/systemd/system/$u; done; \
 if [ "$(readlink /etc/systemd/system/systemd-logind.service)" = /dev/null ]; then rm /etc/systemd/system/systemd-logind.service; fi
# Beim Herunterfahren hängt systemd / schreibgeschützt ein. Ein richtiger Rechner macht es beim Hochfahren wieder beschreibbar, ein Container nicht
RUN printf '[Unit]\nDefaultDependencies=no\nBefore=local-fs-pre.target systemd-tmpfiles-setup.service\n[Service]\nType=oneshot\nExecStart=/bin/mount -o remount,rw /\n[Install]\nWantedBy=sysinit.target\n' > /etc/systemd/system/beschreibbar.service && systemctl enable beschreibbar.service
# Rosetta übersetzt amd64 erst beim Ausführen und braucht dazu Speicher, der beschreibbar und ausführbar ist. Ubuntu verbietet das journald und logind
ARG EMULIERT=
RUN if [ -n "$EMULIERT" ]; then mkdir -p /etc/systemd/system/service.d && printf '[Service]\nMemoryDenyWriteExecute=no\n' > /etc/systemd/system/service.d/emulation.conf; fi
RUN systemctl enable ssh 2>/dev/null || systemctl enable sshd
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
