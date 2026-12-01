#!/usr/bin/env bash
#
# THE SESSION SIGNING KEY, SET ONCE AND KEPT.
#
#     sudo bash install-session-secret.sh
#
# Writes a secret into an environment file, points the service at it, and restarts. Safe to
# run again: an existing secret is NEVER regenerated.
#
# WHY THIS IS NOT A BOOT SCRIPT. systemd reads EnvironmentFile on every start of the unit, so
# once this is installed there is nothing to run at boot, after a deploy, or after a manual
# restart -- the secret is simply there. A script hooked to reboot would run after the service
# had already started at least once, which is the one moment it would need to have run before.
#
# WHY IT MATTERS. The server signs session tokens with this key and verifies them against it.
# A key that differs between two starts makes every token minted before the restart invalid,
# which signs everybody out with nothing on screen to say why: the admin screens simply report
# no verified session, and sign-in looks normal while proving nothing. That is exactly what was
# happening -- sessionKey() threw, fell back to a per-process random key, and said so in one
# warning line per start that nobody reads.
#
# REGENERATING IS NOT FREE, which is why this refuses to. Every session in every browser is
# signed with the current key; a new one ends all of them. Use --force only when that is what
# you want, such as after the key has been exposed.
set -euo pipefail

ENV_DIR="${ENV_DIR:-/etc/baja}"
ENV_FILE="$ENV_DIR/session.env"
UNIT="${UNIT:-baja-server}"
DROPIN_DIR="/etc/systemd/system/$UNIT.service.d"
DROPIN="$DROPIN_DIR/10-session.conf"
FORCE=0
RESTART=1

for a in "$@"; do
  case "$a" in
    --force)      FORCE=1 ;;
    --no-restart) RESTART=0 ;;
    -h|--help)
      sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//'
      exit 0 ;;
    *) echo "Unknown option: $a" >&2; exit 2 ;;
  esac
done

say() { printf '%s\n' "$*"; }

[[ $EUID -eq 0 ]] || { echo "This writes under /etc and restarts a service, so run it with sudo." >&2; exit 1; }

# ---- the secret -----------------------------------------------------------------------------
install -d -m 0750 "$ENV_DIR"

if [[ -s "$ENV_FILE" ]] && grep -q '^BAJA_SESSION_SECRET=.\{32,\}' "$ENV_FILE" && [[ $FORCE -eq 0 ]]; then
  say "A secret is already set in $ENV_FILE; left alone."
  say "  (--force replaces it, which signs everybody out.)"
else
  if [[ -s "$ENV_FILE" && $FORCE -eq 1 ]]; then
    cp -p "$ENV_FILE" "$ENV_FILE.replaced-$(date +%Y%m%d%H%M%S)"
    say "Kept the previous secret beside it. Every current session is about to end."
  fi
  # 48 bytes from the kernel. Written with install(1) so the file is never briefly readable:
  # a secret created 0644 and chmodded afterwards is a secret that leaked in between.
  secret="$(openssl rand -base64 48 | tr -d '\n')"
  umask 077
  tmp="$(mktemp "$ENV_DIR/.session.env.XXXXXX")"
  {
    echo "# The key the server signs session tokens with. Read by systemd on every start of"
    echo "# $UNIT.service, so it survives reboots, restarts and deploys."
    echo "#"
    echo "# CHANGING THIS SIGNS EVERYBODY OUT: every token in every browser is signed with it."
    echo "# Written by tools/ops/install-session-secret.sh on $(date -Is)."
    echo "BAJA_SESSION_SECRET=$secret"
  } > "$tmp"
  chmod 0600 "$tmp"
  mv -f "$tmp" "$ENV_FILE"
  say "Wrote a new secret to $ENV_FILE (0600, root only)."
fi

# ---- point the service at it ------------------------------------------------------------------
# A DROP-IN RATHER THAN AN EDIT TO THE UNIT. The unit file belongs to whatever installed it and
# may be replaced; a drop-in is additive and survives that.
#
# The leading dash on the path means systemd starts the service even if the file is missing,
# rather than refusing to start at all -- a server up with per-process sessions is a worse day
# than a server that is up and working, but it is a far better day than a server that is down.
mkdir -p "$DROPIN_DIR"
cat > "$DROPIN" <<EOF
[Service]
EnvironmentFile=-$ENV_FILE
EOF
chmod 0644 "$DROPIN"
say "Pointed $UNIT at it: $DROPIN"

systemctl daemon-reload

if [[ $RESTART -eq 1 ]]; then
  systemctl restart "$UNIT"
  say "Restarted $UNIT."
else
  say "Not restarted (--no-restart). It takes effect on the next start."
fi

# ---- say whether it actually took ---------------------------------------------------------
# THE POINT OF THE WHOLE EXERCISE, checked rather than assumed. If the warning below is still
# being logged after this ran, the service is not reading the file -- a different unit name, or
# a drop-in that went somewhere this unit does not read.
#
# Nothing to check when the service was not restarted, which is how the deploy calls this: it
# restarts once at the end, after everything is installed, and a check run before that would be
# reporting on the process still running the old environment.
if [[ $RESTART -eq 0 ]]; then
  say ""
  say "Sessions minted before this are signed with the old key, so sign out and back in once."
  exit 0
fi

sleep 2
if systemctl show "$UNIT" -p Environment --value | grep -q 'BAJA_SESSION_SECRET'; then
  say ""
  say "The service has the secret in its environment."
elif journalctl -u "$UNIT" --since '1 min ago' 2>/dev/null | grep -q 'per-process one'; then
  say ""
  say "IT DID NOT TAKE. The service is still generating a per-process key, so sessions will"
  say "still end on every restart. Check that the unit is really called $UNIT:"
  say "    systemctl list-units 'baja*'"
  say "and then re-run with UNIT=<the real name> sudo -E bash $0"
  exit 1
else
  say ""
  say "Could not confirm it from the unit's environment. Check directly:"
  say "    sudo journalctl -u $UNIT --since '2 min ago' | grep '\\[session\\]'"
  say "Nothing there after a restart is the good outcome: a key read from the environment is"
  say "not announced, only a generated one is."
fi

say ""
say "Sessions minted before this are signed with the old key, so sign out and back in once."
