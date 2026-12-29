# A server as people rent it, for `test/real-server.ts`: Debian with SSH. `ann` may use sudo with her password.
FROM debian:13-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssh-server systemd systemd-sysv dbus libpam-systemd sudo cron procps ca-certificates curl && rm -rf /var/lib/apt/lists/*
RUN echo 'root:p$ss "w0rd' | chpasswd && useradd -m -s /bin/bash -G sudo ann && echo 'ann:p$ss "w0rd' | chpasswd
RUN mkdir -p /run/sshd && printf 'PermitRootLogin yes\nPasswordAuthentication yes\nUsePAM yes\n' > /etc/ssh/sshd_config.d/test.conf
CMD ["/usr/sbin/sshd", "-D", "-e"]
