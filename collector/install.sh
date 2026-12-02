#!/bin/bash
# Instala (ou reinstala) o agente de notícias como serviço do usuário no macOS (launchd).
# Ele sobe no login, fica parado em 127.0.0.1 e coleta quando a página pede ou de hora em hora.
#   collector/install.sh            instala e inicia
#   collector/install.sh uninstall  para e remove
# Antes: collector/config.local.json apontando p/ o app (https) e a senha do app no Keychain:
#   security add-generic-password -U -s divyval-news-collector -a divyval -w
set -euo pipefail
LABEL="dev.divyval.news-agent"
DIR="$(cd "$(dirname "$0")" && pwd)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/divyval-news-agent.log"
DOMAIN="gui/$(id -u)"

launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
if [ "${1:-}" = "uninstall" ]; then rm -f "$PLIST"; echo "Agente removido."; exit 0; fi

[ -f "$DIR/config.local.json" ] || { echo "Falta $DIR/config.local.json (copie de config.example.json)."; exit 1; }
chmod 600 "$DIR/config.local.json"          # tem o JID do grupo; só o seu usuário lê
PY="$(command -v python3)"

mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$PY</string><string>-u</string><string>$DIR/agent.py</string></array>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
PL
chmod 644 "$PLIST"
launchctl bootstrap "$DOMAIN" "$PLIST"
sleep 3
echo "Agente instalado. Log: $LOG"
tail -n 5 "$LOG" 2>/dev/null || true
echo "Se o log mostrar erro de permissão ao abrir o banco do WhatsApp, libere 'Acesso Total ao Disco'"
echo "para $PY em Ajustes do Sistema › Privacidade e Segurança, e rode este script de novo."
