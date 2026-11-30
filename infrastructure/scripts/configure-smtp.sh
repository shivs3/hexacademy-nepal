#!/usr/bin/env bash
# Connect the deployed backend to a real mail server (for example Zoho Mail) so verification and
# password-reset emails are delivered.
#
# Run as root on the server: sudo bash infrastructure/scripts/configure-smtp.sh
#
# It asks for the SMTP details (the password is read without echo, so it never lands in shell
# history, chat or logs), sends a test email with those exact settings, and only if that succeeds
# writes them to backend/.env (mode 600, timestamped backup kept) and restarts the backend and
# Celery. Nothing changes if the test fails. Rolling back = restore the backup and restart.
#
# Zoho Mail: host smtp.zoho.com (US accounts), smtp.zoho.in (India), smtp.zoho.eu (Europe), or
# smtppro.zoho.<region> for organisation (custom-domain) mailboxes; port 465 (SSL) or 587 (STARTTLS).
# With two-factor sign-in on, use an application-specific password. The From address must be the
# mailbox itself or an alias Zoho lets it send as.
set -euo pipefail

APP_DIR=${APP_DIR:-/var/www/SHIV/hexacademy-nepal}
BACKEND=$APP_DIR/backend
ENV_FILE=$BACKEND/.env
SERVICES=(hexacademy-backend hexacademy-celery-worker hexacademy-celery-beat)

[[ $EUID -eq 0 ]] || { echo "Run as root (sudo)." >&2; exit 1; }
[[ -f $ENV_FILE ]] || { echo "No $ENV_FILE" >&2; exit 1; }

read -rp "SMTP host (e.g. smtp.zoho.com, smtp.zoho.in, smtppro.zoho.in): " SMTP_HOST
read -rp "Port [465]: " SMTP_PORT
read -rp "Mailbox login (e.g. no-reply@hexacademynepal.com): " SMTP_USER
read -rsp "Mailbox or app-specific password (hidden): " SMTP_PASSWORD; echo
read -rp "Sender name [Hexacademy Nepal]: " FROM_NAME
read -rp "Sender address [$SMTP_USER]: " FROM_ADDR
read -rp "Send the test email to [$SMTP_USER]: " TEST_TO
SMTP_PORT=${SMTP_PORT:-465}
FROM_NAME=${FROM_NAME:-Hexacademy Nepal}
FROM_ADDR=${FROM_ADDR:-$SMTP_USER}
TEST_TO=${TEST_TO:-$SMTP_USER}

EMAIL_RE='^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'
[[ $SMTP_HOST =~ ^[A-Za-z0-9.-]+$ ]] || { echo "Host looks wrong." >&2; exit 1; }
[[ $SMTP_PORT == 465 || $SMTP_PORT == 587 ]] || { echo "Use port 465 (SSL) or 587 (STARTTLS)." >&2; exit 1; }
[[ $SMTP_USER =~ $EMAIL_RE && $FROM_ADDR =~ $EMAIL_RE && $TEST_TO =~ $EMAIL_RE ]] || { echo "An email address looks wrong." >&2; exit 1; }
[[ $FROM_NAME =~ ^[A-Za-z0-9\ .,\&-]+$ ]] || { echo "Sender name: letters, digits, spaces and . , & - only." >&2; exit 1; }
# The values are written single-quoted, which systemd, bash and django-environ all read literally.
[[ -n $SMTP_PASSWORD && ! $SMTP_PASSWORD =~ [[:space:]\'\"\\] ]] || {
  echo "The password is empty or contains a quote, backslash or space. Use an app-specific password." >&2; exit 1; }

if [[ $SMTP_PORT == 465 ]]; then USE_SSL=true; USE_TLS=false; else USE_SSL=false; USE_TLS=true; fi
FROM="$FROM_NAME <$FROM_ADDR>"

echo "Sending a test email to $TEST_TO through $SMTP_HOST:$SMTP_PORT..."
cd "$BACKEND"
T_HOST=$SMTP_HOST T_PORT=$SMTP_PORT T_USER=$SMTP_USER T_PASSWORD=$SMTP_PASSWORD T_SSL=$USE_SSL \
T_FROM=$FROM T_TO=$TEST_TO \
sudo -E -u hexacademy bash -c 'set -a; . ./.env; set +a; exec .venv/bin/python manage.py shell' <<'PY'
import os, sys
from django.core.mail import EmailMessage, get_connection

ssl = os.environ["T_SSL"] == "true"
connection = get_connection(
    "django.core.mail.backends.smtp.EmailBackend",
    host=os.environ["T_HOST"], port=int(os.environ["T_PORT"]),
    username=os.environ["T_USER"], password=os.environ["T_PASSWORD"],
    use_ssl=ssl, use_tls=not ssl, timeout=20, fail_silently=False,
)
try:
    EmailMessage(
        subject="Hexacademy Nepal: mail server test",
        body="The mail server settings work. Verification and password-reset emails can now be delivered.",
        from_email=os.environ["T_FROM"], to=[os.environ["T_TO"]], connection=connection,
    ).send()
except Exception as exc:  # report the server's answer; it never contains the password
    print(f"FAILED: {type(exc).__name__}: {exc}", file=sys.stderr)
    print("Nothing was changed. Check host/region, port, login, password and that the From address is allowed.",
          file=sys.stderr)
    sys.exit(1)
print("ok  test email accepted by the server")
PY

read -rp "Did the test email arrive (check spam too)? [y/N]: " ARRIVED
[[ $ARRIVED =~ ^[Yy]$ ]] || { echo "Nothing was changed."; exit 1; }

REQUIRED=""
read -rp "Also require verified email before buying, enrolling and formal exams? [y/N, keep current]: " REQ
[[ $REQ =~ ^[Yy]$ ]] && REQUIRED=true

echo "Updating $ENV_FILE (backup kept next to it)..."
BACKUP="$ENV_FILE.bak-$(date +%Y%m%d%H%M%S)"
cp -p "$ENV_FILE" "$BACKUP"
KEYS='EMAIL_BACKEND|EMAIL_HOST|EMAIL_PORT|EMAIL_HOST_USER|EMAIL_HOST_PASSWORD|EMAIL_USE_TLS|EMAIL_USE_SSL|DEFAULT_FROM_EMAIL'
[[ -n $REQUIRED ]] && KEYS="$KEYS|EMAIL_VERIFICATION_REQUIRED"
sed -i -E "/^($KEYS)=/d" "$ENV_FILE"
cat >> "$ENV_FILE" <<EOF
EMAIL_BACKEND=django.core.mail.backends.smtp.EmailBackend
EMAIL_HOST=$SMTP_HOST
EMAIL_PORT=$SMTP_PORT
EMAIL_HOST_USER='$SMTP_USER'
EMAIL_HOST_PASSWORD='$SMTP_PASSWORD'
EMAIL_USE_SSL=$USE_SSL
EMAIL_USE_TLS=$USE_TLS
DEFAULT_FROM_EMAIL='$FROM'
EOF
[[ -n $REQUIRED ]] && echo "EMAIL_VERIFICATION_REQUIRED=true" >> "$ENV_FILE"
chmod 600 "$ENV_FILE" "$ENV_FILE".bak-*
unset SMTP_PASSWORD

systemctl restart "${SERVICES[@]}"
sleep 4
systemctl is-active "${SERVICES[@]}"
echo "Done. Account emails now go through $SMTP_HOST."
echo "Next: Admin > Users > 'Send me a test email', then send verification links to unverified accounts."
echo "To roll back: cp -p $BACKUP $ENV_FILE && systemctl restart ${SERVICES[*]}"
