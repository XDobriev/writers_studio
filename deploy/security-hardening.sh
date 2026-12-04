#!/bin/bash
# Одноразовый скрипт усиления безопасности VPS для avtorstudio.com.
# Запускать от root после vps-setup.sh:
#   scp deploy/deploy-nginx-conf.sh root@72.56.232.231:/tmp/deploy-nginx-conf.sh
#   ssh root@72.56.232.231 'bash -s' < deploy/security-hardening.sh

set -e

DEPLOY_USER="deploy"
APP_DIR="/var/www/avtorstudio"
SUDOERS_FILE="/etc/sudoers.d/deploy"
NGINX_WRAPPER="/usr/local/sbin/deploy-nginx-conf.sh"
# Серверы Zabbix мониторинга Timeweb (Server= в /etc/zabbix/zabbix_agentd.conf).
ZABBIX_SERVERS="92.53.116.12 92.53.116.111 92.53.116.119"
SWAP_FILE="/swapfile"
SWAP_SIZE="1G"

# Шаг 4 отключает вход по паролю: без ключа у root сервер останется только с консолью провайдера.
if [ ! -s /root/.ssh/authorized_keys ]; then
    echo "ERROR: /root/.ssh/authorized_keys пуст — сначала добавьте свой SSH-ключ (ssh-copy-id root@<IP>)" >&2
    exit 1
fi

echo "==> [1/7] Установка root-owned обёртки для копирования nginx.conf..."

# Обёртка не дублируется здесь heredoc-ом (копия расходилась с репо). Канонический
# файл — deploy/deploy-nginx-conf.sh; перед запуском этого скрипта загрузить его:
#   scp deploy/deploy-nginx-conf.sh root@72.56.232.231:/tmp/deploy-nginx-conf.sh
WRAPPER_SRC="/tmp/deploy-nginx-conf.sh"
if [ ! -f "$WRAPPER_SRC" ] || [ -L "$WRAPPER_SRC" ]; then
    echo "ERROR: нет $WRAPPER_SRC — сначала scp deploy/deploy-nginx-conf.sh (см. комментарий выше)" >&2
    exit 1
fi
install -o root -g root -m 755 "$WRAPPER_SRC" "$NGINX_WRAPPER"
rm -f "$WRAPPER_SRC"

chown root:root "$NGINX_WRAPPER"
chmod 755 "$NGINX_WRAPPER"
echo "    wrapper OK: $NGINX_WRAPPER (root:root, 755 — deploy не может изменить)"

echo "==> [2/7] Настройка судоерс-правила для пользователя deploy..."

cat > "$SUDOERS_FILE" << 'EOF'
# Управляется автоматически — см. deploy/sudoers.d-deploy в репозитории.
# Изменять только через файл в репо, затем перезапускать этот скрипт.
deploy ALL=(ALL) NOPASSWD: /usr/local/sbin/deploy-nginx-conf.sh
deploy ALL=(ALL) NOPASSWD: /usr/sbin/nginx -t
deploy ALL=(ALL) NOPASSWD: /bin/systemctl reload nginx
EOF

chmod 440 "$SUDOERS_FILE"
visudo -c -f "$SUDOERS_FILE"
echo "    sudoers OK: $SUDOERS_FILE"

echo "==> [3/7] Ограничение прав на authorized_keys..."
chmod 700 "/home/$DEPLOY_USER/.ssh"
chmod 600 "/home/$DEPLOY_USER/.ssh/authorized_keys"
chown -R "$DEPLOY_USER:$DEPLOY_USER" "/home/$DEPLOY_USER/.ssh"
echo "    authorized_keys OK"

echo "==> [4/7] Запрет входа root по паролю (SSH)..."
sed -i 's/^#\?PermitRootLogin.*/PermitRootLogin prohibit-password/' /etc/ssh/sshd_config
sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
sshd -t && (systemctl reload ssh 2>/dev/null || systemctl reload sshd)
echo "    sshd hardened: root=key-only, password=disabled"

echo "==> [5/7] Установка fail2ban (защита от брутфорса SSH)..."
if ! command -v fail2ban-server &>/dev/null; then
    apt-get install -y fail2ban </dev/null
fi
systemctl enable --now fail2ban
echo "    fail2ban активен"

echo "==> [6/7] Firewall (ufw): входящие только SSH, HTTP, HTTPS и Zabbix от Timeweb..."
# Порядок важен: правило для 22/tcp добавляется ДО включения, иначе текущая
# SSH-сессия может оборваться. Скрипт идемпотентен: повторный ufw allow не дублирует правила.
if ! command -v ufw &>/dev/null; then
    apt-get install -y ufw </dev/null
fi
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp comment ssh
ufw allow 80/tcp comment http
ufw allow 443/tcp comment https
for ip in $ZABBIX_SERVERS; do
    ufw allow from "$ip" to any port 10050 proto tcp comment timeweb-zabbix
done
ufw --force enable
ufw status verbose
echo "    ufw активен"

echo "==> [7/7] Файл подкачки $SWAP_SIZE (на сервере 1 ГБ RAM)..."
if ! swapon --show=NAME --noheadings | grep -qx "$SWAP_FILE"; then
    if [ ! -f "$SWAP_FILE" ]; then
        fallocate -l "$SWAP_SIZE" "$SWAP_FILE"
    fi
    chmod 600 "$SWAP_FILE"
    # Прерванный запуск мог оставить файл без разметки подкачки.
    if [ "$(blkid -p -s TYPE -o value "$SWAP_FILE" || true)" != "swap" ]; then
        mkswap "$SWAP_FILE"
    fi
    swapon "$SWAP_FILE"
fi
grep -q "^$SWAP_FILE " /etc/fstab || echo "$SWAP_FILE none swap sw 0 0" >> /etc/fstab
# Подкачка — страховка от OOM, а не рабочая память: уходить в неё только при нехватке RAM.
echo "vm.swappiness=10" > /etc/sysctl.d/99-swap.conf
sysctl -q -p /etc/sysctl.d/99-swap.conf
free -h | grep -i swap

echo ""
echo "==> Хардинг завершён."
echo ""
echo "ВАЖНО: Проверить что судоерс-правило не расширено лишним:"
echo "  sudo -l -U $DEPLOY_USER"
echo ""
echo "Ожидаемый вывод — ровно 3 строки NOPASSWD:"
echo "  /usr/local/sbin/deploy-nginx-conf.sh"
echo "  /usr/sbin/nginx -t"
echo "  /bin/systemctl reload nginx"
