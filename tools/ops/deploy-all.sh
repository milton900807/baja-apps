#!/usr/bin/env bash
# =============================================================================
#  deploy-all.sh — put everything that is waiting on the server, on the server.
#
#  Run it ON the server:
#
#      curl -fsSL https://raw.githubusercontent.com/milton900807/baja-apps/REF/tools/ops/deploy-all.sh -o deploy-all.sh
#      sudo bash deploy-all.sh                 # the API and the lionscript modules
#      sudo bash deploy-all.sh --frontend      # those, and build and install the Angular app
#
#  WHAT IT DEPLOYS
#    1. baja-server    the fundraising endpoints, including the two-Stripe-key split,
#                      patched into dist/index.js (and src/index.ts when it is there).
#    2. baja-apps      the lionscript modules: the home screen, whose doors answer a
#                      press and open a page of their own on a phone, the fundraising
#                      console, viewer, admin and icons, and the Apps menu entries. Then
#                      Home and the funds options into the header menu, which lives in
#                      env.js on the server rather than in the bundle.
#                      And single files copied whole (step 2b): the timeline point side
#                      panel, and the editor's corner loading notification.
#    3. the frontend   (--frontend only) the Angular shell: the widget markup that stops
#                      being rebuilt several times a second, the header's authoring
#                      buttons behind one account, and the landing page that scrolls on
#                      a phone. This one is a BUILD, which the other two are not.
#
#  Every step is idempotent: run it twice and the second run says there is nothing to do.
#  Nothing is overwritten without a backup beside it.
#
#  Options:
#      --frontend          also build and install the Angular app (needs node and npm)
#      --frontend-only     only that
#      --no-menu           leave the header menu in env.js alone
#      --no-restart        leave the service alone
#      SERVER_DIR=/opt/baja-server  APPS_DIR=/opt/baja-apps  PORT=8080
#      WEB_DIR=<where the built app is served from>   SRC_DIR=<a git checkout of baja>
#      ENVJS=<path to the deployed assets/env.js>
#      REF=<git sha of baja-apps>   BRANCH=<frontend branch, default main>
# =============================================================================
set -euo pipefail

SERVER_DIR="${SERVER_DIR:-/opt/baja-server}"
APPS_DIR="${APPS_DIR:-/opt/baja-apps}"
PORT="${PORT:-8080}"
BRANCH="${BRANCH:-main}"
RAW="https://raw.githubusercontent.com/milton900807/baja-apps"
# THE COMMIT THE FILES ARE FETCHED FROM, which is not necessarily the commit this script
# came from. It cannot be: a pin can never name the commit that sets it. So bump it when
# you add a group, and fetch the script itself at the SAME commit you bump it to --
# downloading the script at an older ref hands you an older pin and the new group is
# fetched at a ref that predates it, where every marker fails and install_group skips the
# whole group with one line and a zero exit. That is not a loud failure. It reads as a
# clean run.
REF="${REF:-3b908a352d5bfc36020ee7cee765ad00397179d5}"
DO_API=1; DO_WEB=0; DO_RESTART=1; DO_MENU=1

while [[ $# -gt 0 ]]; do case "$1" in
  --frontend)      DO_WEB=1; shift ;;
  --frontend-only) DO_WEB=1; DO_API=0; shift ;;
  --no-restart)    DO_RESTART=0; shift ;;
  --no-menu)       DO_MENU=0; shift ;;
  -h|--help)       sed -n '2,35p' "$0"; exit 0 ;;
  *) echo "Unknown option: $1" >&2; exit 2 ;;
esac; done

# WHERE THE BUILT APP LIVES. A fixed list of likely paths was not enough -- this box
# serves it from somewhere else -- so the app is found by what it IS: an index.html with
# <app-root> in it, which is the Angular shell and nothing else on a web server. The search
# is bounded to the places a site is served from, skips this script's own backups, and
# refuses to choose when it finds more than one.
find_web_dir() {
  local hits d out=() cand
  # FIRST, ASK NGINX. It is the only thing that actually knows, and on this box the answer
  # was /eln -- a directory straight off the root, which no list of likely places was ever
  # going to contain. Every root it declares that holds an Angular index.html is a
  # candidate.
  if command -v nginx >/dev/null; then
    while IFS= read -r cand; do
      [[ -n "$cand" && -f "$cand/index.html" ]] || continue
      grep -q 'app-root' "$cand/index.html" 2>/dev/null || continue
      case " ${out[*]-} " in *" $cand "*) ;; *) out+=("$cand") ;; esac
    done < <(nginx -T 2>/dev/null | sed -n 's/^[[:space:]]*root[[:space:]]\+\([^;]*\);.*/\1/p' | tr -d '"' | sort -u)
  fi
  # THEN LOOK, for a box with no nginx or a config that names no root: the app is found by
  # what it IS, an index.html with <app-root> in it, which on a web server is the Angular
  # shell and nothing else. Backups, node_modules and source trees are skipped.
  if [[ ${#out[@]} -eq 0 ]]; then
    hits="$(grep -rl --include=index.html -m1 'app-root' \
              /eln /opt /var/www /srv /usr/share/nginx /home 2>/dev/null | head -40 || true)"
    while IFS= read -r f; do
      [[ -z "$f" ]] && continue
      case "$f" in *.before-*|*/node_modules/*|*/src/*) continue ;; esac
      d="$(dirname "$f")"
      case " ${out[*]-} " in *" $d "*) ;; *) out+=("$d") ;; esac
    done <<< "$hits"
  fi
  [[ ${#out[@]} -eq 1 ]] || return 1
  printf '%s' "${out[0]}"
}

say()  { printf '%s\n' "$*"; }
step() { printf '\n== %s\n' "$*"; }
die()  { printf '%s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "Run this with sudo: it writes under /opt and restarts the service."
command -v curl >/dev/null || die "curl is not installed."
command -v python3 >/dev/null || die "python3 is not installed."

TMP="$(mktemp -d)"; chmod 700 "$TMP"
trap 'rm -rf "$TMP"' EXIT INT TERM

say "Deploying from baja-apps ${REF:0:12}"

# ---- 1 and 2: the two installers -------------------------------------------
if [[ $DO_API -eq 1 ]]; then
  [[ -d "$SERVER_DIR" ]] || die "Not found: $SERVER_DIR  (set SERVER_DIR=…)"
  [[ -d "$APPS_DIR" ]]   || die "Not found: $APPS_DIR  (set APPS_DIR=…)"

  step "The API endpoints"
  curl -fsSL "$RAW/$REF/tools/hotfix/install-donation-endpoint.py" -o "$TMP/a.py" \
    || die "Could not download install-donation-endpoint.py"
  python3 "$TMP/a.py" "$SERVER_DIR"

  # ---- the server learns who is calling --------------------------------------------
  #
  # Every endpoint takes the caller's address out of the request and believes it, and
  # /save-user-data picks which account's folder to write into from that field. This
  # verifies the address ONCE, at the token exchange, where it came back from the
  # provider rather than from the browser, and carries it afterwards in a token the
  # server signs. Nothing is enforced yet: it mints, verifies, adds /session/whoami and
  # logs a line when a verified session disagrees with the claim. A 403 today would lock
  # out every client that is not sending the token yet.
  #
  # After this, watch for "[session] claim does not match" in the server log. Enforcement
  # is the next change, once those lines have gone quiet.
  # THE SIGNING KEY FIRST, BEFORE ANYTHING THAT MINTS A SESSION WITH IT.
  #
  # Without a key in the environment the server generates one, and for a day it generated a
  # NEW one on every start, because the injected sessionKey() called a `path` that does not
  # exist in a compiled module. The throw was caught and the fallback was a per-process key, so
  # sessions were minted and verified normally and every one of them died at the next restart
  # -- thirty-eight times in a day, with nothing on any screen saying so.
  #
  # The injected code is fixed and repairs itself below. This runs anyway and runs first,
  # because an explicit key makes the whole branch unreachable: whatever happens to that code
  # later, or to the file it writes, sessions keep working across restarts.
  #
  # Every deploy, because it is idempotent and NEVER regenerates an existing secret -- a new
  # key signs everybody out, so rotating is something you ask for by hand with --force.
  # --no-restart because this deploy restarts the service itself, further down.
  step "The session signing key"
  if curl -fsSL "$RAW/$REF/tools/ops/install-session-secret.sh" -o "$TMP/secret.sh" 2>/dev/null \
     && head -1 "$TMP/secret.sh" | grep -q '^#!'; then
    # Not fatal: a server with a generated key still works, it just ends sessions on a
    # restart. Said plainly rather than stopping a deploy that is otherwise fine.
    UNIT=baja-server bash "$TMP/secret.sh" --no-restart \
      || say "  Not set (see above). Sessions will end on each restart until it is."
  else
    say "  install-session-secret.sh is not at ${REF:0:12}; skipped."
  fi

  step "The server learns who is calling"
  if curl -fsSL "$RAW/$REF/tools/hotfix/install-session-identity.py" -o "$TMP/sess.py" 2>/dev/null; then
    python3 "$TMP/sess.py" "$SERVER_DIR" || say "  Not applied (see above). Everything else carries on."
  else
    say "  install-session-identity.py is not at ${REF:0:12}; skipped."
  fi

  # ADMINISTERING SUBSCRIPTIONS, and letting a whole domain have one. Granting a
  # subscription meant writing a JSON file on the box, one per person, and there was no
  # way at all to say "everybody at violetresearch.org": the lookup was strictly
  # <domain>/<username>.json, so a domain meant a file for each person you happened to
  # know about and a newcomer tomorrow had none.
  #
  # The routes are gated on a VERIFIED session and fail closed. Every other endpoint on
  # that server takes the address a request CLAIMS, which for an endpoint handing out
  # paid subscriptions is one curl away from anybody granting themselves anything -- so
  # this runs AFTER the session step above, and refuses outright if that has not been
  # applied rather than installing something that can only answer 403.
  #
  # A patch rather than a copy, because /opt/baja-server has no src/: dist/ is what runs
  # there. Backed up, parsed with `node --check` before it is kept, and all-or-none --
  # every reason to refuse is checked before anything is written.
  # GROUPS THAT ARE GLOBAL. A group was each person's own file in their own folder, so
  # Jeff's "VRI" and Sarah's "VRI" were two unrelated address book pages and a project
  # Sarah assigned to hers was invisible in his. "A group contains ALL the projects
  # assigned to it" cannot be true of a per-person list: it is one group or it is not.
  #
  # One file per group under config/groups/<slug>.json, so the filesystem is the
  # uniqueness constraint -- two groups cannot share a name because two files cannot
  # share a path. The screens bring anything that was in the old per-person file across
  # the first time somebody opens them, and report rather than merge a name somebody else
  # already holds.
  # A SUBSCRIPTION AN ADMINISTRATOR WROTE COUNTS AS ONE, AND "all" MEANS ALL.
  #
  # Two faults, both found by granting a whole domain a subscription and watching
  # nothing happen. "all" was not a wildcard: the app match was strict, so a licence
  # written {"app": "all"} matched an app NAMED all and nothing else, and the only sign
  # was denied_no_license_for_app in a log. And the FREE PLAN badge never read these
  # files at all -- /free-quota asks subscriptionSource, which asked Stripe and the
  # comped list, while the files are read by determineLicenseStatus. So a correct grant
  # licensed the apps and left the badge exactly as it was.
  step "A subscription on file counts as one, and all means all"
  if curl -fsSL "$RAW/$REF/tools/hotfix/install-file-entitlement.py" -o "$TMP/fe.py" 2>/dev/null; then
    python3 "$TMP/fe.py" "$SERVER_DIR" || say "  Not applied (see above). Everything else carries on."
  else
    say "  install-file-entitlement.py is not at ${REF:0:12}; skipped."
  fi

  step "Groups that are global, with names that cannot clash"
  if curl -fsSL "$RAW/$REF/tools/hotfix/install-global-groups.py" -o "$TMP/ggr.py" 2>/dev/null; then
    python3 "$TMP/ggr.py" "$SERVER_DIR" || say "  Not applied (see above). Everything else carries on."
  else
    say "  install-global-groups.py is not at ${REF:0:12}; skipped."
  fi

  # A member named in the group was a stranger to every file. /groups/members writes the group
  # document and nothing else, while collabUserMayAccess allowed the owner, the folder .share
  # and /public -- so somebody added to a group after a project was shared with it saw the
  # project listed and was refused when opening it. The check reads the group itself rather
  # than copying membership into .share files, where it would drift: removing a member would
  # leave the grant behind, and a project shared later would miss it. A patch rather than a
  # copy, because /opt/baja-server has no src/; it refuses any build it does not recognise.
  step "A member of a group may open the projects shared with it"
  if curl -fsSL "$RAW/$REF/tools/hotfix/install-group-file-access.py" -o "$TMP/gfa.py" 2>/dev/null; then
    python3 "$TMP/gfa.py" "$SERVER_DIR" || say "  Not applied (see above). Everything else carries on."
  else
    say "  install-group-file-access.py is not at ${REF:0:12}; skipped."
  fi

  # Uploading to the drive root put the file in <key>/<encodeEmail>/someone@example.com rather
  # than in the root. manchester/fb.js opens its browser at / + getUser(), so every path it
  # reports is rooted at the plain address, and /upload joined that address on as a folder.
  # The listing route has rewritten it since it was written, with replaceEmailsWithPlaceholder
  # then reduceContiguousNodes; /upload never called them, so upload and listing disagreed
  # about where a path points and the file went where the browser does not look. This also
  # adds the containment check that route never had: path.join normalizes, so a path of
  # ../../.. resolved out of the drive entirely. A patch rather than a copy, because
  # /opt/baja-server has no src/; it refuses any build it does not recognise.
  step "An upload to the drive root lands in the root"
  if curl -fsSL "$RAW/$REF/tools/hotfix/install-upload-root-path.py" -o "$TMP/uprp.py" 2>/dev/null; then
    python3 "$TMP/uprp.py" "$SERVER_DIR" || say "  Not applied (see above). Everything else carries on."
  else
    say "  install-upload-root-path.py is not at ${REF:0:12}; skipped."
  fi

  step "Administering subscriptions, and a subscription for a whole domain"
  if curl -fsSL "$RAW/$REF/tools/hotfix/install-subscription-admin.py" -o "$TMP/subadm.py" 2>/dev/null; then
    python3 "$TMP/subadm.py" "$SERVER_DIR" || say "  Not applied (see above). Everything else carries on."
  else
    say "  install-subscription-admin.py is not at ${REF:0:12}; skipped."
  fi

  # The credit gate and the status route used to answer "is this person entitled" with two
  # different implementations, and only one of them knew about the early-access year. One
  # function answers it now, and it reads EVERY Stripe customer record at the address: Stripe
  # makes a new record per Checkout unless told to reuse one, so a payment can sit on a record
  # that is not the first one returned. A patch rather than a copy, because /opt/baja-server
  # is not a git checkout. It refuses to write anything that does not parse.
  step "The credit gate honours the early-access year, across duplicate Stripe customers"
  if curl -fsSL "$RAW/$REF/tools/hotfix/install-subscription-entitlement.py" -o "$TMP/sub.py" 2>/dev/null; then
    python3 "$TMP/sub.py" "$SERVER_DIR" || say "  Not applied (see above). Everything else carries on."
  else
    say "  install-subscription-entitlement.py is not at ${REF:0:12}; skipped."
  fi

  step "The lionscript modules"
  curl -fsSL "$RAW/$REF/tools/hotfix/install-fundraise-app.py" -o "$TMP/b.py" \
    || die "Could not download install-fundraise-app.py"
  python3 "$TMP/b.py" "$APPS_DIR"

  # The header menu lives in env.js on the server, not in the bundle: a list of labels and
  # module paths the shell execs. Adding Home and the funds options is a file edit, so it
  # happens here rather than waiting for a frontend build. Not finding env.js is a thing to
  # say and carry on from, not a reason to stop: everything above it is already installed.
  if [[ $DO_MENU -eq 1 ]]; then
    step "The header menu"
    ENVJS="${ENVJS:-}"
    if [[ -z "$ENVJS" ]]; then
      W="${WEB_DIR:-$(find_web_dir || true)}"
      for d in "$W" /eln /opt/baja/eln /opt/baja /var/www/eln /var/www/html/eln /usr/share/nginx/html/eln /srv/eln; do
        [[ -n "$d" && -f "$d/assets/env.js" ]] && { ENVJS="$d/assets/env.js"; break; }
      done
    fi
    if [[ -n "$ENVJS" ]]; then
      curl -fsSL "$RAW/$REF/tools/ops/set-menu.py" -o "$TMP/m.py" || die "Could not download set-menu.py"
      python3 "$TMP/m.py" "$ENVJS"
    else
      say "No assets/env.js found, so the menu was left alone."
      say "Find it and run:  sudo python3 set-menu.py <path to env.js>   (or set ENVJS=…)"
    fi
  fi
fi

# ---- 2b: single lionscript files, copied whole from REF ------------------------
#
#   baja/plots/point-side-panel.js, baja/plate/plate-track.js
#       a click on a timeline point opens its options in a side panel, not a modal menu
#   manchester/editor.js
#       the editor's loading screen is a small corner notification, not the newspaper
#   cpd/baja-project.js, cpd/baja-analytics.js
#       the progress bar goes up before the megabytes of code load, and tells the home
#       page's "Opening..." card it can go; Build > Add to a fundraising campaign
#   baja/manchester/menu/run-off-targets.js, run-off-target-tool.js, run-off-target-tool-seed-seq.js
#       an off-target run asks whether to rerun all compounds or only those with no result yet
#   baja/io/pdf-writer.js, baja/io/aso-report-pdf.js, manchester/io/download-hub.js
#       (and baja/chem/structure/idt/idt-format.js)
#       the detailed ASO report is drawn in the browser: a page per compound, a map of the
#       track broken into rows with the 5' and 3' ends marked, and a zoomed panel for each
#       window where compounds pile up on a variant
#       the download hub also offers an IDT order file, and the IDT formatter writes the
#       inline codes (+A, mA, rA, fA) instead of dropping or mangling them
#
# Each FILE:MARKER pair is downloaded from REF and installed only if it carries its marker,
# so a REF that predates the change is said and skipped rather than installing an older
# file over a newer one. A file that is already the same is left alone; one that differs is
# kept beside the new one as <file>.before-<stamp>.
if [[ $DO_API -eq 1 ]]; then
  step "Lionscript files"
  FL_STAMP="$(date +%Y%m%d%H%M%S)"
  SERVED_CHECK=()
  install_group() {   # install_group "label" file:marker ...  (all or none)
    local label="$1"; shift
    local pair f mk src dst owner i=0
    for pair in "$@"; do
      f="${pair%%:*}"; mk="${pair#*:}"; src="$TMP/fl.$i"; i=$((i+1))
      # ONE FILE PER ENTRY. Several paths were once packed into a single entry separated
      # by spaces; everything before the first colon is the path, so that became one
      # filename with spaces in it, the fetch missed, and the group returned 0 -- a whole
      # feature skipped on every run, saying only that it was not at the ref. A malformed
      # entry is a mistake in this script and has to read like one.
      case "$f" in *" "*) say "  $label: MALFORMED entry '$f' -- one file per entry; skipped."; return 0 ;; esac
      curl -fsSL "$RAW/$REF/$f" -o "$src" 2>/dev/null || { say "  $label: $f is not at ${REF:0:12}; skipped."; return 0; }
      # -F, BECAUSE A MARKER IS A SENTENCE AND NOT A PATTERN. Without it grep reads the marker
      # as a regex, so a marker containing [ ] ( ) . * + ? { } | ^ $ matches something other
      # than itself -- and a group whose marker does not match is silently skipped in full.
      #
      # "fly": ["fly_cdna"] was one: the brackets became a character class, the match failed
      # against the file that literally contains it, and two whole groups stopped deploying,
      # reporting only "predates the change". check-deploy-markers.sh could never catch it,
      # because that script has always used -F -- so the verifier said all markers matched
      # while the installer disagreed about what matching meant. Two tools asking different
      # questions, one of them silently.
      grep -q -F -- "$mk" "$src" || { say "  $label: $f at ${REF:0:12} predates the change; skipped."; return 0; }
    done
    i=0
    for pair in "$@"; do
      f="${pair%%:*}"; mk="${pair#*:}"; src="$TMP/fl.$i"; dst="$APPS_DIR/$f"; i=$((i+1))
      if [[ -f "$dst" ]] && cmp -s "$src" "$dst"; then say "  $f: already current"; continue; fi
      mkdir -p "$(dirname "$dst")"
      if [[ -f "$dst" ]]; then
        cp -p "$dst" "$dst.before-$FL_STAMP"; owner="$(stat -c '%u:%g' "$dst")"
      else
        owner="$(stat -c '%u:%g' "$(dirname "$dst")")"
      fi
      cp "$src" "$dst"; chmod 644 "$dst"; chown "$owner" "$dst" 2>/dev/null || true
      say "  $f: installed"
      # Remember it, so the end of this run can ask the SERVER for it and find out whether
      # what it serves is what we just wrote. See "Proving the server serves it".
      SERVED_CHECK+=("$f|$mk")
    done
  }
  # The AI credit meter asked a marker directory, not Stripe, and an unset $LJLSUBSCRIPTIONS
  # read as "not subscribed" -- so every paying user was metered against the free allowance,
  # refused inside python before the server's own gate was consulted. Both files go together:
  # the meter now asks the server and treats could-not-ask as "do not meter", which needs
  # works.py able to SAY it cannot answer.
  install_group "the AI credit meter asks the server, not a marker directory" \
    "py/ion-lib/claude_usage.py:WHERE THE SUBSCRIPTION ANSWER COMES FROM" \
    "py/ion-lib/ion/works.py:NONE IS NOT NO, and the difference is the whole point"

  install_group "timeline side panel" \
    "baja/plots/point-side-panel.js:baja-point-side-panel" \
    "baja/plate/plate-track.js:point-side-panel"
  install_group "editor: rescue tracks keep each VCF apart" \
    "baja/data/load-transcripts-with-variants.js:GROUPED VARIANTS KEEP THEIR OWN TRACKS HERE TOO"
  install_group "a menu caption is a caption, not a button that does nothing" \
    "baja/manchester/menu/design-or-place.js:A CAPTION, NOT A ROW" \
    "baja/bio/rbp/rbp-competition.js:Captions, not rows" \
    "baja/manchester/menu/compound-ai-filter.js:Captions, not rows" \
    "baja/manchester/menu/map-off-targets.js:Captions, not rows" \
    "baja/manchester/menu/selected-sequence-menu.js:header: true" \
    "baja/manchester/menu/snp-menu.js:HIDE INFO, AND ONLY WHILE THERE IS SOMETHING TO HIDE" \
    "baja/manchester/menu/track-layers-side-menu.js:header: true" \
    "baja/manchester/menu/menu-for-single-aso.js:header: true" \
    "baja/manchester/menu/allele-selective-design.js:header: true" \
    "baja/bio/splicing/clinvar-splice-variants.js:header: true" \
    "baja/data/rnaseq-hierarchy-menu.js:header: true" \
    "baja/manchester/menu/sample-compare.js:header: true"
  install_group "the draw menu opens on the release, not the press" \
    "baja/manchester/menu/draw-oligos.js:THE PRESS LOCKS THE WINDOW"
  install_group "a tool that owns the canvas keeps its clicks" \
    "flexigraph/gene.js:A TOOL OWNS THE CANVAS ONLY WHILE ITS LISTENERS DO" \
    "baja/manchester/menu/draw-oligos.js:THIS TOOL OWNS THE CANVAS"
  install_group "the hover handler does not take the first click" \
    "baja/manchester/menu/design-or-place.js:THE HOVER HANDLER WOULD TAKE THE FIRST CLICK" \
    "baja/manchester/menu/design-or-place.js:AND THE SELECTION WOULD TAKE IT BEFORE ANY LISTENER SAW IT"
  install_group "the built chemistry is actually used" \
    "baja/manchester/menu/chemistry-builder.js:THE TYPE DECIDES WHETHER THE TEMPLATE IS READ AT ALL"
  install_group "a chemistry editor, not two canned templates" \
    "baja/manchester/menu/chemistry-builder.js:BUILD A COMPOUND'S CHEMISTRY" \
    "baja/manchester/menu/design-or-place.js:Build a chemistry"
  install_group "place an ASO by hand, or design across the target" \
    "baja/manchester/menu/design-or-place.js:DESIGN THE SITE, OR CHOOSE THE SITE YOURSELF" \
    "baja/manchester/menu/track-design-menu.js:PLACE IT, OR DESIGN IT"
  install_group "analyse and map off-targets from the selection page" \
    "flexigraph/gene.js:WHAT THE SCREEN FOUND, once it has been run" \
    "baja/manchester/menu/map-off-targets.js:PUT THE COMPOUND ON THE GENE IT SHOULDN"
  install_group "open an off-target gene from the table, where coordinates were kept" \
    "baja/manchester/menu/selected-off-target-genes.js:WHICH ONES CAN BE PUT ON THE GENE" \
    "baja/manchester/menu/map-off-targets.js:ONE GENE, NAMED BY THE CALLER"
  install_group "off-target genes of the selected compounds, with downloads" \
    "baja/manchester/menu/selected-off-target-genes.js:THE OFF-TARGET GENES OF THE SELECTED COMPOUNDS" \
    "baja/manchester/menu/compound-editor.js:WHICH GENES, not how many"
  install_group "filter compounds by description (AI), on one shared definition" \
    "baja/bio/compound-filter.js:WHAT A COMPOUND FILTER MEANS, in one place" \
    "py/bio/compounds/filter-prompt.py:THE MODEL DOES NOT JUDGE ANY COMPOUND" \
    "baja/manchester/menu/compound-ai-filter.js:FILTER THE COMPOUNDS BY DESCRIBING THEM" \
    "baja/manchester/menu/select-compounds-by.js:ONE DEFINITION OF WHAT THESE WORDS MEAN"
  install_group "select compounds by criteria" \
    "baja/manchester/menu/select-compounds-by.js:SELECT COMPOUNDS BY WHAT THEY ARE" \
    "baja/manchester/menu/compounds-editor.js:Select by criteria" \
    "baja/manchester/menu/mouse-over-highlight.js:Scoped to this track, since that is the set"
  install_group "select the flagged compounds on their own" \
    "baja/manchester/menu/compounds-editor.js:Select warnings only (red)" \
    "baja/manchester/menu/mouse-over-highlight.js:THE RED ONES ON THEIR OWN"
  install_group "ASO warnings hide when the compound is too narrow to carry them" \
    "flexigraph/oligo.js:ONLY WHILE THERE IS ROOM FOR IT"
  install_group "designers say why they refused, instead of answering with nothing" \
    "py/ssaso/design-steric-blocking.py:A RAISE HERE REACHED THE CLIENT AS NOTHING AT ALL" \
    "py/ssaso/design.py:A RAISE HERE REACHED THE CLIENT AS NOTHING AT ALL" \
    "py/sirna/design.py:A RAISE HERE REACHED THE CLIENT AS NOTHING AT ALL" \
    "baja/manchester/menu/track-design-menu.js:THE DESIGNER'S OWN REASON, SHOWN" \
    "baja/manchester/menu/aso-design-dialog.js:CHECKED HERE, WHERE THE NUMBER WAS TYPED"
  install_group "Select all is a button, and listening before the list loads" \
    "baja/lib/shelf.js:BUTTONS, NOT ANCHORS" \
    "baja/bio/rbp/rbp-profile.js:Buttons rather than anchors"
  install_group "selected sequence: microRNA site scan, and a Data submenu" \
    "baja/bio/mirna/mirna-seeds.js:MIRNA SEEDS, AND THE SITE CLASSES THEY MAKE" \
    "baja/bio/mirna/mirna-sites.js:MICRORNA SITES IN A SELECTED STRETCH" \
    "baja/manchester/menu/selected-sequence-menu.js:The same datasets the Data toolbar loads"
  install_group "selected sequence: ML menu, and which RBP wins the stretch" \
    "baja/manchester/menu/selected-sequence-menu.js:The models that take a SPAN" \
    "baja/bio/rbp/rbp-competition.js:WHICH RBP WINS THIS STRETCH" \
    "py/bio/rbp/rbp-competition.py:WHY A COMPETITION RATHER THAN A SCORE"
  install_group "cis-regulatory: a bin too small to scramble is said, not swallowed" \
    "baja/bio/splicing/cis-attribution.js:THE SMALLEST BIN THAT MEASURES ANYTHING" \
    "py/bio/splice/cis-profile.py:The smallest bin that measures anything"
  # THE MARKERS HERE MOVED when the Exon -> AI Models list stopped being inline. This group
  # was written against the inline copy in each file -- "in place of the old LJSplice v2
  # window" in editor.js, openMenuAtPointer(__bajaSplice in menu-factory.js -- and neither
  # phrase exists any more: both files now call baja/bio/splicing/exon-ai-models.js, which
  # is the one definition of that list. Left as they were, both markers fail and this group
  # skips silently, which is the failure this file keeps being bitten by.
  #
  # The guarantee is unchanged: these two files reach the box offering BajaSplice rather
  # than LJSplice v2. It is just carried by the call now, so the markers name the call.
  # That makes this group a narrower repeat of "BajaSplice on an exon", which ships the
  # same two files plus the module and the python behind it -- kept rather than deleted
  # because a group that re-asserts a guarantee costs one curl and removing one is a
  # judgement about someone else's intent.
  install_group "BajaSplice in place of LJSplice v2, opened at the pointer" \
    "manchester/editor.js:exec('baja/bio/splicing/exon-ai-models.js'" \
    "baja/manchester/menu/menu-factory.js:exec('baja/bio/splicing/exon-ai-models.js'"
  install_group "editor loading notice" \
    "manchester/editor.js:baja-loading-notice"
  # Ask: the toolbar box, the catalogue of operations it may choose from, the planner that
  # chooses, and the answerer for questions. ONE GROUP, because they only work together:
  # the box reads the catalogue by path and calls both scripts by path, the planner is
  # handed the catalogue rather than carrying its own copy, and an editor.js offering the
  # button without the rest is a button that errors. Splitting them would let a half
  # install pass its served-check and fail on the first click.
  # Find published miRs: the shelf card, the reader that aggregates miRTarBase over the
  # track, and the model that says what is published about each entry. All three, because
  # the card calls the reader by path and the reader calls the script by path.
  # A menu row with nothing behind it is drawn as a caption, not a button. Both DOM menu
  # renderers, because a list is handed to whichever one the context picks and the two
  # disagreeing about what a row is would be worse than either one being wrong.
  # Off-target criteria in the compound filter. The markers here are phrases from THIS
  # change, not the ones the older groups match: those are shared by both versions, so a
  # stale cached copy would pass the served-check and the new criteria would silently not
  # be there. All four files, because the contract, the two UIs that fill it and the
  # script that fills it from a sentence have to agree on what the fields mean.
  # Exporting compounds to a file: the exporter and the catalogue entry that reaches it.
  # The IDT code table. Ships with the exporter that calls formatStrict: an export-compounds
  # that calls it against an idt-format without it writes no codes at all.
  # Down arrows marking where compounds sit. The shape lives in the draw registry, the
  # module that creates the annotations calls it by type, and the catalogue reaches the
  # module: an annotation of a type the registry does not know draws nothing at all.
  # "load dnm1": ask whether that is a gene or a file, with both as things to click.
  # editor.js moves with it because the toolbar's own no-track guard had to go: loading is
  # the one request that needs no track, and it was the one the box would not take.
  install_group "load by name" \
    "baja/manchester/menu/load-by-name.js:IS THAT A GENE OR A FILE" \
    "baja/manchester/menu/editor-capabilities.js:load_by_name" \
    "baja/manchester/menu/editor-command.js:NO TRACK IS NOT A REASON TO REFUSE TO OPEN" \
    "manchester/editor.js:No track check here"
  install_group "show compound locations" \
    "flexigraph/gene-draw.js:BIG, OUTLINED, AND ONE" \
    "flexigraph/gene-draw2.js:the same mark flexigraph/gene-draw.js draws" \
    "baja/manchester/menu/mark-compound-locations.js:ANNOTATION HAS TO BE ASKED FOR" \
    "baja/manchester/menu/editor-capabilities.js:HIGHLIGHT THE COMPOUNDS"
  # "create mRNA track from DNM3" was refused as not something the editor can do, while the
  # track menu had offered Convert to mRNA all along. Both were right: the planner is handed
  # editor-capabilities.js as its entire vocabulary, so an operation missing from that file
  # cannot be reached from the box however plainly it is asked for.
  #
  # ONE FILE, and the marker is the new capability's own name rather than a phrase the older
  # groups already match. Those are shared by both versions of the file, so a box still
  # holding the 25-operation copy would pass their served-check and the box would go on
  # refusing the request with nothing to show why.
  install_group "Ask: splice a track into an mRNA" \
    "baja/manchester/menu/editor-capabilities.js:convert_to_mrna"
  # A request in flight has to look like one: the only sign was grey 12px text, so a slow
  # answer read as a box that had ignored Enter -- and a second Enter execs a second copy of
  # the module, which used to start a second request beside the first.
  install_group "the command box shows that it is working" \
    "baja/manchester/menu/editor-command.js:ONE REQUEST AT A TIME, ACROSS INSTANCES"
  install_group "pick which steps of a plan to run" \
    "baja/manchester/menu/editor-command.js:THE BUTTON SAYS GO, and the step count rides along"
  install_group "the command box is a box you type in" \
    "baja/manchester/menu/editor-command.js:NO BUTTONS. Enter sends it"
  # The project's command field keeps taking formulas exactly as before; a SENTENCE is now
  # matched against the app's own live menubar and the item that does it is offered. Three
  # files, all or none: the router decides which path the text takes, the panel asks and
  # offers, and the python picks an index out of the menu it is given.
  # plate.js was in no install_group at all, so a change to it stayed in git. Resizing is
  # now the right and bottom edges only: the old hit region was a 60px square on the
  # bottom-right corner, reaching 30px inside the table, so working in the last column or row
  # started a resize instead.
  # Typing into a cell can now be read as an instruction instead of stored as a value, with
  # Save text still first so Ctrl+Enter is unchanged and nothing can run by accident.
  install_group "a table resizes from its edges; a cell can be told what to do" \
    "baja/plate/plate.js:NO DEBUG PRINTING FROM A ROW DELETE" \
    "baja/plate/ops/diagnose-formula.js:WHY A CELL IS RED, AND WHAT WOULD FIX IT" \
    "baja/plate/ops/format-cells.js:HOW THE SELECTED CELLS ARE SHOWN" \
    "baja/plate/ops/derive-from-new-table.js:OPEN AT THE BOTTOM" \
    "baja/plate/ops/new-timeline.js:A NAME GIVEN IN THE REQUEST IS USED" \
    "baja/draw/place-timeline-with-time-range.js:A NAME THAT WAS ALREADY GIVEN IS NOT ASKED FOR AGAIN" \
    "baja/plate/ops/timeline-add.js:A DATE, OR A DATE AND A TIME" \
    "baja/plate/ops/timeline-pick.js:WHICH TIMELINE A REQUEST IS ABOUT, WORKED OUT ONCE" \
    "baja/plate/ops/timeline-range.js:ONLY WHAT IS VISIBLE NOW CAN BE HIDDEN BY THIS" \
    "baja/plate/menu/is-sentence.js:IS THIS A REQUEST, OR IS IT A FORMULA" \
    "cpd/main-timeline.js:A PROMPT BOX OF ITS OWN, UNDER THE BAR" \
    "manchester/controls/navigation-panel-plates2.js:PUBLISHED ON THE TRACK"

  # A panel over the canvas used to let its clicks through: the canvas takes presses from
  # its own element but releases from the window, so a button pressed on a panel moved
  # what was underneath, and the click that dismissed it landed out there afterwards.
  # prompt-text.js has never been listed here, so until now a change to it never shipped.
  # The table carries the same Ask button the timeline does, and the first thing asked
  # through it -- a cell that totals another table -- had no operation behind it.
  install_group "a table can be asked for things from its own bar" \
    "baja/plate/ops/table-ask.js:ASKING A TABLE FOR SOMETHING, FROM ITS OWN TITLE BAR" \
    "baja/plate/ops/cell-from-table.js:A TABLE WITH NO NUMBERS IN IT IS COUNTED, NOT REFUSED" \
    "baja/plate/ops/frun-object.js:THE LEADING '=' IS NOT PART OF THE EXPRESSION" \
    "baja/plate/ops/resolve-missing-references.js:count_rows" \
    "baja/plate/menu/project-capabilities.js:WHERE THE ROWS GO"

  # Far out, a table is a bar with a name on it and its menu offered no way to simply go
  # and look at it. And the canvas behind a maximized object was still taking presses
  # through the backdrop, at its own world coordinates.
  install_group "zoom into a table from its bar; a maximized object keeps the clicks" \
    "baja/plate/plate-track.js:A FORMULA THAT IS ONLY WAITING ITS TURN IS NOT A BROKEN ONE" \
    "baja/plate/timeline-track.js:A TABLE NAME IS WHATEVER IS IN FRONT OF THE BRACKETS" \
    "baja/plate/plate-track-view.js:A TABLE NAME IS WHATEVER IS IN FRONT OF THE BRACKETS"

  # prompt() and infoPrompt() live in core.js, which has never been listed here: their
  # Cancel and Close were clicks the canvas got as well.
  # "Create mRNA from DNM1" found nothing: the item existed in two right-click menus and
  # not in the catalogue the typed command reads from.
  install_group "the editor can be asked to build an mRNA" \
    "baja/bio/orfs/make-mrna.js:BUILD THE SPLICED TRANSCRIPT AS A TRACK OF ITS OWN" \
    "baja/manchester/menu/editor-capabilities.js:THE SPLICED TRANSCRIPT, AS A TRACK" \
    "baja/manchester/menu/edit-current-track.js:One builder, in baja/bio/orfs/make-mrna.js" \
    "baja/manchester/menu/edit-track.js:One builder, in baja/bio/orfs/make-mrna.js"

  install_group "a core dialog keeps its own clicks" \
    "lib/core.js:A PANEL OVER THE CANVAS KEEPS ITS OWN MOUSE EVENTS"
  # The spinner was being added one caller at a time, and the ones nobody had got to yet
  # still ran in silence. Every server call goes through core's exec, so it is answered
  # there: one place, every tool, including the ones not written yet.
  install_group "Every server call that takes time says so" \
    "lib/core.js:EVERY SERVER CALL THAT TAKES TIME SAYS SO, WHEREVER IT WAS STARTED FROM"

  install_group "a panel over the canvas keeps its clicks to itself" \
    "baja/lib/modal-shield.js:MOVING THE MOUSE IS A MOUSE EVENT TOO" \
    "baja/lib/prompt-text.js:NOTHING PRESSED IN HERE REACHES THE CANVAS"

  install_group "a sentence in the project command field does it, or opens where it is done" \
    "flexigraph/plot.js:A BUTTON ON THE TIMELINE'S FRAME, NEXT TO MAXIMIZE" \
    "baja/plate/ops/timeline-ask.js:WHAT THIS WAS ASKED FROM" \
    "baja/plate/menu/project-command.js:A FORMULA IS NOT A REQUEST TO BE INTERPRETED" \
    "baja/plate/ops/set-formula.js:open the cell to see why" \
    "baja/plate/ops/focus-object.js:pick-canvas-object.js, which every operation" \
    "baja/plate/ops/pick-canvas-object.js:ONE ANSWER TO \"WHICH ONE?\", FOR ANYTHING ON THE CANVAS" \
    "baja/plate/ops/share-object.js:SHARE THIS\" OPENS THE SHARE DIALOG. IT DOES NOT SHARE ANYTHING" \
    "baja/plate/collab/share-for-coediting.js:THE SAME SERIALIZER AS EVERY OTHER SAVE" \
    "baja/plate/collab/workbook-json.js:A REPEATED REFERENCE IS NOT A CYCLE" \
    "baja/plate/collab/collab-session.js:AN EMPTY WORKBOOK IS NEVER SENT OVER A FULL ONE" \
    "baja/plate/ops/table-size.js:WHAT POINTS AT THE ROWS THAT ARE GOING" \
    "baja/plate/ops/shift-formulas.js:DELETING ROWS IS THE SAME MOVE BACKWARDS" \
    "baja/plate/ops/fill-table.js:FILLING A TABLE THAT ALREADY HAS ITS COLUMNS" \
    "baja/plate/ops/change-values.js:ARITHMETIC ON THE CELLS THAT ARE SELECTED" \
    "baja/plate/ops/calendar-import.js:A CALENDAR ON A TIMELINE" \
    "baja/plate/ops/text-to-timeline.js:MILESTONES AND INTERVALS READ OUT OF TEXT" \
    "baja/plate/ops/gmail-connect.js:A FAILED CALL IS NOT A RESULT" \
    "baja/plate/ops/gmail-to-timeline.js:THE FIRST REASON IS KEPT" \
    "py/bio/project/text-events.py:each event resolves against ITS" \
    "py/bio/project/ical-read.py:WHY ICS AND NOT A GOOGLE SIGN-IN" \
    "py/bio/project/table-fill.py:THE TABLE'S OWN COLUMNS ARE THE SHAPE" \
    "baja/plate/menu/project-capabilities.js:SHARING IS A DIALOG, NOT AN ACT" \
    "baja/plate/ops/new-table.js:WELL.JS FIRST" \
    "baja/plate/ops/show-new-object.js:PUT WHAT WAS JUST MADE ON SCREEN" \
    "baja/plate/ops/rename-table.js:RENAME A TABLE, AND EVERY FORMULA THAT NAMES IT" \
    "baja/plate/ops/set-column-values.js:const IO = await exec" \
    "baja/plate/ops/shift-column-values.js:MOVE WHAT IS ALREADY IN A COLUMN" \
    "baja/plate/ops/column-io.js:THE TABLE WHOSE OWN ASK BUTTON WAS PRESSED" \
    "baja/plate/ops/rearrange-column.js:THE VALUES REVERSE AND THE CELLS THEY SIT IN" \
    "baja/plate/ops/move-column.js:WHOLE COLUMNS, COPIED ONTO ANOTHER" \
    "py/bio/project/menu-pick.py:ARE THINGS THE USER CAN SEE"
  install_group "IDT codes: an explicit sugar table" \
    "baja/chem/structure/idt/idt-format.js:THE SUGAR TABLE. One place, and nothing outside it is guessed" \
    "baja/manchester/menu/export-compounds.js:formatStrict, not format"
  install_group "export compounds" \
    "baja/manchester/menu/export-compounds.js:IT REPORTS WHAT IT COULD NOT WRITE" \
    "baja/manchester/menu/editor-capabilities.js:THE SKIPPED ONES ARE NAMED"
  install_group "compound filter: off-target counts" \
    "baja/bio/compound-filter.js:SCREENED-AND-ZERO IS NOT THE SAME AS NEVER-SCREENED" \
    "baja/manchester/menu/editor-capabilities.js:never swept up by one" \
    "baja/manchester/menu/select-compounds-by.js:Off-target sites" \
    "py/bio/compounds/filter-prompt.py:off-target SITES: places in the genome the oligo hits"
  install_group "menu rows with no action are captions" \
    "baja/manchester/menu/floating-menu.js:WHAT IS A CAPTION RATHER THAN A BUTTON" \
    "baja/manchester/menu/popup-menu.js:A ROW WITH NOTHING BEHIND IT IS NOT A BUTTON"
  install_group "Find published miRs" \
    "baja/data/data-resources-library.js:First, because it answers the question the other two" \
    "baja/data/find-published-mirs.js:THE REASON FOR THAT LINE" \
    "py/bio/mirna/published-mirs.py:THE MODEL NEVER SUPPLIES A miRNA, A SITE OR A SEQUENCE"
  install_group "Ask: plan against the editor's own catalogue of operations" \
    "manchester/editor.js:THE TOOLBAR IS THE COMMAND BOX" \
    "baja/manchester/menu/editor-command.js:ASK: SAY WHAT YOU WANT DONE" \
    "baja/manchester/menu/editor-capabilities.js:WHAT THE EDITOR CAN BE ASKED TO DO, DECLARED" \
    "baja/bio/track-regions.js:COORDINATES ARE GENOMIC ORDER, ORIENTATION IS NOT" \
    "py/bio/editor/plan.py:THE CATALOGUE IS SENT IN, NOT WRITTEN HERE" \
    "py/bio/editor/variant-question.py:EVERY VERDICT IS INDEXED, NOT NAMED"
  install_group "Ask: a shelf instead of a dead end, and copying a track" \
    "baja/manchester/menu/editor-command.js:A SHELF BEATS A REFUSAL, AND THE CATALOGUE ALREADY SAYS SO" \
    "py/bio/editor/plan.py:A NAME YOU CANNOT PLACE IS THE STRONGEST REASON TO OPEN THE SHELF" \
    "baja/manchester/menu/editor-capabilities.js:COPYING A TRACK IS AN ORDINARY THING TO WANT" \
    "baja/bio/copy-track.js:COPY A TRACK, AS ITS OWN TRACK ON THE CANVAS" \
    "baja/bio/track-flexi.js:A COPY OF THIS TRACK, SEPARATE FROM IT"
  install_group "baja-project: progress bar first, Add to a fundraising campaign" \
    "cpd/baja-project.js:__bajaOpening"
  install_group "baja-analytics: progress bar first" \
    "cpd/baja-analytics.js:__bajaOpening"
  # Off-targets: rerun all, or only the compounds that have no off-target result yet. The
  # three runners are independent of one another, so each is its own group.
  install_group "off-targets: rerun all or only compounds without (editor runner)" \
    "baja/manchester/menu/run-off-targets.js:__hasOffResult"
  install_group "off-targets: rerun all or only compounds without (tool panel)" \
    "baja/manchester/menu/run-off-target-tool.js:onlyMissing"
  install_group "off-targets: rerun all or only compounds without (seed tool panel)" \
    "baja/manchester/menu/run-off-target-tool-seed-seq.js:onlyMissing"
  # The detailed ASO report. All three together: the hub calls the report module, which
  # needs the page builder the writer only gained for this.
  install_group "detailed ASO report with a track map" \
    "baja/io/pdf-writer.js:the low-level page builder" \
    "baja/io/aso-report-pdf.js:THE DETAILED ASO REPORT, drawn rather than tabulated" \
    "manchester/io/download-hub.js:aso-report-pdf.js"
  # The IDT order file. The hub is in the group above as well; whichever group gets there
  # first installs it and the other reports it current.
  install_group "IDT order file, and the IDT inline modification codes" \
    "baja/chem/structure/idt/idt-format.js:WHAT IS NOT IN THIS TABLE IS REFUSED, NOT GUESSED" \
    "manchester/io/download-hub.js:IDT order file"
  # The Research panel: Home > Tools > Research reads the indication-market store rather
  # than running any research. All four or none, so Home never gets a live tile with
  # nothing behind it.
  # THE VARIANT'S STRAND, in every path that writes an allele into a sequence an oligo is
  # built from. A record that arrived by genomic coordinate carries only the plus-strand
  # alleles, and those were being written into transcript-orientation windows uncomplemented:
  # right flanks, one wrong base, and an oligo matching neither allele at the only position
  # that discriminates. All four together or none.
  # Protein residue indexing: parse_p hands back a 0-based index rather than the HGVS
  # number, so no consumer writes its own -1. The HGVS number itself is unchanged.
  # The residue number under the amino-acid row. Both files or neither: they are the two
  # halves of the same ORF builder and they must agree on the base.
  # The exon menu answers only a click near the line the exon is drawn on. Same two files
  # as the residue numbering, so they travel together.
  # The exon hover and its menu: annHit was transforming the pointer's SCREEN y through
  # graph.Y(), which maps world to screen, so the hit band landed mirrored about the
  # origin and the menu opened from well above the bar.
  install_group "exon hover hit test" \
    "baja/manchester/menu/mouse-over-highlight.js:BOTH SIDES IN SCREEN PIXELS"
  install_group "exon click target" \
    "baja/bio/track.js:THE DRAWN SHAPE, and never the row above it" \
    "baja/bio/track-flexi.js:THE DRAWN SHAPE, and never the row above it" \
    "baja/manchester/menu/annotation/edit-exon.js:has to be ON the exon" \
    "baja/manchester/menu/annotation/edit-exons.js:has to be ON the exon" \
    "baja/manchester/menu/annotation/edit.js:has to be ON the exon" \
    "baja/manchester/menu/annotation/exon-inclusion-scan-.js:has to be ON the exon" \
    "baja/manchester/menu/protein-menu-options.js:has to be ON the exon"
  install_group "peptide residue numbering" \
    "baja/bio/track.js:0-BASED, like every other builder of cdsi" \
    "baja/bio/track-flexi.js:0-BASED, like every other builder of cdsi"
  install_group "protein residue indexing" \
    "py/bio/genetic-file.py:return {\"ref\": ref, \"index\": n - 1"
  install_group "no green per-base overlay on a compound with beads" \
    "flexigraph/oligo.js:SUPERSEDED FOR THE POLYMER TYPES"
  install_group "no duplicate sequence label beside a lettered compound" \
    "flexigraph/chem-draw.js:WHETHER THE LETTERS ARE ALREADY ON THE COMPOUND" \
    "flexigraph/oligo.js:__lettersOnBeads" \
    "flexigraph/sirna.js:__lettersOnBeads"
  install_group "track-wide allele design: drop candidates that bind both copies" \
    "py/ssaso/design.py:THE HONEST TEST OF ALLELE SELECTIVITY" \
    "baja/manchester/menu/design-scope-from-workbench.js:THE SEQUENCE AS DESIGNED, and the same window UNTOUCHED" \
    "baja/manchester/menu/track-design-menu.js:AND THE COPY THAT HAS TO SURVIVE"
  install_group "a register that spans a deletion covers one more track base" \
    "baja/manchester/annotation/tile-variant.js:WHERE THIS REGISTER SITS ON THE TRACK"
  install_group "a compound that spans an applied deletion" \
    "flexigraph/chem-draw.js:A COMPOUND THAT SPANS AN APPLIED DELETION" \
    "baja/bio/track.js:HOW MANY TRACK BASES THIS COMPOUND COVERS" \
    "baja/bio/track-flexi.js:shorter than its own genomic footprint"
  install_group "allele-selective design: say how many registers were possible" \
    "baja/bio/repeat-context.js:THE REPEAT A VARIANT SITS IN" \
    "baja/manchester/menu/allele-selective-design.js:THE SEQUENCE CONTEXT THAT DECIDES HOW MANY REGISTERS CAN EXIST" \
    "baja/manchester/annotation/tile-variant.js:WHY they read the same on both copies"
  install_group "allele-selective design: a track that already carries the variant" \
    "baja/bio/track-strand.js:THE TRACK MAY HOLD THE VARIANT RATHER THAN THE REFERENCE" \
    "baja/manchester/menu/allele-selective-design.js:WHEN THE TRACK IS THE MUTANT"
  install_group "allele-selective design: the variant's strand" \
    "baja/bio/track-strand.js:allelesInFrame" \
    "baja/manchester/menu/allele-selective-design.js:allelesInFrame" \
    "baja/manchester/annotation/tile-variant.js:AND WHICH STRAND THE RECORD IS WRITTEN ON" \
    "py/bio/allele-selective-targets.py:def context_for("
  # Linear motifs (ELM) on a peptide track, and what a variant does to them.
  # All seven or none: the catalogue entry and the track menu would both open onto a
  # layer that is not there, and the layer would call a scan that is not there.
  #
  # The three baja/bio/protein files used to share one pair, space-joined before the
  # marker. install_group reads everything left of the first colon as ONE filename, so
  # that pair asked for a path with spaces in it, the download failed, and the whole
  # group took the "not at REF; skipped" branch -- silently, every run, which is why
  # models-catalogue.js never reached the server. One pair per file, each with a marker
  # of its own.
  install_group "linear motifs (ELM)" \
    "baja/bio/protein/slim-motif-layer.js:SHORT LINEAR MOTIFS AS A LAYER" \
    "baja/bio/protein/slim-motif-panel.js:The description window for one linear motif" \
    "py/bio/protein/motif-lookup.py:Describe one ELM motif class when the catalogue has no description" \
    "baja/bio/protein/motif-impact.js:MOTIF IMPACT OF ONE MISSENSE VARIANT" \
    "py/bio/protein/slim-scan.py:SLIM scan -- short linear motifs" \
    "baja/manchester/menu/mouse-over-highlight.js:LINEAR MOTIFS (ELM), the sibling" \
    "baja/ml/models-catalogue.js:title: 'Linear motifs', badge: 'ELM', ready: true"
  # Transposons / repeats on a track, under Data -> Repeats. The loader asks Ensembl for
  # the elements over the track's region and labels each sense or antisense TO THE GENE,
  # which is the field that matters: an antisense SINE presents a poly-T tract that reads
  # as a polypyrimidine tract, so a cryptic 3' splice site can be selected downstream of
  # it, and the same element the other way round does not do that.
  #
  # This group is larger than the feature because of what it found: of the ten scripts the
  # Data toolbar opens, exactly one was under deploy management. The rest are whatever the
  # original install left on the box, drifting from git ever since. Shipping the new
  # toolbar alone would point its OTHER items at those stale copies, so the toolbar moves
  # together with everything it opens. That is the point of the group, and it is a bigger
  # change than adding a menu entry: it brings the whole Data menu up to date at once.
  install_group "repeats track and the Data menu it joins" \
    "baja/data/repeat-track.js:Transposable elements and repeats on a track, as annotations" \
    "py/bio/repeats/ensembl-repeats.py:Repeat / transposable-element features for a region, from Ensembl" \
    "baja/data/data-loading-toolbar.js:Data toolbar (menu bar) docked in the button panel" \
    "baja/data/bed-hits.js:Transcript-keyed BED hits" \
    "baja/data/layer-sets.js:Every /bd/ interval dataset that can be dropped onto a track as a layer" \
    "baja/data/load-variants.js:Load variants from a major variant database" \
    "baja/data/patents.js:Patents — click a track, read patent_hg38_transcript_hits.bed.gz" \
    "baja/data/rnaseq-library.js:RNASeq Library — every RNASeq dataset under BIG_DATA/RNASeq" \
    "baja/lib/shelf.js:Reusable \"bookshelf\" overlay" \
    "baja/manchester/menu/protein-domains.js:Protein Domains: prompt the user to SELECT A TRACK" \
    "baja/manchester/menu/track-layers-side-menu.js:MENUS AT THE POINTER, NOT IN THE CORNER"

  # BajaSplice under Exon -> AI Models: splice-site strength, PSI, the cis-regulatory
  # windows at the acceptor and at the donor, and intron retention. The submenu replaces
  # the old LJSplice v2 window, which posted to /ljdonor TF-serving; these run through
  # exec into bajasplice-lib instead. None of this chain had ever been installed, which
  # is why the server still offered LJSplice: the code was in git, not on the box.
  # The list itself now lives in ONE file, baja/bio/splicing/exon-ai-models.js, which both
  # menu-factory.js and manchester/editor.js call. It had been inlined in both, and only
  # menu-factory.js was updated to BajaSplice -- while editor.js is the copy that actually
  # ships, so the editor kept offering LJSplice v2.
  # All of them or none: editor.js calling a module that is not there breaks the exon menu,
  # and a menu entry whose script is missing is worse than no entry.
  install_group "BajaSplice on an exon" \
    "baja/bio/splicing/exon-ai-models.js:FRAME, STATED BEFORE THE MODELS ARE RUN" \
    "baja/manchester/menu/menu-factory.js:exec('baja/bio/splicing/exon-ai-models.js'" \
    "manchester/editor.js:exec('baja/bio/splicing/exon-ai-models.js'" \
    "baja/bio/splicing/splicing-profile.js:Splicing profile — pick a magnitude mode" \
    "baja/bio/splicing/cis-attribution.js:Cis-regulatory attribution — pick the tool" \
    "baja/bio/splicing/intron-retention.js:Intron-retention propensity (BajaIR) as a track layer" \
    "baja/bio/splicing/cryptic-exons.js:generateCrypticExons" \
    "py/bio/splice/splicing-profile.py:Splicing profile for a raw sequence, via the bajasplice-lib models" \
    "py/bio/splice/cis-profile.py:Cis-regulatory profile around one splice site, via bajasplice-lib" \
    "py/bio/splice/intron-retention.py:Intron-retention propensity for a gene, via bajair"
  # BajaNMD under Exon -> AI Models: what including or skipping a cassette exon does to
  # the transcript, and the steric-block ASOs that switch it. A sibling model family to
  # BajaSplice, so it ships as its own group rather than being folded into that one: the
  # two share only the menu file.
  #
  # The library's modules are listed one by one, the way py/ion-lib/indication_store.py
  # is, so the entry scripts' sys.path fallback finds them even on a box where the
  # package has not been pip-installed into the venv. If it HAS been installed there, the
  # installed copy wins and these are inert.
  #
  # All of them or none: a menu entry whose script is missing is worse than no entry, and
  # an entry script whose library is missing fails at import with nothing useful on screen.
  #
  # The three Machine Learning Models surfaces ride in THIS group, not in the groups that
  # already carry them for other reasons. models-catalogue.js also ships with the ELM and
  # uniqueness groups, so either of those could put the BajaNMD card on a box where
  # bajanmd.js never arrived -- the card would open onto a missing script, which is the
  # exact failure this group's all-or-none rule exists to prevent. Listing it here as well
  # means the card and the script it opens travel together; whichever group runs first
  # installs the same file and the others are inert.
  # Predict effect of removing, in the exon menu, and everything it opens. The menu
  # item shipped; NONE of the modules behind it ever did, so on the server the exec
  # threw and the item reported its fallback, "Could not assess this exon.", for every
  # exon. codons.js and retranslate-after-exon-change.js go with it: the first is what
  # exon-removal-impact.js translates with, the second is what Remove exon re-translates
  # with, and both were equally unlisted. Shipping the item without them would only move
  # the failure.
  #
  # All of them or none: the menu item calling a module that is not there is exactly the
  # state this group exists to end.
  # Per-exon splicing reliability: the tag drawn on each exon in a PSI run, the score
  # behind it, and the ranking that reads it. The score lives in splicing-profile.js,
  # the tag is drawn in track-layer.js and the ranking is a BajaSplice submenu entry,
  # so all three move together or the tag appears with no ranking behind it, or the
  # ranking finds a layer that carries no score.
  #
  # track.js rides along because the marked-region rectangle was calling the theme's
  # gene-BODY draw class, which stroked the exon edge around whatever was selected: a
  # black box around the selection that read as a feature boundary. It now calls mark(),
  # which keeps the theme's colour and drops the outline.
  # "run bajasplice on dnm3" from the Ask bar. Both splicing operations declared
  # needs: 'selection' and refused without a drag, while splicing-profile.js has run on
  # a whole track all along -- the same fault rbp_profile already carries a comment
  # about. Worse for PSI, which ignores the range outright because it needs the track's
  # exon structure rather than a stretch of sequence, so the drag it demanded was for
  # something the model never read.
  install_group "Ask: run BajaSplice on a named track, with no selection" \
    "baja/manchester/menu/editor-capabilities.js:SAME FAULT AS rbp_profile HAD"
  # PSI read for brain rather than averaged over all 54 GTEx tissues. PSINet always
  # had a per-tissue head; splicing-profile.py called .mean(dim=1) on it and threw the
  # per-tissue predictions away, so a neural target was always reported as a whole-body
  # average. No model changes, only which columns are read.
  install_group "PSI for a chosen tissue" \
    "py/bio/splice/splicing-profile.py:WHICH TISSUES THE PSI IS FOR" \
    "baja/bio/splicing/splicing-profile.js:TISSUE, FOR PSI ONLY" \
    "baja/bio/splicing/exon-ai-models.js:THE SAME MODEL, READ FOR BRAIN"
  install_group "exon reliability: tag, score and ranking" \
    "baja/bio/splicing/splicing-profile.js:HOW RELIABLY EACH EXON IS SPLICED IN" \
    "baja/bio/track-layer.js:AN OPAQUE CHIP, NOT A HALO" \
    "baja/bio/splicing/exon-ai-models.js:Rank exons by how unreliably they splice" \
    "baja/bio/track.js:A MARKED REGION IS NOT A GENE BODY"
  install_group "exon menu: Predict effect of removing, and the modules it opens" \
    "baja/manchester/menu/menu-factory.js:THE PANEL OPENS BEFORE THE WORK, not after it" \
    "baja/bio/orfs/exon-removal-impact.js:What removing (skipping) one exon would do to the transcript" \
    "baja/bio/aa/codons.js:aminoDict" \
    "baja/bio/orfs/retranslate-after-exon-change.js:Re-derive a track"
  install_group "BajaNMD on an exon" \
    "baja/bio/splicing/exon-ai-models.js:FRAME, STATED BEFORE THE MODELS ARE RUN" \
    "baja/bio/splicing/bajanmd.js:GIVEN AN EXON, IT ANSWERS ABOUT THAT EXON" \
    "baja/ml/models-catalogue.js:title: 'NMD consequence of a cassette exon', badge: 'BajaNMD'" \
    "baja/ml/institute-of-models-library.js:headline: 'What including or skipping a cassette exon does" \
    "baja/lib/library-of-libraries.js:BajaCLIP, BajaSplice, BajaIR, BajaNMD and " \
    "py/bio/nmd/bajanmd-exons.py:ONE EXON, WHEN THE CALLER CLICKED ONE" \
    "py/bio/cryptic/bajacrypt-finder.py:WHAT THIS DOES NOT TELL YOU" \
    "baja/bio/splicing/bajacryptfinder.js:THE CAVEAT IS PART OF THE ANSWER" \
    "py/bajacrypt-tdp-43-lib/bajacrypt_tdp_43/occupancy.py:Direction: higher occupancy means a LOWER threshold" \
    "py/bio/nmd/bajanmd-aso.py:Resolve the libraries from this file's own location first" \
    "py/bajanmd-lib/bajanmd/__init__.py:BajaNMD: what happens to a transcript when a cassette exon" \
    "py/bajanmd-lib/bajanmd/consequence.py:NMD consequence of every cassette-eligible exon of a gene" \
    "py/bajanmd-lib/bajanmd/design.py:Steric-block ASOs that push a cassette exon toward being skipped" \
    "py/bajanmd-lib/bajanmd/offtarget.py:Off-target screening for designed oligos"
  # Uniqueness / repeat gradient on a transcript track. All three or none: the catalogue
  # entry would otherwise open onto a loader that is not there, and the loader would
  # call a scorer that is not there.
  install_group "uniqueness / repeat gradient" \
    "baja/data/uniqueness-gradient.js:Uniqueness / repeat gradient laid over a transcript track" \
    "py/sequence/offtarget/uniqueness-gradient.py:Uniqueness / repeat gradient along a transcript" \
    "baja/ml/models-catalogue.js:title: 'Uniqueness / repeat gradient', badge: 'k-mer'" 
  # THE COMPOUND SEQUENCE LABEL SPANS TWO FILES, so they ship together or not at all.
  # oligo.js decides what a compound spells out and where; the renderer that draws it in
  # register with the beads, drawAlignedSeqLabel, lives on the graph in gene.js. Shipped
  # apart, a new oligo.js on an older gene.js finds no renderer, falls back to a CENTRED
  # pill, and the label stops sitting over the residues it describes -- which looks like a
  # drawing bug in the compound and is really a version skew. They were in two different
  # groups until this was noticed.
  install_group "compound sequence label (spans oligo.js, sirna.js, chem-draw.js and gene.js)" \
    "flexigraph/chem-draw.js:GENOMIC ORIENTATION" \
    "baja/bio/track-flexi.js:THE REFERENCE SEQUENCE UNDER ONE COMPOUND" \
    "baja/bio/track.js:The reference sequence under one compound" \
    "baja/chem/ui/pick-chem-part.js:SLOT -> MONOMER" \
    "baja/chem/ui/chem-part-press.js:SLOT -> MONOMER" \
    "flexigraph/oligo.js:THE TARGET GOES UNDER THE COMPOUND" \
    "flexigraph/sirna.js:Same geometry the duplex is drawn with" \
    "flexigraph/gene.js:CLEARANCE IS THIS FUNCTION'S ALONE"
  # Ask a question about the selected variants. All four or none: the menu entry is the
  # only way in, the panel needs the search module's record builder, and the python is
  # where the gene-versus-variant guard actually lives.
  install_group "ask about selected variants (AI)" \
    "py/bio/variants/variant-association.py:gene-level contamination" \
    "baja/data/variant-association.js:ASK A QUESTION ABOUT THE SELECTED VARIANTS" \
    "baja/lib/model-panel.js:OPTIONAL COLOUR CONTROLS" \
    "baja/data/variant-search.js:SEARCH THE VARIANTS ON THE OPEN TRACKS" \
    "flexigraph/gene.js:ASK ABOUT THE SELECTED VARIANTS"
  # Text search over the variants on the open tracks, with wildcards.
  # Both or neither: the menu entry is the only way in, and the module is the search.
  install_group "variant search (text, wildcards)" \
    "baja/data/variant-search.js:SEARCH THE VARIANTS ON THE OPEN TRACKS" \
    "baja/manchester/menu/variant-tools-finder.js:Search variants (text, wildcards)"
  # Newly added variants blink for a minute so they can be found before the view settles.
  # All three or none: the two loaders are the only callers and the module is the pulse.
  install_group "new variants pulse" \
    "baja/data/variant-pulse.js:PULSE THE VARIANTS THAT JUST ARRIVED" \
    "baja/data/variant-arrival.js:EVERY VARIANT THAT ARRIVES ON A TRACK PASSES THROUGH HERE" \
    "baja/bio/track-flexi.js:THE ONE PLACE EVERY ARRIVAL PASSES THROUGH" \
    "baja/bio/track.js:THE ONE PLACE EVERY ARRIVAL PASSES THROUGH"
  # A batch of newly loaded variants, told apart from the ones already on the track.
  # All three or none: load-variants.js makes the batch, variant-batch.js is what a batch
  # IS, and the layers menu is the only way to turn one off again.
  install_group "variant batches: shape by kind, colour by LOF" \
    "baja/data/variant-batch.js:TOLD APART FROM THE ONES ALREADY THERE" \
    "baja/data/load-variants.js:tell the new ones from the ones already there" \
    "baja/data/variant-from-prompt.js:tell what was just described from what was already there" \
    "baja/manchester/menu/track-layers-side-menu.js:— variants added —"
  # ALLELE-SELECTIVE ASO DESIGN, the whole chain. These five files were reaching the
  # server only through two one-off installers (install-allele-selective-tiling.py and
  # install-allele-indels.py), so whether the strategy works at all depended on whether
  # someone remembered to run them, and nothing said so when they had not. The symptom is
  # quiet and looks like a design problem rather than a deploy one: the dialog still
  # offers the strategy and still counts the mutations, because that count is worked out
  # in the browser, but the designer never receives cover_spans and returns ASOs that do
  # not sit over a mutation -- reference oligos, in other words.
  #
  # All five or none: track-design-menu.js sends cover_spans, design.py is what honours
  # them, design-scope-from-workbench.js is what rebuilds the mutant sequence they are
  # indexed against, and a mismatched pair is worse than an old pair that agrees.
  # The allele-selective annotation: which residue does the discriminating, recorded at
  # design time and drawn on the compound. All three or none -- the menu reads the field
  # track-design-menu writes and chem-draw draws it.
  install_group "allele-selective: mark the discriminating residue" \
    "baja/manchester/menu/track-design-menu.js:WHICH RESIDUES DO THE DISCRIMINATING" \
    "flexigraph/chem-draw.js:THE RESIDUE THAT DOES THE DISCRIMINATING" \
    "baja/manchester/menu/menu-for-single-aso.js:WHERE THE SELECTIVITY IS"
  install_group "allele-selective ASO design" \
    "py/ssaso/design.py:THE CALLER'S ORDER IS THE PRIORITY ORDER" \
    "baja/manchester/menu/track-design-menu.js:BACK FROM THE DESIGNED SEQUENCE TO THE TRACK" \
    "baja/manchester/menu/design-scope-from-workbench.js:HOW FAR THIS ALLELE IS FROM THE REFERENCE" \
    "baja/manchester/menu/aso-design-dialog.js:use_track_alleles" \
    "flexigraph/oligo.js:__seqDisp2"
  # Conserved domains and functional sites answer a click, like the motifs do.
  # All four or none: the layer registers the bars, mouse-over-highlight finds one from a
  # pixel, the panel is what opens, and the lookup is the only thing with prose in it.
  install_group "CDD domains: clickable, with a description" \
    "baja/bio/protein/cdd-domain-layer.js:CLICK TARGETS" \
    "baja/bio/protein/cdd-domain-panel.js:The description window for one CDD domain" \
    "py/bio/protein/domain-lookup.py:Describe one CDD domain or functional site" \
    "baja/manchester/menu/mouse-over-highlight.js:A CLICK ON A CONSERVED DOMAIN"
  # Linear motifs: every lane stays on the track, and every bar answers a click.
  # Both files or neither: the layer asks the TrackLayer to stack intervals that share a
  # span, and without that half the bars are dropped before they are ever drawn.
  install_group "linear motifs: lanes on the track, bars clickable" \
    "baja/bio/track-layer.js:allowStackedIntervals" \
    "baja/bio/protein/slim-motif-layer.js:EVERY LANE STAYS ON THE TRACK"
  install_group "Research panel" \
    "py/ion-lib/indication_store.py:def browse(" \
    "py/analytics/indication-browse.py:Reading the indication-market store" \
    "baja/research.js:baja-research" \
    "baja/home.js:data-door=\"research\""
  # Remove SNPs by phase: the remove-SNPs menu lists each phase on the track (or selection)
  # and deletes every SNP/indel of the one chosen.
  install_group "remove SNPs by phase" \
    "baja/manchester/menu/remove-snps-menu.js:REMOVE BY PHASE"
  # Ask: "goto c.778" goes to the base on each track it exists on, zoomed in to read it.
  # All three or none: the card offers choices the operation produces, and the operation
  # resolves c. positions with position() from track-regions.js.
  install_group "Ask: go to a position" \
    "baja/bio/track-regions.js:ONE POSITION FROM WHAT SOMEONE TYPES" \
    "baja/manchester/menu/editor-capabilities.js:name: 'go_to_position'" \
    "baja/manchester/menu/editor-command.js:ONE GO PER TRACK"
  # Ask: select / remove variants by phase. The search engine gains the field and the
  # operation docs tell the planner it exists; either alone leaves "phase 1" matching nothing.
  install_group "Ask: variants by phase" \
    "baja/data/variant-search.js:PHASE IS A NUMBER, NOT TEXT" \
    "baja/manchester/menu/editor-capabilities.js:is the variant's phase number"
  # Remove the top or bottom phase (the lollipops above or below the track line), from the
  # remove-SNPs menu and from the Ask box; and "zoom into the pathogenic variant", which
  # finds matching objects and offers a GO per match. editor-command.js draws that card.
  install_group "Ask: top/bottom phase, zoom to objects" \
    "baja/data/variant-search.js:WHICH SIDE OF THE TRACK THE LOLLIPOP IS DRAWN ON" \
    "baja/manchester/menu/remove-snps-menu.js:REMOVE THE TOP OR BOTTOM SIDE" \
    "baja/manchester/menu/editor-capabilities.js:name: 'zoom_to_objects'" \
    "baja/manchester/menu/editor-command.js:CHOICE_MAX"
  # Ask: "design asos" opens the ASO designer (track-design-menu.js -> aso-design-dialog.js,
  # both already deployed) instead of a tiling path that needs a selection first.
  install_group "Ask: design asos opens the ASO designer" \
    "baja/manchester/menu/editor-capabilities.js:OPENS THE ASO DESIGNER"
  # The Variant designer: variants ranked by divergence from the reference over a window,
  # with the compounds tiled on each and a GO. The panel and the three ways to open it.
  install_group "Variant designer" \
    "baja/manchester/menu/variant-designer.js:VARIANT DESIGNER -- every variant on the canvas" \
    "baja/manchester/menu/editor-capabilities.js:name: 'open_variant_designer'" \
    "baja/manchester/menu/snp-tools-mouse-menu.js:label: 'Variant designer'" \
    "baja/manchester/menu/edit-snps-menu.js:label: 'Variant designer'"
  # Bookmarks: "bookmark this site <name>" saves the view, "go to <name>" returns to it, and
  # a panel lists them. Both files or neither -- the operations are the only way in.
  install_group "Ask: bookmark this site" \
    "baja/lib/bookmarks.js:BOOKMARKS -- named places on the canvas" \
    "baja/manchester/menu/editor-capabilities.js:BOOKMARK THIS SITE"
  # Download a generated report as a PDF. Both files or neither: the button is in the viewer
  # and the prose rendering it calls is in the writer. The writer's table path changed too
  # (ASCII output, escaping fixed), which run-off-targets.js and snp-more-info.js also use.
  install_group "Report viewer: PDF download" \
    "baja/io/pdf-writer.js:ADVANCE WIDTHS PER 1000 UNITS" \
    "baja/lib/report-view.js:A report is usually written to be sent on"
  # "generate aso report" from the Ask box, and the allele-selectivity section the report
  # gains: compounds built on a variant allele, ordered by divergence from the reference.
  install_group "Ask: generate the design report" \
    "baja/manchester/menu/design-report.js:ORDERED BY DIVERGENCE FROM THE REFERENCE" \
    "baja/manchester/menu/editor-capabilities.js:name: 'generate_design_report'"
  # Tools > Track > Design: the whole design library plus a card per designer. editor.js
  # carries the cards, track-design-menu.js the 'assay' preset they open for primer probes.
  install_group "Tools > Track: Design" \
    "manchester/editor.js:DESIGN, reachable from Tools > Track" \
    "baja/manchester/menu/track-design-menu.js:ASSAY rather than a therapeutic modality"
  # Off-target screening from the Ask box, with an "unscreened" scope the screens did not
  # have. All three or none: the operation passes a scope the two tools must understand.
  # The off-target options panel. All three or none: the two run tools now ask it for
  # the reference, the scope and the edit distance instead of building their own.
  # "show me the off-target report" from the box. Both files, so the operation never
  # ships without the panel it opens.
  install_group "Ask: show the off-target report" \
    "baja/manchester/menu/editor-capabilities.js:name: 'show_offtarget_report'" \
    "baja/manchester/menu/selected-off-target-genes.js:THE OFF-TARGET GENES OF THE SELECTED COMPOUNDS"
  # One sequence label per place on a tiled design. Both files: track.js empties the list
  # at the top of each frame, oligo.js checks and fills it.
  # The arrows stand down once the compound is visible, and the sequence label comes back
  # at the same threshold. All three together: gene-draw without oligo would hide the
  # arrows while the labels stayed suppressed, losing both at once.
  # The target row under each compound shows only the column that does not pair.
  # An annotation whose name is just a nucleotide run draws no label.
  # The arrows hang from the top of the track and are translucent. Both renderers.
  install_group "compound arrows: top of the track, translucent" \
    "flexigraph/gene-draw.js:HUNG FROM THE TOP OF THE TRACK" \
    "flexigraph/gene-draw2.js:Hung from the top of the track"
  install_group "annotations: no label for a sequence name" \
    "flexigraph/annotation.js:A NAME THAT IS JUST A SEQUENCE IS NOT A LABEL"
  install_group "chemistry: target row is the mismatch only" \
    "flexigraph/chem-draw.js:ONLY THE COLUMN THAT DOES NOT PAIR"
  install_group "compound arrows: stand down when the compound is visible" \
    "flexigraph/gene-draw.js:AT A ZOOM WHERE THE COMPOUND ITSELF IS VISIBLE" \
    "flexigraph/gene-draw2.js:AT A ZOOM WHERE THE COMPOUND ITSELF IS VISIBLE" \
    "flexigraph/oligo.js:COMPOUND_VISIBLE_PX in flexigraph/gene-draw.js"
  install_group "sequence labels: one per place" \
    "flexigraph/oligo.js:ONE SEQUENCE LABEL PER PLACE" \
    "baja/bio/track.js:Same idea for the per-compound sequence labels"
  # Run screen actually starting, and saying so when it cannot.
  install_group "off-target run: start it, and report a failure" \
    "baja/manchester/menu/run-off-target-tool.js:START IT, AND SAY SO IF IT CANNOT START" \
    "baja/manchester/menu/run-off-target-tool-seed-seq.js:START IT, AND SAY SO IF IT CANNOT START"
  install_group "off-target options panel" \
    "baja/lib/canvas-overlay-panel.js:THE CANVAS OVERLAY PANEL" \
    "baja/manchester/menu/off-target-options.js:THE OFF-TARGET SCREEN" \
    "baja/manchester/menu/run-off-target-tool.js:THE OPTIONS, asked in the editor" \
    "baja/manchester/menu/run-off-target-tool-seed-seq.js:THE OPTIONS, asked in the editor"
  install_group "Ask: run off-target screen" \
    "baja/manchester/menu/editor-capabilities.js:name: 'run_offtarget_screen'" \
    "baja/manchester/menu/run-off-target-tool.js:SCOPE, which arrives two ways" \
    "baja/manchester/menu/run-off-target-tool-seed-seq.js:SCOPE, which arrives two ways"
  # More than one selected region on a track. All five or none: the track holds the extra
  # regions and draws them, gene.js clears them, the capability adds them and the planner
  # splits the request that asks for them. A track that can hold a second region while the
  # clear still only drops the first would leave a selection nobody can see.
  # Protein motifs from the Ask box, and limited to the selection when there is one. Both
  # or neither: the capability passes `within` and the layer is what honours it, so a new
  # capability against an old layer would quietly scan the whole protein instead.
  # The vertical half of the hit test, for both layers that use the registry idiom. All
  # four or none: the renderer records the rectangle, addInterval hands the interval back,
  # the two layers carry it, and the hit test reads it. An old renderer with a new hit test
  # records nothing, and every bar falls to the fallback path.
  # Comparing two tracks from the Ask box, over a named region if the request names one.
  # All three or none: the capability passes `ranges`, compare-track-sequences is what
  # honours them, and a new capability against the old module would compare whole tracks
  # and report a believable number for the wrong question.
  # compare-track-sequences.js has never been listed here before.
  # Put tracks together, and the mRNA-track group selector. The capability and the layout
  # module go together: the capability resolves which tracks, the module is what moves them.
  # The fly, across every backend table that names a species. All or none, deliberately:
  # a species known to the gene lookup and not to the off-target screen resolves for one
  # and vanishes for the other, which looks like a broken screen rather than a missing
  # name. Five of these files have never been listed here before.
  install_group "Drosophila is a species the backend knows" \
    "py/bio/karyotype.py:Drosophila melanogaster, UCSC dm6" \
    "py/bio/gene-locus.py:Drosophila melanogaster, UCSC dm6" \
    "py/bio/build-karyotype.py:Drosophila melanogaster. Its chromosomes are named" \
    "py/sequence/prompt-to-transcript.py:Drosophila keeps FlyBase ids rather than ENS" \
    "py/sequence/offtarget/uniqueness-gradient.py:\"fly\": [\"fly_cdna\"]" \
    "py/sequence/extract-entities.py:Ensembl serves the fly under this name today" \
    "py/sequence/extract-entities-file.py:Ensembl serves the fly under this name today" \
    "py/bio/genome-sequence.py:Listed so a fly request is answered with what is missing"
  install_group "Ask: put tracks together, lined up" \
    "baja/bio/put-tracks-together.js:WHICH WAY IS DOWN" \
    "baja/manchester/menu/editor-capabilities.js:MOVING TRACKS IS NOT MERGING THEM"
  # Proteins aligned on the backend, for the mRNA tracks as a group. All four or none: the
  # capability picks the tracks and routes protein work to the client module, which calls
  # the python aligner. A client half without the python half asks a script that is not
  # there, falls back to the browser every time, and nothing says why.
  # One region searched against a whole track, hits ranked. Both halves or neither: the
  # capability resolves the region and the two tracks, the client module carries the
  # target's left edge so hits come back in real coordinates, and the python script does
  # the search. A client half without the python half asks for a script that is not there.
  install_group "Ask: search one region against a whole track" \
    "baja/manchester/menu/editor-capabilities.js:SEARCHING IS NOT COMPARING, AND THE REFUSAL WAS RIGHT" \
    "baja/bio/search-region.js:DRAWN, NOT JUST LISTED" \
    "baja/bio/match-layer.js:ONE WAY TO DRAW A SET OF MATCHING REGIONS ON A TRACK" \
    "py/bio/search-region-in-track.py:TWO DIFFERENT MASKS, and neither is a base" \
    "py/bio/editor/plan.py:FINDING IS NOT COMPARING"
  # The similarity map: layers on both tracks. The capability, the client module and the
  # backend go together, and the backend is shared with the region search above, so both
  # groups name it. A client half against the old backend gets a minus-strand block's
  # query coordinates mirrored, which looks like a real position in the right track.
  # Taking layers off a track, and the shelf no longer answering a request to remove one.
  install_group "Ask: remove layers from a track" \
    "baja/manchester/menu/editor-capabilities.js:UNLOADING HAD NO OPERATION WHILE LOADING HAD ONE" \
    "baja/bio/remove-layers.js:WHAT IS REMOVED IS NAMED BEFORE IT GOES" \
    "baja/manchester/menu/editor-command.js:NOT FOR A REQUEST TO TAKE SOMETHING AWAY" \
    "py/bio/editor/plan.py:TAKING SOMETHING AWAY IS NOT BROWSING FOR IT"
  install_group "Ask: draw a map of the similar regions between two tracks" \
    "baja/manchester/menu/editor-capabilities.js:A MAP IS DRAWN, NOT REPORTED" \
    "baja/bio/similarity-map.js:A MAP OF WHERE TWO TRACKS ARE THE SAME, DRAWN ON BOTH OF THEM" \
    "baja/bio/match-layer.js:ONE WAY TO DRAW A SET OF MATCHING REGIONS ON A TRACK" \
    "py/bio/search-region-in-track.py:FOR A MAP, GAPS HAVE TO BE EXPENSIVE"
  install_group "Ask: compare the proteins between the mRNA tracks" \
    "baja/manchester/menu/editor-capabilities.js:THE mRNA TRACKS, WITHOUT BEING NAMED ONE BY ONE" \
    "baja/bio/protein/compare-proteins.js:COMPARE THE PROTEINS OF THESE TRACKS, ALIGNED ON THE BACKEND" \
    "py/bio/protein/align-proteins.py:A PROTEIN ALIGNMENT IS NOT A STRING COMPARISON" \
    "baja/bio/track-flexi.js:WORLD Y RUNS THE OPPOSITE WAY TO SCREEN Y"
  install_group "Ask: compare the sequences of two tracks" \
    "baja/manchester/menu/editor-capabilities.js:COMPARING IS NOT SELECTING" \
    "baja/manchester/menu/compare-track-sequences.js:A STRETCH OF EACH TRACK RATHER THAN ALL OF IT" \
    "py/bio/editor/plan.py:COMPARING IS NOT SELECTING"
  # Arrows between the matched blocks on two tracks: the renderer's third pass, the one
  # description of a matched region that hangs them, and the two tools that ask for them.
  # Comparing two proteins now draws where they are alike as well as reporting how much:
  # the aligner returns the blocks, the client puts them on the codons that encode them,
  # and match-layer draws and links them. The backend and the client go together -- an old
  # backend returns no blocks and the client draws nothing, silently.
  # "remove rnaseq layers from X" now also finds the unlabelled bigwig traces, by their
  # shape, and asks before taking anything it inferred or anything sweeping. The matcher,
  # the removal, the card and the confirmation all go together: an old confirm.js reports
  # no cancel, and an old capabilities file previews a different set than the one removed.
  # A layer deleted on a child track was mirrored straight back by syncFromParent on the
  # next redraw tick, so both the layer menu and the remove operation looked like they did
  # nothing. track.js remembers the delete; both removers have to tell it, so all three
  # files go together.
  # Two heads on every match arrow, the browser comparison drawing what it found, and
  # iterating over a track's exons as one operation. The renderer, the shared block finder
  # and the callers go together: an old renderer draws one head, and an old planner has no
  # rule pointing at the new operation.
  # The exon match is shown as a picture of the two tracks rather than a table, and the
  # fields it reads from the searcher are the ones the searcher actually sends: t0/t1 and
  # coverage do not exist, which put NaN-NaN and 0.0% on every row.
  # Two things that lost a request outright: a planner reply with anything after its JSON
  # took the whole plan down, and "add rna binding proteins to the spag9_mrna" was refused
  # for want of a selection it does not need.
  # A table asked for in one sentence is made, put in front of the user, and then filled.
  install_group "Create the table, centre it, then fill it in" \
    "baja/plate/ops/fill-table.js:A TABLE THAT IS NOT THERE YET IS MADE, CENTRED, AND THEN FILLED" \
    "baja/plate/menu/project-capabilities.js:CREATE a table of something"
  # Totalling the column you are standing under.
  install_group "Total the cells above this one" \
    "baja/plate/ops/sum-above.js:TOTAL THE CELLS ABOVE THIS ONE" \
    "baja/plate/menu/project-capabilities.js:THE COMMONEST THING ANYBODY DOES TO A COLUMN OF NUMBERS"
  # A total row asked for before its column is filled: the word, the formula, and an engine
  # that adds an unwritten cell as nothing. An old engine turns that total red.
  install_group "Total row written before the figures" \
    "baja/plate/ops/sum-above.js:A TOTAL ROW IS WRITTEN BEFORE THE FIGURES AS OFTEN AS AFTER THEM" \
    "baja/plate/menu/project-capabilities.js:A TOTAL ROW IS ASKED FOR AS A ROW" \
    "baja/plate/ops/frun-object.js:AN EMPTY CELL ADDS NOTHING, WHATEVER EMPTY LOOKS LIKE"
  # A table worked out from another table reads it with formulas. The operation sends the
  # source table's numbers, the python is what asks for formulas back, and the catalogue is
  # what tells the planner to say which table: any one of them old and the cells are values.
  install_group "A table worked out from another table reads it, with formulas" \
    "baja/plate/ops/fill-table.js:A TABLE WORKED OUT FROM ANOTHER TABLE READS IT, WITH FORMULAS" \
    "py/bio/project/table-fill.py:A TABLE WORKED OUT FROM ANOTHER TABLE IS THE ONE EXCEPTION" \
    "baja/plate/menu/project-capabilities.js:WORKED OUT FROM ANOTHER TABLE MEANS READING IT"
  # "=sum the cells above" is a request for a formula, not a formula. The field's router is
  # what lets it reach the command handler at all, and the handler calls the totalling
  # operation as it now stands, so the three go together.
  install_group "Words after an = become the formula they describe" \
    "baja/plate/menu/project-command.js:WORDS AFTER AN \"=\" ARE A REQUEST FOR A FORMULA, NOT A FORMULA" \
    "baja/plate/menu/is-sentence.js:AN \"=\" IN FRONT OF A SENTENCE DOES NOT MAKE IT A FORMULA" \
    "baja/plate/ops/sum-above.js:A TOTAL ROW IS WRITTEN BEFORE THE FIGURES AS OFTEN AS AFTER THEM"
  # The project card raises the same timed spinner the editor card does.
  install_group "The project card says an operation is running" \
    "baja/plate/menu/project-command.js:EVERY OPERATION THAT TAKES TIME SAYS SO, HERE AS IN THE EDITOR" \
    "baja/lib/working.js:ABOVE THE CARD THAT ASKED FOR THE WORK"
  # Enter on a red cell works its text out into a formula. The field decides to ask, the
  # card routes it, the operation checks and writes it, the python proposes it, and the
  # catalogue lets a plain sentence reach the same operation: an old copy of any one of
  # them and Enter writes the broken text back again.
  install_group "Enter on a red cell works out the formula it was meant to be" \
    "manchester/controls/navigation-panel-plates2.js:ENTER ON A RED CELL IS A REQUEST TO FIX IT, NOT TO WRITE IT AGAIN" \
    "baja/plate/menu/project-command.js:EVERYTHING ELSE IS WORKED OUT, AND SO IS A FORMULA THAT IS ALREADY RED" \
    "baja/plate/ops/formula-from-words.js:A FORMULA WORKED OUT FROM WORDS, OR FROM A FORMULA THAT DID NOT WORK" \
    "py/bio/project/formula-write.py:A CELL HOLDING WORDS AFTER AN \"=\" IS A DESCRIPTION OF A FORMULA" \
    "baja/plate/menu/project-capabilities.js:A FORMULA DESCRIBED RATHER THAN WRITTEN" \
    "baja/plate/ops/sum-above.js:A cell that was red for what it used to hold is not red for this"
  # The same repair when Enter is pressed on the cell itself, which is where it is usually
  # pressed. The track installs the listener; the card and both operations take the cell
  # by name, because the table moves the selection on before the repair runs.
  install_group "Enter pressed on a red cell itself repairs it" \
    "baja/plate/ops/repair-on-enter.js:ENTER ON A RED CELL, PRESSED ON THE CELL ITSELF" \
    "baja/plate/plate-track.js:ENTER ON A RED CELL ASKS FOR IT TO BE REPAIRED" \
    "baja/plate/menu/project-command.js:cell: o.cell || null, table: o.table || ''" \
    "baja/plate/ops/sum-above.js:A cell named by the caller is the cell, whatever is selected by now" \
    "baja/plate/ops/formula-from-words.js:A cell named by the caller is the cell, whatever is selected by now"
  # The row of round buttons beside a selected cell is one button and a named drop-down.
  # Both table classes hand their old buttons to the menu module, so all three go together:
  # a table class without the module has a button that opens nothing.
  install_group "The cell's buttons are one drop-down" \
    "baja/plate/menu/cell-menu.js:THE CELL'S ACTIONS, AS ONE DROP-DOWN INSTEAD OF A ROW OF DISCS" \
    "baja/plate/plate.js:ONE BUTTON AND A DROP-DOWN, NOT A ROW OF DISCS" \
    "baja/plate/plate-transparent.js:ONE BUTTON AND A DROP-DOWN, NOT A ROW OF DISCS"
  install_group "The cell's menu button has an orange glow" \
    "baja/plate/plate.js:AN ORANGE GLOW BEHIND THE CELL'S MENU BUTTON" \
    "baja/plate/plate-transparent.js:AN ORANGE GLOW BEHIND THE CELL'S MENU BUTTON"
  install_group "No row or column selection offered over several cells" \
    "baja/plate/menu/cell-menu.js:WITH SEVERAL CELLS SELECTED THERE IS NO \"THIS ROW\" OR \"THIS COLUMN\""
  install_group "Set data type offered on any selection, one cell included" \
    "baja/plate/menu/cell-menu.js:\"SET DATA TYPE\" IS ALWAYS HERE, FOR ONE CELL AS MUCH AS FOR A COLUMN"
  # "bookmark assumptions" frames the table instead of throwing in the console. The field
  # catches the formula engine's refusal and hands plain words to the card, the card sends
  # the verb straight to the operation, and the catalogue offers it to the planner.
  install_group "Bookmark a table by name, and say when a formula is refused" \
    "manchester/controls/navigation-panel-plates2.js:A FORMULA THAT IS NOT ONE IS SAID, AND SHORT COMMANDS GET A SECOND READING" \
    "baja/plate/menu/project-command.js:\"BOOKMARK ASSUMPTIONS\" NEEDS NO SEARCH AND NO CARD" \
    "baja/plate/ops/bookmark-tables.js:A BOOKMARK THAT FRAMES A TABLE, BY NAME" \
    "baja/plate/menu/project-capabilities.js:A VIEW KEPT BY NAME"
  # Formulas rewritten from cell addresses to tags. The operation, the table menu item that
  # runs it, and the catalogue entry that lets it be asked for in words.
  install_group "Formulas can be converted from addresses to tags" \
    "baja/plate/ops/formulas-to-tags.js:FORMULAS THAT NAME WHAT THEY READ, NOT WHERE IT IS" \
    "baja/plate/plate.js:FORMULAS BY TAG. Rewrites this table's formulas" \
    "baja/plate/menu/project-capabilities.js:WHAT A FORMULA READS, BY NAME"
  # The same conversion after every calculation. The track asks, the new module finds the
  # formulas that still hold an address, and the operation's auto mode keeps it quiet: an
  # old operation under the new module would announce and recalculate on every pass.
  install_group "Formulas are converted to tags at each calculation" \
    "baja/plate/ops/auto-tag-formulas.js:AT EACH CALCULATION: A FORMULA THAT CAN READ BY TAG, DOES" \
    "baja/plate/plate-track.js:AT EACH CALCULATION: A FORMULA THAT CAN READ BY TAG, DOES" \
    "baja/plate/ops/formulas-to-tags.js:The track also runs this by itself after each calculation"
  # "show this cell on the canvas" goes to the cell. The field finds the cells by their
  # tags and asks the track to frame them; a field without the track's method falls back
  # to framing the table, which is the complaint.
  install_group "Go to a reference zooms to the cell, not just its table" \
    "baja/plate/plate-track.js:ZOOM TO CELLS, NOT TO THE TABLE THEY ARE IN" \
    "manchester/controls/navigation-panel-plates2.js:TO THE CELL, NOT JUST TO ITS TABLE"
  # A zoom made on purpose is in the Back/Forward history at once. The bar has jump(), the
  # track calls it from every programmed zoom: a track calling a bar without it does
  # nothing, and a bar without the track's calls only hears of its own list.
  install_group "Zooming to a table or cell is in the navigation history" \
    "baja/plate/views/navigation-history.js:A JUMP IS A PLACE LEFT AND A PLACE REACHED, STRAIGHT AWAY" \
    "baja/plate/plate-track.js:THE CAMERA MOVED ON PURPOSE: tell the navigation bar"
  # Ctrl+S (Cmd+S) saves the document over its file and the browser's Save Page never opens.
  install_group "Ctrl+S saves the document, once, and says how it went" \
    "cpd/baja-analytics.js:ONE SAVE AT A TIME, AND IT SAYS HOW IT WENT"
  # "==formula" is "=formula" wherever a formula is shown, typed, stored or read, and the
  # automatic conversion to tags no longer writes a formula's text over a cell's number.
  # The conversion is what was storing the extra "=", so it goes with the places that
  # tolerate one.
  install_group "Two equals signs in front of a formula are one" \
    "manchester/controls/navigation-panel-plates2.js:ONE \"=\" IN FRONT OF A FORMULA, HOWEVER MANY WERE TYPED OR SHOWN" \
    "baja/plate/well.js:TWO EQUALS SIGNS IN FRONT OF A FORMULA ARE ONE" \
    "baja/plate/plate.js:EVERY \"=\" AT THE FRONT, NOT ONE" \
    "baja/plate/ops/formulas-to-tags.js:AND UNASKED, THE CELL KEEPS ITS VALUE"
  # Ask, at the top of the cell menu: values for the selected cells, or formulas when the
  # request starts with "=". The menu row opens the prompt, the prompt reaches the new
  # value-filling operation and its python or the formula service, and the catalogue offers
  # the value-filling to the planner. A menu row without the modules behind it opens nothing.
  install_group "Ask from a cell: fill in values, or write formulas with =" \
    "baja/plate/menu/cell-menu.js:ASK COMES FIRST" \
    "baja/plate/ops/cell-ask.js:ASK, FROM A CELL" \
    "baja/plate/ops/fill-selection.js:VALUES FOR THE CELLS THAT ARE SELECTED, FROM ONE SENTENCE" \
    "py/bio/project/cells-fill.py:THE CELLS ARE NAMED, AND ONLY THOSE ARE ANSWERED FOR" \
    "baja/plate/menu/project-capabilities.js:PUT SOMETHING SENSIBLE IN THESE"
  # Ask says what it is doing and how it ended. The panel module gains finish(); the Ask
  # module calls it. An Ask without the new panel would fall back to taking the panel down
  # silently, which is the complaint.
  install_group "Ask shows its progress and its outcome" \
    "baja/plate/ops/cell-ask.js:WHAT IS HAPPENING, WHILE IT HAPPENS, AND HOW IT ENDED" \
    "baja/lib/working.js:IT SAYS HOW IT ENDED, TOO"
  # Asked from a table's Ask button, "this table" is that table: its names, values and tags
  # go to the generator and the new table reads them by tag. The button leaves the table for
  # the request, the fill uses and clears it, the python is what is told about names and
  # tagged references, and the catalogue tells the planner to name a NEW table.
  install_group "Ask from a table derives a new table from its names, values and tags" \
    "baja/plate/ops/table-ask.js:And for THIS request only" \
    "baja/plate/ops/fill-table.js:AND THE TABLE THE REQUEST WAS MADE FROM" \
    "py/bio/project/table-fill.py:READ THE NAMES TO FIND WHAT THE REQUEST IS ABOUT" \
    "baja/plate/menu/project-capabilities.js:ASKED FROM A TABLE, \"THIS TABLE\" IS THAT TABLE"
  # "add a notes column that describes the formula on each row": the column is added and
  # every row is written about from what its formula reads on the canvas. The card sends
  # the sentence straight to the operation, the operation resolves the formulas and asks
  # the python in groups, and the catalogue offers it to the planner for other wordings.
  install_group "A notes column with a commentary on each row and its formula" \
    "baja/plate/ops/annotate-rows.js:A NOTES COLUMN, WRITTEN ROW BY ROW FROM WHAT THE CANVAS ACTUALLY HOLDS" \
    "py/bio/project/rows-annotate.py:THE CALLER HAS ALREADY READ THE FORMULAS" \
    "baja/plate/menu/project-command.js:GOES STRAIGHT THERE. The" \
    "baja/plate/menu/project-capabilities.js:A COLUMN OF COMMENTARY"
  # =min(table[1:1][4:6]) answered NaN and =max called min.
  install_group "min and max read the cells they are given" \
    "baja/plate/ops/frun-object.js:THE SMALLEST AND THE LARGEST OF A BLOCK OF CELLS" \
    "baja/plate/ops/frun-object.js:WHAT A BLOCK ARGUMENT RESOLVED TO IS IN"
  install_group "A maximized table shows all its columns when they fit" \
    "baja/plate/plate-track.js:AND NEVER WIDER THAN THE WINDOW WHEN IT COULD FIT"
  # A data type that shows the whole text, wrapped and sized to the cell. The factory draws
  # it, the library lists it, and generated notes are given it: a library offering a type the
  # factory does not have would set cells to a type that draws nothing.
  install_group "Wrapped text: a data type that shows the whole text" \
    "baja/plate/views/well-display-factory.js:WRAPPED TEXT: THE WHOLE TEXT, ALWAYS" \
    "baja/plate/views/well-type-library.js:T('WRAP_TEXT', 'Text', 'Wrapped text'" \
    "baja/plate/ops/annotate-rows.js:A NOTE IS SHOWN WHOLE"
  # A row header tags the cell beside it, not its whole row. The table decides the reach,
  # the cell saves it, the track hands the table its formulas, and the cell menu sets it: a
  # menu without the table's half would offer nothing, and the table without the cell's
  # half would forget what was set at the next save.
  install_group "Row headers: tag the next cell, not the whole row" \
    "baja/plate/plate.js:A ROW HEADER NAMES THE CELL BESIDE IT, NOT THE WHOLE ROW" \
    "baja/plate/well.js:HOW FAR A ROW HEADER'S TAG REACHES, when it was set on this header" \
    "baja/plate/plate-track.js:THE TRACK GOES WITH IT, so a table can see which of its row tags" \
    "baja/plate/menu/cell-menu.js:ON A ROW HEADER: HOW FAR ITS TAG REACHES"
  # "Remove tags" in the cell menu. The menu marks the cells, the table's headers pass
  # marked cells by, and the cell saves the mark: without the table's half the tags are
  # back at the next calculation.
  install_group "Cell menu: Remove tags, next to Delete" \
    "baja/plate/menu/cell-menu.js:\"REMOVE TAGS\", JUST ABOVE DELETE" \
    "baja/plate/plate.js:A CELL WHOSE TAGS WERE REMOVED TAKES NONE FROM ITS HEADERS" \
    "baja/plate/well.js:TAGS REMOVED BY HAND STAY REMOVED"
  # Arrows on the edges of a maximized window that lead to the table or chart in that
  # direction on the canvas.
  install_group "Maximized view: arrows to the neighbouring windows" \
    "baja/plate/plate-track.js:ARROWS TO THE NEIGHBOURING WINDOWS, WHILE ONE IS MAXIMIZED"
  # A question about a table is answered on the command card, and the card is laid out
  # for a phone. The card calls the answerer, which calls the python: a card without the
  # other two would show an error where the answer should be.
  install_group "Command card: answer questions about a table, and fit a phone" \
    "baja/plate/menu/project-command.js:A QUESTION IS ANSWERED, NOT MATCHED TO A MENU" \
    "baja/plate/ops/table-answer.js:A QUESTION ABOUT A TABLE IS ANSWERED, FROM THE CANVAS" \
    "py/bio/project/table-answer.py:A QUESTION IS NOT AN OPERATION"
  # A timeline of batches built from a table of steps. The command card routes to the
  # operation and the catalogue describes it; either without the operation has nothing to run.
  install_group "Timeline from a table: as many batches as fit in a period" \
    "baja/plate/ops/timeline-from-table.js:A TIMELINE OF BATCHES, BUILT FROM A TABLE OF STEPS" \
    "baja/plate/menu/project-capabilities.js:A TIMELINE BUILT FROM A TABLE OF STEPS" \
    "baja/plate/menu/project-command.js:AS MANY BATCHES AS I CAN IN 12 MONTHS"
  # A dialog's own presses and releases no longer reach the canvas while it is on screen.
  install_group "Dialogs: Cancel and the other buttons do not reach the canvas" \
    "baja/lib/modal-shield.js:WHAT HAPPENS INSIDE THE PANEL STAYS INSIDE IT" \
    "baja/lib/prompt-text.js:HELD FROM THE MOMENT IT IS ON SCREEN" \
    "baja/plate/menu/project-command.js:HELD FROM THE MOMENT IT IS ON SCREEN"
  # Paralogs: the lookup, the screen every row loads from, and the operation that joins
  # them. All three go together -- an old capabilities file has no way to reach either.
  # Where a gene is conserved, built from Ensembl's own pairwise alignments. The lookup
  # needs the homologs module's species restriction and its sequence= switch, so those
  # two go together, and the screen needs the button that reaches the map.
  # Asked for in a sentence, shown as a protein map with the source transcript's exons
  # and the track's missense variants on it, and with a panel while it runs.
  # The same answer on the track, for a selected region, measured against the rest of the
  # protein, from one lookup shared with the map.
  install_group "Conservation drawn on the track, for the region you selected" \
    "baja/bio/conservation-layer.js:CONSERVATION, ON THE TRACK, IN THE TRACK" \
    "baja/manchester/menu/editor-capabilities.js:THE ANSWER FOR THIS REGION, WHERE THE REGION IS" \
    "baja/manchester/menu/editor-capabilities.js:LOOKED UP ONCE PER GENE"
  install_group "Conservation map: its own operation, labelled, with exons and variants" \
    "baja/manchester/menu/editor-capabilities.js:ONE TRACK, MANY SPECIES" \
    "baja/manchester/menu/editor-capabilities.js:THE VARIANTS ON THE TRACK, CARRIED ONTO THE PROTEIN" \
    "baja/bio/conservation-map.js:IT IS A PROTEIN MAP, AND IT SAYS SO" \
    "py/bio/editor/plan.py:CONSERVATION ACROSS SPECIES IS conservation_map"
  # Going somewhere by name, and pulling back from where you are. Both are refusals the
  # catalogue produced for requests the editor could already answer, so the words and the
  # operations go together: an old capabilities file cannot read a named region, and an old
  # track-regions cannot tell it one was asked for.
  install_group "Go to a named region; zoom in and out from where you are" \
    "baja/bio/track-regions.js:A NAMED REGION IS A PLACE TOO" \
    "baja/manchester/menu/editor-capabilities.js:A NAMED REGION IS A STRETCH, SO IT IS FRAMED, NOT POINTED AT" \
    "baja/manchester/menu/editor-capabilities.js:A NAMED REGION IS NOT A FAILED POSITION" \
    "baja/manchester/menu/editor-capabilities.js:\"ZOOM OUT\" IS NOT \"FIT\""
  # A model asked for with several tracks open is a choice, and a model that cannot be
  # placed at all is still a request for that model.
  install_group "BajaSplice offers a track, or the shelf it lives on" \
    "baja/manchester/menu/editor-capabilities.js:A MODEL WITH SEVERAL TRACKS OPEN IS A CHOICE, NOT A REFUSAL" \
    "baja/manchester/menu/editor-capabilities.js:THE SHELF OF MODELS, as the answer when one of them cannot be placed" \
    "baja/manchester/menu/editor-capabilities.js:WHAT TO OFFER WHEN IT CANNOT RUN" \
    "baja/manchester/menu/editor-command.js:A REFUSAL WITH A WAY FORWARD"
  # The design reading rooms are called what they are.
  install_group "Design tools, not the Institute for GeneTx Design" \
    "baja/lib/institute-rna-design.js:serif;\">Design tools</div>" \
    "baja/lib/library-of-libraries.js:serif;\">Design tools</div>"
  # The exon number stays on the exon; what the exon has to say is drawn clear of it, and
  # PSI now says how stably each exon splices. The two go together -- the label is placed
  # against the disc's reach, so shipping one without the other puts them back on top of
  # each other.
  install_group "Exon stability on the exon, clear of its number" \
    "baja/bio/track-layer.js:HOW STABLY EACH EXON SPLICES, said on the exon itself" \
    "flexigraph/gene-draw.js:ON THE EXON, WHICH IS WHERE IT IS READ" \
    "flexigraph/gene-draw.js:FALLS BACK TO A COLOR, NOT TO ITSELF"
  # A plan the server could not make used to be the end of the ask box. The planner's own
  # context and the client's fallback are one change: either alone leaves the dead end.
  install_group "A failed plan offers what the editor has" \
    "py/bio/editor/plan.py:WHAT THE EDITOR IS, said plainly, because a planner that does not know" \
    "baja/manchester/menu/editor-capabilities.js:WHAT THE EDITOR ITSELF THINKS A REQUEST IS ABOUT" \
    "baja/manchester/menu/editor-command.js:A PLAN THAT COULD NOT BE MADE IS NOT THE END OF THE ASK BOX"
  # The scored rows can fail to number the arcs against the exons, and the report then had
  # nothing to show while the arcs sat over those exons on screen.
  install_group "Exon stability off the arcs when the scored rows are missing" \
    "baja/bio/splicing/exon-stability.js:HOW STABLY EACH EXON SPLICES, FROM WHATEVER THE PSI LAYER ACTUALLY HAS" \
    "baja/bio/match-regions.js:Which reading this is -- the scored rows, or the weaker one" \
    "baja/bio/compare-view.js:WHICH READING IT IS. Taken off the arcs by position"
  # Pressing GO on anything slow gave a closed card and a silent canvas, and the stability
  # row told the user to go and run PSI instead of running it.
  install_group "The spinner is not opt-in, and PSI runs itself" \
    "baja/manchester/menu/editor-command.js:EVERY OPERATION THAT TAKES TIME SAYS SO, WITHOUT BEING ASKED TO" \
    "baja/bio/match-regions.js:AND RUN IT IF IT HAS NOT BEEN RUN" \
    "baja/manchester/menu/editor-capabilities.js:RUN WHAT THE PICTURE NEEDS RATHER THAN ASKING FOR IT" \
    "baja/bio/compare-view.js:WHAT IS ON SCREEN DECIDES WHAT THE LINE SAYS"
  # Candidate arcs and PSI arcs were the same colours on one track.
  install_group "Candidate acceptor arcs are grey" \
    "baja/bio/splicing/acceptor-candidates-view.js:GREY, BECAUSE THESE ARCS ARE NOT MEASUREMENTS"

  # Exon details came out of the host's text-editor sheet, and two menus measured the
  # exon's length differently.
  install_group "Exon details in the standard window" \
    "baja/bio/exon-details.js:WHAT THIS EXON IS, in the editor" \
    "baja/manchester/menu/menu-factory.js:one measurement of an exon length" \
    "baja/manchester/menu/phylon-menu.js:Both now ask baja/bio/exon-details.js"

  # Pasting an image started the OCR reader with no way to say no.
  install_group "Pasting an image does not run OCR" \
    "manchester/editor.js:PASTING AN IMAGE NO LONGER RUNS OCR"

  # The Compounds card is gone from the Design shelf.
  install_group "Design shelf without the Compounds card" \
    "baja/manchester/menu/track-design-menu.js:NO CALLER IN THIS MENU ANY MORE"

  # A ranked acceptor is half a splice event; clicking the arc shows the exon, the message
  # and the protein it would make. The site-model fetch moves to one place with it.
  install_group "What a candidate acceptor would make" \
    "baja/bio/splicing/alternative-exon.js:WHAT WOULD THIS SITE ACTUALLY MAKE" \
    "baja/bio/splicing/alternative-peptide-view.js:THE EXON, THE MESSAGE AND THE PROTEIN IT WOULD MAKE" \
    "baja/bio/splicing/sites-profile.js:FETCHED ONCE AND THE SAME WAY EVERY TIME" \
    "baja/bio/splicing/acceptor-candidates-view.js:CLICKING AN ARC ASKS WHAT IT WOULD MAKE" \
    "baja/bio/splicing/acceptor-candidates.js:is baja/bio/splicing/sites-profile.js" \
    "baja/bio/splicing/cryptic-exon-candidates.js:THE FIRST ARGUMENT IS AN EngineMonitor, NOT A PLACEHOLDER"

  # Ask the literature what is in a selected stretch, and draw only what can be found in
  # the sequence.
  install_group "The knowledge layer" \
    "baja/bio/knowledge/selection-json.js:WHAT IS IN THIS STRETCH, AS DATA" \
    "baja/bio/knowledge/place-by-sequence.js:NOTHING IS DRAWN THAT CANNOT BE FOUND IN THE SEQUENCE" \
    "baja/bio/knowledge/knowledge-layer.js:WHAT THE LITERATURE PUTS IN THIS STRETCH, DRAWN ON IT" \
    "baja/bio/knowledge/region-knowledge.js:ASK WHAT IS KNOWN TO BE IN THIS STRETCH" \
    "py/bio/knowledge/region-knowledge.py:WHY THE SEQUENCE IS NOT SENT" \
    "baja/manchester/menu/editor-capabilities.js:WHAT IS PUBLISHED TO BE IN THIS STRETCH" \
    "py/bio/editor/plan.py:8d. WHAT IS *KNOWN* ABOUT A STRETCH"

  # An empty getExons() read as a track with no exons at all, in twenty-one places.
  install_group "An empty getExons is not the same as no getExons" \
    "lib/core.js:WITHOUT THE TRAP THAT HAS NOW COST TWO FEATURES" \
    "baja/bio/splicing/cryptic-exon-candidates.js:const exons = exonsOfTrack(t)" \
    "baja/bio/orfs/exon-removal-impact.js:const allExons = exonsOfTrack(track);" \
    "baja/bio/splicing/splicing-profile.js:const ex = exonsOfTrack(track)" \
    "baja/bio/splicing/ag-scan.js:const exons = exonsOfTrack(track)" \
    "baja/bio/coords/cds-coords.js:let exons = exonsOfTrack(track)" \
    "baja/bio/orfs/make-mrna.js:const exons = exonsOfTrack(t);" \
    "baja/bio/track-strand.js:exonsOfTrack(track)" \
    "baja/bio/track-coords.js:The shared one: an empty getExons" \
    "baja/bio/splicing/cis-attribution.js:exonsOfTrack(track)" \
    "baja/bio/splicing/strand-orientation.js:exonsOfTrack(t)" \
    "baja/bio/rna/rna-dynamic-range.js:ex = exonsOfTrack(track);" \
    "baja/data/prompt-action.js:const exons = exonsOfTrack(track);" \
    "baja/data/alt-contig-map.js:exonsOfTrack(track)" \
    "baja/data/load-variants.js:exonsOfTrack(track)" \
    "baja/data/bed-hits.js:exonsOfTrack(track).slice()" \
    "baja/data/ip.js:exonsOfTrack(track).slice()" \
    "baja/data/patents.js:exonsOfTrack(track).slice()" \
    "baja/io/aso-report-pdf.js:exonsOfTrack(t)" \
    "baja/manchester/menu/variant-impact.js:exonsOfTrack(track)" \
    "baja/manchester/menu/compare-tracks.js:exonsOfTrack(t)" \
    "baja/manchester/menu/comparative-tools.js:exonsOfTrack(tA)"

  # The minus-strand branch was unreachable, and its motifs were the plain reverse rather
  # than the reverse complement.
  install_group "Cryptic exon finders read the strand they are given" \
    "py/splicing/cryptic-exon-finder.py:WHICH MOTIFS, AND WHETHER THE MINUS BRANCH IS REACHABLE AT ALL" \
    "py/splicing/cryptic-exon-finder-mm9.py:THE SAME TWO BUGS AS THE HUMAN SCRIPT, mirrored" \
    "baja/bio/splicing/cryptic-exon-finder.js:ONE LITERAL WHERE THERE IS A FAMILY" \
    "baja/ml/models-catalogue.js:THE THRESHOLD IS THE EXPERIMENT"

  # The cryptic exon finder could only be reached by right-clicking an exon, so the models
  # catalogue listed every splicing model but that one.
  install_group "Cryptic exons in the models catalogue" \
    "baja/bio/splicing/cryptic-exon-finder.js:THE PHYLON CRYPTIC EXON FINDER, in one place" \
    "baja/bio/splicing/exon-ai-models.js:The finder itself is baja/bio/splicing/cryptic-exon-finder.js" \
    "baja/ml/models-catalogue.js:THE SELECTED STRETCH, OR WHAT IS ON SCREEN" \
    "baja/bio/splicing/cryptic-exon-finder.js:A REFUSAL HAS TO BE SEEN" \
    "py/splicing/cryptic-exon-finder.py:Generate exon-like candidates using canonical splice motifs" \
    "py/splicing/cryptic-exon-finder-mm9.py:UPDATED FOR mm9"
  # The layer names under the name tab were drawn on every track at once.
  install_group "The layer list shows on the selected track only" \
    "baja/bio/track.js:ONLY ON THE SELECTED TRACK"

  # The tab carried species, locus, size and description on every track at once.
  install_group "An unselected track tab says only its name" \
    "baja/bio/track.js:THE NAME ALONE WHEN THE TRACK IS NOT SELECTED"
  # The plan refused a request that named no track, listing the very tracks it could have
  # offered.
  install_group "The plan offers its pairs instead of refusing" \
    "baja/manchester/menu/editor-capabilities.js:THREE TRACKS OPEN IS NOT TOO LITTLE INFORMATION" \
    "py/bio/editor/plan.py:FILL BOTH whenever the request names two tracks"
  # Which exons of a target to lose, and which cryptic exons to induce in its introns, so
  # that what it translates reproduces the source's protein.
  install_group "The exon plan search and the pieces it shares" \
    "baja/bio/splicing/exon-plan-search.js:edit by edit, for a transcript to make another protein" \
    "baja/bio/splicing/exon-plan-view.js:THE PLAN, DRAWN ON THE TRANSCRIPT IT EDITS" \
    "baja/manchester/menu/editor-capabilities.js:THE QUESTION AFTER" \
    "py/bio/editor/plan.py:8c. MAKING ONE TRANSCRIPT TRANSLATE LIKE ANOTHER IS A PLAN" \
    "baja/bio/splicing/cryptic-exon-candidates.js:EXONS THE TRANSCRIPT COULD USE BUT DOES NOT" \
    "baja/bio/splicing/strand-orientation.js:WHICH STRAND DOES A MINUS-STRAND TRACK" \
    "baja/bio/protein/align-local.js:ONE LOCAL ALIGNER, USED BY EVERYTHING THAT NEEDS ONE" \
    "baja/bio/protein/peptide-of.js:THE PEPTIDE A TRACK ACTUALLY MAKES" \
    "baja/bio/protein/compare-proteins.js:ONE TRANSLATION OF A TRACK, shared with the exon plan search" \
    "baja/bio/orfs/exon-removal-impact.js:a caller editing SEVERAL exons at once" \
    "baja/manchester/menu/compare-track-sequences.js:THE ALIGNER LIVES IN ONE PLACE" \
    "baja/bio/splicing/splicing-profile.js:shared with the" 
  # "compare peptides between track 1 and 3" reached nothing: the catalogue never said
  # peptide, and a track could only be named, never pointed at by position.
  install_group "Peptides by name, and tracks by position" \
    "baja/manchester/menu/editor-capabilities.js:A TRACK IS ALSO WHERE IT IS ON THE CANVAS" \
    "py/bio/editor/plan.py:8b. A TRACK CAN BE NAMED BY WHERE IT IS"
  # A stability figure whose label touched the one before it was dropped in silence, which
  # in that row reads as an exon nothing was measured for.
  install_group "Crowded stability figures stagger instead of vanishing" \
    "baja/bio/compare-view.js:CROWDED IS NOT MISSING"
  # The wait panel said where the work was happening rather than what was running.
  install_group "The wait panel names the model, not the server" \
    "lib/core.js:described where the work was happening, which is"
  # The comparison ran behind a modal panel for a minute and then drew everything at once.
  install_group "The comparison window opens first and fills in" \
    "baja/bio/compare-view.js:THE WINDOW OPENS WHEN THE WORK STARTS, NOT WHEN IT ENDS" \
    "baja/bio/match-regions.js:THE PICTURE OPENS NOW AND FILLS IN"
  # splicing-profile resolved as soon as the run was STARTED, so the exon comparison read
  # the track before the model had finished and reported that PSI had never been run.
  install_group "A preset PSI run is the promise, not the start of one" \
    "baja/bio/splicing/splicing-profile.js:A CALLER THAT WAITED GOT ITS ANSWER BEFORE THE MODEL HAD RUN"
  # The panel destroyed whatever was up before it, so an operation that ran another one
  # lost its own panel partway through and reported the rest into a detached node.
  install_group "A nested panel does not end the one under it" \
    "baja/lib/working.js:A NESTED PANEL DOES NOT END THE ONE UNDER IT" \
    "baja/bio/match-regions.js:WHAT CAME BACK, BEFORE THE PICTURE REPLACES IT" \
    "baja/bio/match-regions.js:THE TRACK BEHIND THE PICTURE CARRIES THE SAME FIGURES"
  # The report announced "PSI ran but matched no arcs to the annotated exons" for runs that
  # were refused outright, and the lower lane carried figures only where a match landed.
  install_group "A figure on every exon, and the real reason when there is none" \
    "baja/bio/compare-view.js:EACH TRACK SCORES ITS OWN EXONS, NOT THE MATCHED ONES" \
    "baja/bio/match-regions.js:EVERY EXON OF THAT TRACK, at its own coordinates" \
    "baja/bio/match-regions.js:WHAT THE RUN SAID, KEPT" \
    "baja/bio/splicing/exon-stability.js:AN EMPTY ANSWER SAYS WHY IT IS EMPTY"
  # Reported three times as giving no feedback at all: every earlier version of the
  # spinner had to load, or claim a singleton, or win a race, before it could appear.
  install_group "GO says what it is doing with nothing to load first" \
    "baja/manchester/menu/editor-command.js:NOTHING TO LOAD, NOTHING TO RACE: THE STRIP IS BUILT HERE"
  # A long comparison said nothing until it finished, and the exon labels were dark type
  # on a dark lane wherever the bar was narrower than the label.
  install_group "The comparison says it is running, and its labels can be read" \
    "baja/manchester/menu/editor-capabilities.js:SAYS THAT IT IS RUNNING. Comparing three tracks" \
    "baja/bio/protein/compare-proteins.js:SAYS WHERE IT HAS GOT TO" \
    "baja/bio/compare-view.js:LIGHT TYPE WITH A DARK OUTLINE, not dark type on the bar"
  # The comparison says which exons correspond; stability says whether they are reliably
  # in the message at all. Carried and drawn: the model and the view ship together.
  install_group "Exon stability in the comparison picture" \
    "baja/bio/match-regions.js:HOW STABLY EACH EXON SPLICES, CARRIED INTO THE PICTURE" \
    "baja/bio/compare-view.js:HOW STABLY EACH EXON SPLICES, beside the exon it belongs to"
  # A 571 kb gene track was refused by the searcher and the refusal was reported as "no
  # match". The limit goes and the caller stops turning errors into negative results: both
  # halves, or one of them still lies about the other.
  install_group "Search a long track instead of refusing it" \
    "py/bio/search-region-in-track.py:NO LIMIT ON HOW MUCH TARGET THERE IS" \
    "py/bio/search-region-in-track.py:SEEDS FIRST, THE WHOLE THING IF THEY FIND NOTHING" \
    "py/bio/search-region-in-track.py:A FAST PATH THAT IS NOT CONVINCING IS WORSE THAN NO FAST PATH" \
    "baja/bio/match-regions.js:A FAILURE IS NOT A NEGATIVE RESULT"
  # Two open tracks were handled and three were not.
  install_group "Compare across every open track" \
    "baja/manchester/menu/editor-capabilities.js:THREE OPEN TRACKS ARE NOT FEWER THAN TWO"
  # A selection over an exon meant dragging it by hand.
  install_group "Select exon sequence, from the exon menu" \
    "baja/manchester/menu/menu-factory.js:SEQUENCE, which is what half the other"
  # The facility existed and the ask box could not reach it, so the planner said the editor
  # does not do this at all. The operation and the planner's context go together.
  install_group "Place a variant named in the request" \
    "baja/manchester/menu/editor-capabilities.js:PLACE A NAMED VARIANT ON THE TRACK" \
    "py/bio/editor/plan.py:SAY WHAT IT CAN DO, NOT ONLY WHAT IT CANNOT"
  # The editor carries out its own advertised phrase when the planner cannot. The matcher
  # and the card that uses it ship together.
  install_group "Load the pathogenic variants without asking anything" \
    "baja/manchester/menu/editor-capabilities.js:THE ONE REQUEST THE EDITOR ADVERTISES, PLANNED WITHOUT ASKING ANYTHING" \
    "baja/manchester/menu/editor-capabilities.js:SINGULAR AND PLURAL ARE THE SAME WORD" \
    "baja/manchester/menu/editor-capabilities.js:AND THE OPPOSITE OPERATION IS NOT THE ANSWER" \
    "baja/manchester/menu/editor-command.js:THE EDITOR PLANS ITS OWN ADVERTISED REQUEST"
  # The gene-level coupling number has no exon in it. This asks the same question per exon,
  # from the skip isoform. Two new modules and the operation that drives them: all or none,
  # or the operation calls something that is not there.
  install_group "What skipping each exon does to the protein" \
    "baja/bio/orfs/exon-consequence-map.js:WHAT SKIPPING EACH EXON WOULD DO TO THE PROTEIN" \
    "baja/bio/orfs/exon-consequence-screen.js:WHAT EACH EXON IS WORTH TO THE PROTEIN, AS A SCREEN" \
    "baja/manchester/menu/editor-capabilities.js:WHAT EACH EXON IS WORTH TO THE PROTEIN. The coupling readout"
  # Going to one region was an operation; going to all of them in turn was not. The module
  # is new, so it ships with the capability that drives it or the operation calls nothing.
  install_group "Step through every exon in turn" \
    "baja/bio/region-tour.js:frame each one in turn, hold it long enough to read" \
    "baja/manchester/menu/editor-capabilities.js:SHOW ME EACH EXON. Going to one region is an operation"
  # Which track exon 12 is on is the user's call, so each one that has it gets a Go.
  install_group "A named region is offered on every track that has one" \
    "baja/manchester/menu/editor-capabilities.js:A NAMED REGION GETS ONE GO PER TRACK, LIKE EVERY OTHER PLACE"
  # The panel that reports slow work was drawn under the card that asked for it.
  install_group "The working panel is drawn above the card that asked for the work" \
    "baja/lib/working.js:ABOVE THE CARD THAT ASKED FOR THE WORK"
  install_group "A panel while something slow is running" \
    "baja/lib/working.js:SOMETHING IS HAPPENING, AND HERE IS WHAT" \
    "baja/manchester/menu/editor-capabilities.js:A FORTY-SECOND WAIT NEEDS A PANEL" \
    "baja/bio/match-regions.js:COUNTED OUT LOUD"
  install_group "A conservation map across every species at once" \
    "py/bio/homolog-conservation.py:NOTHING IS ALIGNED HERE" \
    "py/bio/homologs.py:sequence=protein brings back both rows" \
    "baja/bio/conservation-map.js:WHERE A GENE IS CONSERVED, ACROSS EVERY SPECIES AT ONCE" \
    "baja/bio/homologs-screen.js:WHERE, NOT JUST HOW MUCH"
  install_group "The homologs of a track, as a screen you load from" \
    "py/bio/homologs.py:PARALOGS AND ORTHOLOGS ARE ONE LOOKUP" \
    "py/bio/homologs.py:ASKED FOR THE SPECIES THIS EDITOR CAN OPEN" \
    "baja/bio/homologs-screen.js:THE HOMOLOGS OF A TRACK, AS A SCREEN YOU LOAD FROM" \
    "baja/manchester/menu/editor-capabilities.js:PARALOGS AND ORTHOLOGS ARE ONE OPERATION" \
    "py/bio/editor/plan.py:A HOMOLOG IS A LOOKUP, NOT A GAP IN THE CATALOGUE"
  install_group "A planner answer is read however it arrives; RBPs on a named track" \
    "py/bio/editor/plan.py:The first JSON object in a reply, whatever follows it" \
    "baja/manchester/menu/editor-capabilities.js:A SELECTION IS A SCOPE, NOT A PRECONDITION"
  install_group "Track comparisons are shown as a picture" \
    "baja/bio/compare-view.js:A FULL WINDOW, NOT A POPUP" \
    "baja/bio/compare-view.js:IT LEAVES AS A FILE" \
    "baja/bio/match-regions.js:THE FIELDS THE SEARCHER ACTUALLY RETURNS"
  install_group "Two-headed arrows, and every exon matched in one step" \
    "baja/bio/track-layer.js:in CANVAS PIXELS, which" \
    "baja/bio/align-blocks.js:THE BLOCKS AN ALIGNMENT IS MADE OF" \
    "baja/bio/match-regions.js:EXONS ARE ONE KIND OF REGION, NOT THE ONLY ONE" \
    "baja/manchester/menu/compare-track-sequences.js:WHERE A UNIT OF THE COMPARED SEQUENCE SITS ON THE TRACK" \
    "baja/manchester/menu/editor-capabilities.js:ITERATING IS AN OPERATION, NOT A REASON TO REFUSE" \
    "py/bio/editor/plan.py:EVERY ONE OF THEM IS ONE STEP, NOT A REFUSAL"
  install_group "A layer deleted on a child track stays deleted" \
    "baja/bio/track.js:A LAYER DELETED ON A CHILD TRACK STAYS DELETED" \
    "baja/bio/remove-layers.js:A CHILD TRACK MIRRORS ITS PARENT" \
    "baja/manchester/menu/track-layer-popup.js:A CHILD TRACK MIRRORS ITS PARENT"
  # Filled polygons are asked about first and the rest of what is known about a layer is
  # reported beside it, and a removal with no track named now acts on every track that has
  # one instead of refusing. The matcher and the capability go together: the capability
  # calls evidence() and resolves the tracks through the matcher.
  install_group "Remove rnaseq: filled polygons first, across every track" \
    "baja/bio/layer-match.js:FILLED POLYGONS FIRST" \
    "baja/bio/remove-layers.js:WHY THIS ONE LOOKS LIKE RNA-SEQ, on the row itself" \
    "baja/manchester/menu/editor-capabilities.js:WHICH TRACKS A REMOVAL ACTS ON"
  install_group "Remove rnaseq layers: found by shape, asked about first" \
    "baja/bio/layer-match.js:the last resort is WHAT THE LAYER IS DRAWN AS" \
    "baja/bio/remove-layers.js:ASKED FIRST WHEN THE MATCH IS A GUESS" \
    "baja/lib/confirm.js:A CANCEL THAT CAN BE HEARD" \
    "baja/manchester/menu/editor-capabilities.js:ONE DESCRIPTION OF WHICH LAYERS A REQUEST MEANS"
  install_group "Ask: compare the proteins, and draw where they are alike" \
    "py/bio/protein/align-proteins.py:THE BLOCKS THE ALIGNMENT IS MADE OF" \
    "baja/bio/protein/compare-proteins.js:THE ANSWER IS ALSO DRAWN" \
    "baja/bio/match-layer.js:LINK TWO DRAWN SETS TOGETHER, block n to block n"
  install_group "Matched blocks are linked by arrows" \
    "baja/bio/track-layer.js:THIRD PASS: ARROWS TO THE MATCHING BLOCK ON ANOTHER TRACK" \
    "baja/bio/match-layer.js:LINK TWO DRAWN SETS TOGETHER, block n to block n" \
    "baja/bio/similarity-map.js:The arrows, hung on one of the two layers so each pair is drawn once" \
    "baja/bio/search-region.js:An arrow from the region searched with to each place it was found"
  # What is on each track reaches the planner, so a layer can be named the way the user sees
  # it, and what was removed is named with its kind.
  install_group "The planner is told which layers each track carries" \
    "baja/manchester/menu/editor-command.js:name is what the user points at and the kind is what they mean" \
    "baja/bio/remove-layers.js:WITH THEIR KINDS. A list of names is not enough to retry with"
  # Deleting a layer from its popup menu: it did nothing at all when the track's layers had
  # been rebuilt underneath the confirmation, and nothing at all when no graph was stashed.
  install_group "Delete layer on the popup menu actually deletes it" \
    "baja/manchester/menu/track-layer-popup.js:DELETE BY WHAT THE LAYER IS, NOT BY THE OBJECT WE OPENED ON"
  install_group "Layer bars are hit where they were painted" \
    "baja/bio/track-layer.js:WHERE THIS BAR ACTUALLY LANDED" \
    "baja/manchester/menu/mouse-over-highlight.js:THE TEST IS AGAINST THE RECTANGLE THAT WAS PAINTED" \
    "baja/bio/protein/slim-motif-layer.js:The interval itself travels with the record" \
    "baja/bio/protein/cdd-domain-layer.js:painted rectangle on the interval"
  install_group "Ask: load protein motifs, within the selection" \
    "baja/manchester/menu/editor-capabilities.js:PROTEIN MOTIFS ARE A LAYER THE EDITOR ALREADY DRAWS" \
    "baja/bio/protein/slim-motif-layer.js:WITHIN THE SELECTION, WHEN ONE WAS ASKED FOR"
  # PSI THAT MUST NOT BE BELIEVED. SMN2 exon 7 was being drawn as "96% constitutive"
  # on an ASO target. The model was not wrong: cassette.tsv labels that exon 0.84 and
  # the truth is about 0.10, because SMN1 is 99.9% identical and short reads do not
  # separate the two, so the label is a blend and PSINet reproduced it. No retraining
  # changes that, so the editor now LOOKS THE EXON UP and declines to state a PSI for
  # one that sits in duplicated sequence.
  #
  # The intervals are a BED the server points at (bajasplice config --untrusted-bed);
  # with none configured nothing is flagged, and the ranking says so in as many words
  # rather than letting "nothing flagged" read as "clean".
  #
  # All of them or none, and the reason is specific here: track-layer.js suppresses the
  # percentage on the strength of layer.untrustedSpans, which only the launcher sets and
  # only the backend fills. Install the drawing without the backend and every exon keeps
  # its old number; install the backend without the drawing and the flag is computed and
  # never shown. Either half alone is the silent-wrong-number bug it is meant to fix.
  # The stability tag moved BELOW the exon. Above the capsule are the codon-number row
  # and the amino-acid letters, and the tag was being read through them; underneath,
  # gene-draw.js keeps the lower part of the track clear. Measured from the exon index
  # disc (40px, opaque, centred on the exon) rather than from the 14px capsule, or 10px
  # down would land the text under the disc.
  #
  # Its own group with its own marker, not folded into the group below: that group's
  # marker is from the previous change and track-layer.js already carries it, so a box
  # still serving the older copy would pass the served-check with the tag in the wrong
  # place. The marker has to be text that only this version has.
  # A PUBLISHED MEASUREMENT, where the model cannot be right. The group above
  # withholds PSI at duplicated loci; withholding is the most inference can do, and
  # for the exons that matter most someone has already measured the answer. SMN2
  # exon 7 is about a tenth, against the 96% the model learned from a label blended
  # with SMN1's reads. Shown as a measurement, in violet, with its range and its
  # citation, and never as corrected model output.
  #
  # measured_psi.tsv rides with the code: it is the data the three other files read,
  # and a box with the lookup but not the table shows nothing while reporting
  # success. The library files are listed one by one as the BajaNMD group does it,
  # so the entry script's sys.path fallback finds them on a box where the package
  # has not been pip-installed into the venv.
  install_group "Published exon-inclusion measurements, shown as measurements" \
    "py/bajasplice-lib/bajasplice/measured.py:A SEPARATE QUANTITY, not a correction" \
    "py/bajasplice-lib/bajasplice/data/measured_psi.tsv:KEYED ON THE EXON START" \
    "py/bio/splice/splicing-profile.py:PUBLISHED MEASUREMENTS for the same exons" \
    "baja/bio/splicing/splicing-profile.js:A PUBLISHED MEASUREMENT, where one exists" \
    "baja/bio/track-layer.js:A MEASUREMENT OUTRANKS BOTH" \
    "baja/bio/splicing/exon-ai-models.js:WHERE A MEASURED NUMBER CAME FROM"
  # ONE ARGUMENT SHORT IS NOT "NOTHING IN THE EDITOR DOES THAT". "add pathologic
  # mutations to selected sequence" is load_variants over the selection with no db:
  # the planner dropped the step and reported only the refusal, so the card had no
  # step to talk about. The step now travels incomplete and the card offers the four
  # databases as buttons. Nothing is filled in on the way -- the value is the user's
  # to pick, which is the rule the plan fallback above already states.
  #
  # All three together: plan.py sending the step with no card able to offer the
  # choice is the same dead end with an extra step in it, and the card offering a
  # choice it never receives is dead code.
  # THE VARIANT GOES INTO THE SEQUENCE THE MODEL SCORES. A ClinVar variant loaded
  # onto a track is an annotation: it marks a position and changes nothing, so a PSI
  # run scored the reference and the exon kept "98% stable" with a pathogenic
  # lollipop under it. Read as "this mutation does not affect splicing" that is the
  # wrong conclusion and an easy one. Each variant is now written into the sequence
  # and its cassette event scored again, and the tag says the move.
  #
  # The three travel together: the launcher gathering variants that the backend does
  # not score sends them nowhere, the backend scoring variants the launcher never
  # sends is dead code, and the tag is where the answer is read.
  # THE EXON STABILITY REPORT: every exon on the canvas in one ranked table, folding in
  # everything the PSI run already works out -- reliability weighted by conservation and
  # functional sites, exons in duplicated sequence that carry no trustworthy number,
  # published measurements, and what each variant does to inclusion. The per-track
  # ranking answers "which exon on this transcript"; choosing a target asks "which exon
  # anywhere", which meant reading five panels side by side.
  #
  # Both files or neither: the capability is how the report is reached from the ask box,
  # and without the module behind it the entry opens onto a missing script -- the failure
  # the all-or-none rule exists for.
  # DRAW BEFORE YOU AWAIT. A floating menu ends its session ~80 ms after an item's click
  # returns, and an async click returns the moment it first awaits, so an item that awaits
  # its work and only then draws is drawing into a closed session and does nothing at all.
  # Redirect acceptor (AG scan) had this outright; AI Models has it intermittently, saved
  # only by its module usually being cached. Both now draw a placeholder first.
  #
  # Its own group: menu-factory.js already carries markers from the earlier fix to
  # Predict effect of removing, and a box serving that copy would pass their served-check
  # with these two items still broken.
  install_group "Exon menu items draw before they await" \
    "baja/manchester/menu/menu-factory.js:DRAWS BEFORE IT AWAITS, like its neighbours below"
  install_group "The exon stability report, across every track" \
    "baja/bio/splicing/exon-stability-report.js:TYPESET FOR PAPER, not a screenshot of the panel" \
    "baja/bio/splicing/splicing-profile.js:WHY A RUN DID NOT PRODUCE A LAYER, left on the track" \
    "baja/manchester/menu/editor-capabilities.js:frameRange is this module"
  # Every panel that holds a table has the same problem: fitted to the canvas rect, the
  # exon stability report showed about ten rows of forty and clipped its chart. The
  # toggle lives in the shared shell rather than in one caller because fitToCanvas runs
  # again on every resize -- a caller styling the panel itself would lose its sizing the
  # first time the window moved.
  install_group "Overlay panels can be maximized" \
    "baja/lib/canvas-overlay-panel.js:MAXIMIZED: the whole viewport, not the canvas rect"
  install_group "A variant on the track is scored, not just drawn" \
    "py/bio/splice/splicing-profile.py:_BASE IS A LOOKUP TABLE, NOT A DICT" \
    "baja/bio/splicing/splicing-profile.js:Variant scoring failing is not the run failing" \
    "baja/bio/track-layer.js:THE WORST A VARIANT DOES TO THIS EXON"
  install_group "A missing argument is asked for, not refused" \
    "py/bio/editor/plan.py:A STEP ONE ARGUMENT SHORT IS STILL THE RIGHT STEP" \
    "baja/manchester/menu/editor-capabilities.js:A MISSING ARGUMENT IS A QUESTION, NOT A DEAD END" \
    "baja/manchester/menu/editor-command.js:ONE WORD SHORT IS NOT"
  install_group "The exon stability tag reads below the exon" \
    "baja/bio/track-layer.js:MEASURED FROM THE LINE THE EXON IS ON"
  install_group "PSI is withheld where the reads were not uniquely assignable" \
    "py/bajasplice-lib/bajasplice/untrusted.py:WHY A LOOKUP AND NOT A BETTER MODEL" \
    "py/bajasplice-lib/bajasplice/config.py:Exons whose PSI is not trustworthy because the reads behind it were not" \
    "py/bajasplice-lib/bajasplice/cli.py:export / check the low-mappability exon intervals" \
    "py/bio/splice/splicing-profile.py:WHICH CHROMOSOME, FOR THE MAPPABILITY LOOKUP ONLY" \
    "baja/bio/splicing/splicing-profile.js:THE CHROMOSOME, FOR THE MAPPABILITY LOOKUP" \
    "baja/bio/track-layer.js:NO NUMBER WHERE THE NUMBER IS NOT ABOUT THIS EXON" \
    "baja/bio/splicing/exon-ai-models.js:WHETHER MAPPABILITY WAS CHECKED AT ALL"
  install_group "A track can hold more than one selected region" \
    "baja/bio/track-flexi.js:MORE THAN ONE SELECTED REGION, WITHOUT MOVING THE ONE EVERYTHING READS" \
    "flexigraph/gene.js:THE EXTRA REGIONS GO TOO" \
    "baja/manchester/menu/editor-capabilities.js:IS TWO STEPS, the second one adding" \
    "py/bio/editor/plan.py:SEVERAL REGIONS IS SEVERAL STEPS"
  # BajaSpliceMM. Species became a setting of bajasplice rather than a fork of it, so these
  # go together or not at all: config.py alone would be harmless (it still answers as
  # human), but scan.py or weights/__init__.py without it would not import. No mouse
  # weights ride along -- *.pt is not in git -- so on the server this changes nothing until
  # a mouse model is trained and copied in; the human path is the same code as before.
  # The bajasplicemm command itself needs `pip install -e py/bajasplice-lib` once, to
  # register the entry point; `python -m bajasplicemm` works without it.
  install_group "BajaSpliceMM: bajasplice runs as mouse" \
    "py/bajasplice-lib/bajasplice/config.py:A SPECIES OWNS ITS OWN ROOT, CONFIG FILE AND" \
    "py/bajasplice-lib/bajasplice/__init__.py:Mouse (BajaSpliceMM) is the same package run as another species" \
    "py/bajasplice-lib/bajasplice/cli.py:A HUMAN-ONLY STEP MUST NOT RUN AS MOUSE" \
    "py/bajasplice-lib/bajasplice/genome.py:THE WRONG GENOME DOES NOT FAIL, IT ANSWERS" \
    "py/bajasplice-lib/bajasplice/index.py:SYMBOL CASE IS A SPECIES CONVENTION, NOT A DIFFERENCE BETWEEN GENES" \
    "py/bajasplice-lib/bajasplice/scan.py:checkpoints written before species existed are human by construction" \
    "py/bajasplice-lib/bajasplice/tracks.py:coordinates mean nothing without the assembly they are in" \
    "py/bajasplice-lib/bajasplice/weights/__init__.py:A BUNDLED WEIGHT BELONGS TO ONE SPECIES" \
    "py/bajasplice-lib/bajasplice/prepare/gencode.py:WHATEVER THE SPECIES" \
    "py/bajasplice-lib/bajasplice/prepare/splicesite.py:Build the splice-site training index from the flattened exon table" \
    "py/bajasplice-lib/bajasplice/train/splicesite.py:ORTHOLOGS CROSS THE SPLIT WHEN THE STARTING WEIGHTS DO" \
    "py/bajasplice-lib/bajasplice/evaluate/zero_shot.py:THIS CONTROL IS GENEROUS TO THE OTHER SPECIES" \
    "py/bajasplice-lib/bajasplice/evaluate/splicesite_report.py:One table for the splice-site task" \
    "py/bajasplice-lib/bajasplicemm/__init__.py:IMPORTING THIS MODULE SWITCHES THE WHOLE PROCESS TO MOUSE" \
    "py/bajasplice-lib/bajasplicemm/cli.py:the bajasplice CLI, as mouse" \
    "py/bajasplice-lib/bajasplicemm/__main__.py:from bajasplicemm.cli import main" \
    "py/bajasplice-lib/pyproject.toml:bajasplicemm.cli"
  # BajaSpliceDM: the same species setting, for fly. A separate group from the mouse one so
  # a ref that has mouse but predates fly still installs mouse. Fly reads an Ensembl GTF
  # and labels neighbouring genes' sites in training windows; neither touches the human
  # or mouse path. No fly weights ride along, for the same reason as mouse.
  install_group "BajaSpliceDM: bajasplice runs as fly" \
    "py/bajasplice-lib/bajasplice/config.py:WHICH NAMES" \
    "py/bajasplice-lib/bajasplice/genome.py:NOT ONE CHROMOSOME OF THIS SPECIES IS IN THE FILE" \
    "py/bajasplice-lib/bajasplice/datasets.py:A WINDOW IS LABELLED FROM ONE TRANSCRIPT BUT COVERS WHATEVER IS THERE" \
    "py/bajasplice-lib/bajasplice/prepare/gencode.py:ENSEMBL SPELLS THE BIOTYPE ATTRIBUTES DIFFERENTLY FROM GENCODE" \
    "py/bajasplice-lib/bajasplice/prepare/splicesite.py:neighbouring same-strand sites are labelled too" \
    "py/bajasplice-lib/bajasplice/evaluate/zero_shot.py:between a mammal and an insect" \
    "py/bajasplice-lib/bajasplice/cli.py:chromosomes named 2L, 3R, X" \
    "py/bajasplice-lib/bajasplicedm/__init__.py:IMPORTING THIS MODULE SWITCHES THE WHOLE PROCESS TO FLY" \
    "py/bajasplice-lib/bajasplicedm/cli.py:the bajasplice CLI, as fly" \
    "py/bajasplice-lib/bajasplicedm/__main__.py:from bajasplicedm.cli import main" \
    "py/bajasplice-lib/pyproject.toml:bajasplicedm.cli"
  install_group "candidate acceptor sites, ranked by splice strength" \
    "baja/bio/splicing/acceptor-candidates.js:RANK IS THE ANSWER HERE, AND THE SCORE IS NOT" \
    "baja/bio/splicing/acceptor-candidates-view.js:CANDIDATE ACCEPTOR SITES, RANKED, AS A TRACK LAYER" \
    "baja/ml/models-catalogue.js:RANK, NOT SCORE, AND THAT IS THE WHOLE POINT OF A SEPARATE ENTRY" \
    "baja/manchester/menu/editor-capabilities.js:rank_acceptor_candidates"
  install_group "the side menu and its chip wear the editor navy, not a sunset gradient" \
    "flexigraph/menu.js:THE SIDE PANEL WEARS THE SAME NAVY AS EVERY OTHER WINDOW IN THE EDITOR" \
    "flexigraph/gene.js:THE SAME NAVY AND THE SAME LIGHT INK AS EVERY OTHER PANEL"
  install_group "a menu the user clicked for opens showing its items" \
    "flexigraph/gene.js:THE PILL IS FOR A MENU NOBODY ASKED FOR" \
    "flexigraph/menu.js:A MENU OPENED BY A CLICK STAYS OPEN WHILE THE POINTER IS NEAR IT"
  install_group "potential exons: what the candidate acceptors would make, on the track" \
    "baja/bio/splicing/potential-exons-layer.js:WHAT THE CANDIDATE ACCEPTORS WOULD ACTUALLY ADD, DRAWN ON THE TRACK" \
    "baja/bio/splicing/acceptor-candidates-view.js:Potential exons to draw what all of them would make at once, coloured by frame" \
    "baja/ml/models-catalogue.js:THE QUESTION THE ACCEPTOR LAYER RAISES AND DOES NOT ANSWER" \
    "baja/manchester/menu/editor-capabilities.js:show_potential_exons"
  install_group "cut a named region out of a track as a track of its own" \
    "baja/bio/tracks/region-track.js:CUT A NAMED REGION OUT OF A TRACK, AS A TRACK OF ITS OWN" \
    "baja/bio/track-regions.js:ANY ANNOTATION ON THE TRACK, BY NAME OR BY TYPE" \
    "baja/manchester/menu/editor-capabilities.js:extract_region_track"
  install_group "every kind of track can be copied, so every kind can be cut up" \
    "baja/bio/track.js:COPYING A TRACK IS SOMETHING EVERY TRACK CAN DO" \
    "baja/bio/track-flexi.js:The GENOMIC coordinates too"
  install_group "lining tracks up leaves each one its own coordinate window" \
    "baja/bio/put-tracks-together.js:EACH TRACK KEEPS ITS OWN COORDINATE WINDOW"
  install_group "the ratio shift model: blockers that push two messages opposite ways" \
    "baja/bio/expression/ratio-shift-model.js:THE RATIO SHIFT MODEL: PUSHING TWO MESSAGES IN OPPOSITE DIRECTIONS WITH BLOCKERS" \
    "baja/bio/expression/ratio-shift-view.js:THE RATIO SHIFT MODEL, SHOWN" \
    "baja/manchester/menu/editor-capabilities.js:ratio_shift_model" \
    "baja/ml/models-catalogue.js:A MODEL OF A PAIR" \
    "baja/manchester/menu/track-design-menu.js:A DESIGN QUESTION ABOUT A PAIR"
  install_group "the ratio shift asks which track goes which way, and marks both" \
    "baja/bio/expression/ratio-shift-picker.js:CHOOSING THE TWO TRACKS FOR A RATIO SHIFT" \
    "baja/lib/pick-list.js:DISMISSAL IS AN ANSWER TOO" \
    "baja/bio/expression/ratio-shift-view.js:A 20-MER IS NOT VISIBLE ON A TRANSCRIPT" \
    "baja/bio/expression/ratio-shift-model.js:WHERE ELSE IT WOULD BIND" \
    "baja/manchester/menu/track-design-menu.js:A LEAF THAT ASKS" \
    "baja/ml/models-catalogue.js:WHICH TRACK IS RAISED IS NOT GUESSED FROM THE SELECTION ORDER" \
    "baja/manchester/menu/editor-capabilities.js:A HALF-NAMED PAIR IS A QUESTION, NOT A REFUSAL"
  install_group "one sequence that does both ends of the ratio" \
    "baja/bio/expression/ratio-shift-model.js:ONE SEQUENCE THAT DOES BOTH" \
    "baja/bio/expression/ratio-shift-view.js:ONE SEQUENCE THAT DOES BOTH, ABOVE THE TWO ARMS" \
    "baja/manchester/menu/editor-capabilities.js:is there a single oligo that " \
    "baja/ml/models-catalogue.js:whether a single shared sequence would do"
  install_group "the ratio shift can be run over a chosen window" \
    "baja/bio/expression/ratio-shift-model.js:A WINDOW NARROWS WHERE SITES ARE LOOKED FOR, AND NOTHING ELSE" \
    "baja/bio/expression/ratio-shift-picker.js:THE SELECTION ON A TRACK, if there is one" \
    "baja/bio/expression/ratio-shift-view.js:WHERE IT LOOKED, when that was not everywhere"
  install_group "grey out the layers that are not the one being looked at" \
    "baja/bio/layers/focus-layer.js:ONE LAYER IN FULL COLOUR, THE REST GREYED OUT" \
    "baja/bio/track-flexi.js:GREYING THE LAYERS THAT ARE NOT THE ONE BEING LOOKED AT" \
    "baja/manchester/menu/track-layer-popup.js:GREYING THE OTHERS IS NOT HIDING THEM" \
    "baja/manchester/menu/editor-capabilities.js:GREYING IS THE MIDDLE OPTION BETWEEN SHOWING AND REMOVING"
  install_group "grey every layer is its own request, not a way of saying none" \
    "baja/bio/layers/focus-layer.js:GREY EVERYTHING, WITH NOTHING IN COLOUR" \
    "baja/manchester/menu/editor-capabilities.js:NO LAYER NAMED AND NO ACTION IS A REQUEST TO PUT THINGS BACK"
  install_group "a layer that has just arrived is shown: others grey, its blocks glow" \
    "baja/bio/layers/present-new-layer.js:SHOWING A LAYER THAT HAS JUST ARRIVED" \
    "baja/bio/track-flexi.js:A LAYER THAT HAS JUST ARRIVED IS SHOWN, not left for the user to find" \
    "baja/bio/layers/focus-layer.js:QUIET IS FOR THE AUTOMATIC CASE"
  install_group "a raised layer and keys that link its bands across tracks" \
    "baja/bio/track-flexi.js:A SHADOW LIFTS A LAYER OFF THE TRACK" \
    "baja/bio/layers/focus-layer.js:RAISED AS WELL AS COLOURED" \
    "baja/bio/expression/ratio-shift-view.js:A KEY PER CANDIDATE, THE SAME ON BOTH TRACKS AND IN THE WINDOW"
  install_group "greying, glow and shadow in the class the gene editor actually draws with" \
    "baja/bio/track.js:GREYING, GLOWING AND A SHADOW: three ways of saying WHICH layer" \
    "flexigraph/menu.js:NEAR, NOT FOR EVER" \
    "baja/manchester/menu/track-layers-side-menu.js:GREY OUT IS NOT HIDE ALL" \
    "baja/bio/layers/focus-layer.js:One track or all of them"
  install_group "design steric blockers over the regions a page already found" \
    "baja/bio/expression/ratio-shift-view.js:DESIGN THE BLOCKERS THIS PAGE DESCRIBES" \
    "baja/manchester/menu/track-design-menu.js:WINDOWS HANDED IN FROM SOMEWHERE ELSE" \
    "baja/bio/expression/ratio-shift-picker.js:The layout travels with it"
  install_group "grey out this track layers from the track menu" \
    "baja/manchester/menu/mouse-over-highlight.js:GREYING FROM THE TRACK MENU" \
    "baja/manchester/menu/track-layer-popup.js:THIS TRACK, because this menu belongs to one" \
    "baja/bio/layers/focus-layer.js:The track given by the caller wins over the search"
  install_group "compare the selected stretch across its own track" \
    "baja/bio/compare/selection-similarity.js:WHERE ELSE DOES THE SELECTED STRETCH OCCUR" \
    "baja/manchester/menu/selected-sequence-menu.js:WHERE ELSE DOES THIS STRETCH OCCUR"
  install_group "a row press swallowed by a menu says so" \
    "baja/manchester/menu/layer-row-press.js:A PRESS SWALLOWED IN SILENCE IS WHAT A BROKEN BUTTON LOOKS LIKE"
  install_group "a faded or unvisited menu does not own a layer row press" \
    "baja/manchester/menu/layer-row-press.js:A MENU THAT IS NOT ON SCREEN DOES NOT OWN PRESSES" \
    "baja/manchester/menu/mouse-over-highlight.js:Track theme was here"
  install_group "compare a selection against a track you choose" \
    "baja/bio/compare/selection-similarity.js:THE TRACK SCANNED IS NOT NECESSARILY THE TRACK SELECTED ON" \
    "baja/manchester/menu/selected-sequence-menu.js:WHICH TRACK TO SCAN"
  install_group "a match on another track is drawn and joined to where it came from" \
    "baja/bio/compare/track-link-layer.js:A LINE FROM A PLACE ON ONE TRACK TO A PLACE ON ANOTHER" \
    "flexigraph/gene.js:THINGS THAT BELONG TO TWO TRACKS AT ONCE" \
    "baja/bio/compare/selection-similarity.js:THE OTHER END, ON THE TRACK THE SELECTION CAME FROM"
  install_group "a cross-track line leaves the middle of the track" \
    "baja/bio/compare/track-link-layer.js:WHERE THE LINE LEAVES A TRACK: THE MIDDLE OF IT, NOT ITS TOP EDGE"
  install_group "a line and a readable label for every match" \
    "baja/bio/compare/track-link-layer.js:THE LABELS, PLACED AGAINST EACH OTHER" \
    "baja/bio/compare/selection-similarity.js:match gets one, duplicates and all"
  install_group "press a cross-track line for its own menu" \
    "baja/bio/compare/track-link-layer.js:A LINE IS SOMETHING YOU CAN PRESS" \
    "flexigraph/gene.js:A LINE BETWEEN TWO TRACKS IS SOMETHING YOU CAN PRESS"
  install_group "no model name in what the editor prints (1 of 3)" \
    "baja/analytics/progress-learner.js:A long tool (Indication market: the model plus live web search, a few minutes) ca" \
    "baja/data/variant-from-prompt.js:py/bio/variant-from-prompt.py asks the model only to NORMALISE the description --" \
    "baja/draw/timeline-from-image.js:t or whiteboard plan; py/timeline/timeline-from-image.py has the model" \
    "baja/manchester/menu/file-extract.js:s own the model request is bounded to ~3 minutes server" \
    "baja/manchester/menu/points-of-interest.js:s Ensembl id -> resolve it (Ensembl id, else the model)." \
    "baja/plate/ops/resolve-missing-references.js:with the model (py/openai/resolve-reference.py) for wh"
  install_group "no model name in what the editor prints (2 of 3)" \
    "baja/plate/plate-track.js:rewrite, and/or inputs the model suggests creating. Nothing changes unti" \
    "cpd/baja-analytics.js:researches with the model + live web search (a few minutes) and r" \
    "flexigraph/plot.js:The formatted report: the model groups the events into phases and write" \
    "manchester/karyotype.js:to py/bio/genetic-file.py, which asks the model what the file is and, for a report," \
    "py/bio/loh-selective-lethality.py:the part handed to the model -- over candidates chosen deterministic" \
    "py/bio/variant-from-prompt.py:already loaded. the model is asked only to NORMALISE the descript"
  install_group "no model name in what the editor prints (3 of 3)" \
    "py/sequence/extract-entities.py:best-effort enrichment: the genes, mutations and residues the model read out of the text are" \
    "py/sequence/points-of-interest.py:rest is a quick interactive lookup, so use the FASTEST model the model" \
    "py/sequence/track-to-region.py:ask the model for the correct gene symbol, then resol" \
    "py/timeline/timeline-from-image.py:Image -> timeline extractor (the model vision)."
  install_group "the threshold is asked for and the reverse complement is not assumed" \
    "baja/manchester/menu/selected-sequence-menu.js:HOW CLOSE COUNTS AS A MATCH" \
    "baja/manchester/menu/selected-sequence-menu.js:THIS STRAND, UNLESS ASKED"
  install_group "an out-of-frame exon says what would happen" \
    "baja/bio/exon-details.js:WHAT SKIPPING IT WOULD ACTUALLY DO"
  install_group "no label for an interval that is off screen" \
    "baja/bio/track-layer.js:A LABEL BELONGS TO ITS BAR, AND GOES WHERE THE BAR GOES"
  install_group "remove all graph layers means the lines" \
    "baja/manchester/menu/editor-capabilities.js:SENTENCES THE EDITOR DOES NOT NEED A MODEL FOR" \
    "baja/manchester/menu/editor-command.js:A SENTENCE THE EDITOR IS SURE OF DOES NOT GO TO A MODEL"
  install_group "the lines between tracks survive save and reload" \
    "baja/bio/compare/track-link-layer.js:IT IS NOT A LAYER, BUT IT IS SAVED" \
    "baja/bio/compare/restore-track-links.js:THE LINES BETWEEN TRACKS, BACK AFTER A RELOAD" \
    "flexigraph/gene.js:BACK AFTER A RELOAD. The painters cannot be written to a file" \
    "baja/bio/rehydrate-layer.js:A TYPE THAT IS NOT A CLASS NAME IS THE LAYER SAYING WHAT IT IS"
  install_group "a track name is a place you can go to" \
    "baja/manchester/menu/editor-capabilities.js:THE POSITION MAY BE A TRACK"
  install_group "a one-step plan runs itself" \
    "baja/manchester/menu/editor-command.js:ONE OPERATION, NOTHING TO DECIDE: JUST DO IT" \
    "baja/manchester/menu/editor-capabilities.js:A ONE-STEP PLAN RUNS ITSELF, unless the capability says otherwise"
  install_group "the running strip is reachable from every GO" \
    "baja/manchester/menu/editor-command.js:HOISTED OUT OF render ON PURPOSE"
  install_group "draw an annotation you describe in words" \
    "baja/bio/annotate/annotation-from-prompt.js:THE WAY EVERY OTHER SERVER MODULE IS CALLED HERE" \
    "py/bio/editor/annotate-from-prompt.py:works.resolve is how every other module here hands an answer back" \
    "baja/manchester/menu/editor-capabilities.js:THE THING YOU ALREADY KNOW, PUT ON THE TRACK" \
    "baja/manchester/menu/mouse-over-highlight.js:THE ONE ANNOTATION THAT CAME FROM NOWHERE ELSE"
  install_group "a track is never flattened below fifty pixels" \
    "flexigraph/gene.js:A TRACK'S OWN BODY, not just the gap to the next one"
  install_group "colour or delete a variant from its own page" \
    "baja/manchester/menu/snp-more-info.js:THE VARIANT ITSELF, NOT ONLY WHAT IS KNOWN ABOUT IT"
  install_group "one reading of the frame for both motif windows" \
    "baja/bio/protein/variants-to-residues.js:THE VARIANTS ON A TRACK, READ AS RESIDUE SUBSTITUTIONS" \
    "baja/bio/protein/motif-impact.js:ONE READING OF THE FRAME, shared with the report" \
    "baja/bio/protein/motif-impact-view.js:WHERE THE VARIANTS ACTUALLY ARE"
  install_group "peptide or nucleotide, asked and then answered" \
    "baja/bio/rna/nucleotide-motif-catalog.js:A SMALL, NAMED CATALOGUE OF RNA SEQUENCE ELEMENTS" \
    "baja/bio/rna/nucleotide-motif-impact.js:WHAT THE VARIANTS DO TO THE SEQUENCE ELEMENTS AROUND THEM" \
    "baja/bio/protein/motif-impact-view.js:THE SAME WINDOW SERVES BOTH ALPHABETS" \
    "baja/manchester/menu/editor-capabilities.js:WHEN THE RIGHT ANSWER IS A QUESTION" \
    "baja/manchester/menu/editor-command.js:ONE MISSING FACT IS A QUESTION, NOT A REFUSAL"
  install_group "a log of what has been asked for" \
    "baja/lib/prompt-log.js:WHAT HAS BEEN ASKED OF THE EDITOR" \
    "baja/manchester/menu/editor-command.js:EVERY REQUEST IS KEPT" \
    "baja/manchester/menu/editor-capabilities.js:THE LOG IS ASKED FOR IN THE SAME BOX IT RECORDS"
  install_group "layer actions you can ask for in words" \
    "baja/bio/layers/layer-ops.js:THE PLAIN THINGS YOU DO TO A LAYER" \
    "baja/manchester/menu/editor-capabilities.js:THE PLAIN THINGS YOU DO TO A LAYER"
  install_group "the motif impact result set" \
    "baja/bio/protein/motif-impact-view.js:THE MOTIF IMPACT RESULT SET" \
    "baja/lib/pick-list.js:MANY AT ONCE, with multi: true" \
    "baja/manchester/menu/mouse-over-highlight.js:THE REPORT, not a layer" \
    "baja/manchester/menu/editor-capabilities.js:THE REPORT IS NOT THE LAYER"
  install_group "keep one line and drop the rest" \
    "baja/bio/compare/track-link-layer.js:KEEP THIS ONE, DROP THE REST"
  install_group "no text on the similarity bands" \
    "baja/bio/compare/selection-similarity.js:NO TEXT ON THE BANDS"
  install_group "the press finds the painters where they actually live" \
    "flexigraph/gene.js:WHICH OBJECT HOLDS THE PAINTERS" \
    "baja/bio/compare/track-link-layer.js:a dozen pixels is close enough to mean that line"
  install_group "compare the selection in a window slid along it" \
    "baja/bio/compare/selection-similarity.js:WHAT IS LAID OVER THE TRACK: THE WHOLE SELECTION, OR A WINDOW SLID ALONG IT" \
    "baja/manchester/menu/selected-sequence-menu.js:AND HOW MUCH OF IT AT A TIME"
  install_group "any window size, including one you type" \
    "baja/manchester/menu/selected-sequence-menu.js:A NUMBER OF YOUR OWN"

  install_group "ask a sashimi arc what it does to the protein" \
    "baja/bio/splicing/junction-impact.js:WHAT THIS ARC WOULD DO TO THE PROTEIN" \
    "baja/bio/track-layer.js:WHERE THIS ARC WAS JUST DRAWN" \
    "baja/manchester/menu/layer-row-press.js:A SASHIMI ARC. Stamped by TrackLayer.drawSashimi"

  install_group "predict the exon structure of a selected region" \
    "baja/bio/splicing/region-exon-structure.js:WHAT EXON STRUCTURE THIS STRETCH OF SEQUENCE SUPPORTS" \
    "baja/manchester/menu/selected-sequence-menu.js:Predict the exon structure here" \
    "baja/manchester/menu/editor-capabilities.js:predict_exon_structure"

  # The arc stamps were bucketed by time and so never reset during a continuous redraw:
  # every frame appended a few hundred more and the busiest sashimi tracks stopped
  # drawing. Its own group, with its own markers: the markers above are carried by the
  # broken version too, so a stale cached copy would pass their served-check.
  install_group "arc stamps replaced per draw, not piled up per frame" \
    "baja/bio/track-layer.js:REPLACED ONCE PER DRAW" \
    "baja/manchester/menu/layer-row-press.js:leaves its last stamps behind while the rest"

  # The arc dispatch was wrong twice: first inside getTrack(x,y) >= 0, which asks whose
  # ROW the pointer is in while an arc is drawn above its track, then on mouse-UP, which
  # runs after showContextMenu and is skipped whenever a menu is already on screen. It now
  # sits beside the SNP hit-test on the press, ungated, where this file had already
  # learned the lesson once. Its own group: both earlier versions carry the old markers.
  # Third home for this test, and the last: the canvas is painted in its backing store,
  # not its CSS size, so a press measured without el.width / r.width lands somewhere else
  # entirely on a scaled display. layer-row-press.js is the file that already converts it
  # correctly, which is why the layer rows and the "?" buttons live there too.
  install_group "a press on an arc is tested in canvas pixels, where the rows are" \
    "baja/manchester/menu/layer-row-press.js:THIS IS THE THIRD HOME FOR THIS TEST" \
    "baja/manchester/menu/mouse-over-highlight.js:hit-tested in layer-row-press.js"

  # And the actual bug, which the three moves never touched: a stamp was judged against
  # the CLOCK, and a canvas does not redraw while nobody is touching it. Its own group,
  # since the marker above is carried by every version that did not work.
  install_group "an arc stamp is stale against the last draw, not against the clock" \
    "baja/manchester/menu/layer-row-press.js:A STAMP IS STALE AGAINST THE LAST DRAW"

  install_group "an arc press is asked before the menu gate, and the listener is not passive" \
    "baja/manchester/menu/layer-row-press.js:ASKED BEFORE ANYTHING ABOUT MENUS"

  install_group "the arcs are read off whichever of the two graphs they were stamped on" \
    "baja/manchester/menu/layer-row-press.js:WHICH OBJECT THE ARCS WERE STAMPED ON"

  install_group "the arc under the pointer is lit from behind" \
    "baja/bio/track-layer.js:THE ARC UNDER THE POINTER, LIT FROM BEHIND" \
    "baja/manchester/menu/layer-row-press.js:AN ARC UNDER THE POINTER LIGHTS UP"

  install_group "the annotated junction answers in four words" \
    "baja/bio/splicing/junction-impact.js:THE CANONICAL JUNCTION IS AN ANSWER, AND A SHORT ONE"

  install_group "a splicing event gets a menu, not just a panel" \
    "baja/bio/splicing/junction-menu.js:WHAT YOU CAN DO WITH A SPLICING EVENT" \
    "baja/manchester/menu/layer-row-press.js:the press opens the menu, at the arc" \
    "baja/manchester/menu/editor-capabilities.js:Anything else that navigates should use this one"

  install_group "a domain or a site gets the same four questions, and the same glow" \
    "baja/bio/protein/domain-menu.js:WHAT YOU CAN DO WITH A DOMAIN OR A SITE" \
    "baja/bio/track-layer.js:THE BAR UNDER THE POINTER, LIT FROM BEHIND" \
    "baja/manchester/menu/layer-row-press.js:A CONSERVED DOMAIN OR A FUNCTIONAL SITE, by the rectangle"

  install_group "anything drawn on a layer can be pressed, coloured, greyed or removed" \
    "baja/bio/layers/interval-menu.js:A THING DRAWN ON A LAYER, PRESSED" \
    "baja/manchester/menu/layer-row-press.js:ANYTHING ELSE DRAWN AS AN INTERVAL, by the rectangle"

  install_group "the numbers behind an arc, and whether anyone has named the isoform" \
    "baja/bio/splicing/junction-numbers.js:THE NUMBERS BEHIND ONE ARC" \
    "baja/bio/splicing/junction-isoforms.js:ASKED OF A MODEL, AND MARKED AS RECALL" \
    "py/bio/editor/isoforms-with-junction.py:KNOWN ISOFORMS THAT CARRY ONE SPLICE JUNCTION" \
    "baja/bio/splicing/junction-menu.js:THE FIGURE ON THE ARC IS THE ONE THING NOBODY CAN CHECK"

  # The options were right and zone.js was dropping them, so the whole set lands again
  # through raw-listener.js. One group: a press file calling RAW.add without the module
  # present registers nothing at all.
  install_group "the track menu is grouped, and the rows that take something away are red" \
    "baja/manchester/menu/mouse-over-highlight.js:TWENTY ROWS IS A LIST, NOT A MENU" \
    "flexigraph/menu-chapter.js:A ROW THAT TAKES SOMETHING AWAY IS RED" \
    "flexigraph/menu-chapter-m.js:A ROW THAT TAKES SOMETHING AWAY IS RED here too"

  install_group "an exon added to a track recomputes the protein, and the stop moves with it" \
    "baja/bio/track.js:AN EXON CHANGE REBUILDS THE CDS, WHICH IS WHAT THE PEPTIDE IS MADE OF" \
    "baja/bio/orfs/recalculate-orf.js:EACH cdsi ENTRY IS A CODON RECORD" \
    "baja/bio/splicing/acceptor-to-exon.js:THE STORED STOP IS NOW WRONG" \
    "baja/bio/orfs/recalculate-orf.js:ASKING FOR THIS MEANS THE STORED END IS SUSPECT"

  install_group "a control over the canvas owns its own press" \
    "baja/manchester/menu/layer-row-press.js:A BUTTON OVER THE CANVAS OWNS ITS OWN PRESS"

  install_group "a modal takes the whole canvas, and a stop codon is named and marked" \
    "baja/manchester/menu/layer-row-press.js:A MODAL TAKES THE WHOLE CANVAS, NOT PART OF IT" \
    "baja/bio/orfs/recalculate-orf.js:WHETHER IT ENDED AT A STOP CODON, OR JUST RAN OUT" \
    "baja/bio/orfs/recalculate-orf.js:THE PTC, AS AN OBJECT ON THE TRACK" \
    "baja/bio/orfs/recalculate-orf.js:THE REAL CLASS OR NOTHING" \
    "baja/bio/track.js:AN ANNOTATION THAT IS NOT ONE IS SKIPPED, NOT THROWN OVER"

  install_group "the reading frame can be worked out again, and says what changed" \
    "baja/bio/orfs/recalculate-orf.js:THE READING FRAME, WORKED OUT AGAIN" \
    "baja/manchester/menu/mouse-over-highlight.js:THE FRAME IS DERIVED AND THE TRACK COMPUTES IT ONCE" \
    "baja/manchester/menu/menu-factory.js:THE EXON MENU IS WHERE AN EXON WAS JUST CHANGED" \
    "baja/manchester/menu/editor-capabilities.js:THE ONES THAT NEVER NEED A MODEL TO PLAN"

  install_group "an acceptor the transcript does not use, made into one it does" \
    "baja/bio/splicing/acceptor-to-exon.js:AN ACCEPTOR THE TRANSCRIPT DOES NOT USE" \
    "baja/bio/splicing/junction-menu.js:A 3' SITE IS A PROPOSED CHANGE TO THE TRANSCRIPT"

  install_group "the layers on a track, downloaded as a training set and a trainer" \
    "baja/lib/zip-store.js:A ZIP FILE, WRITTEN HERE, WITH NOTHING INSTALLED" \
    "baja/bio/export/ml-training-set.js:AS A TABLE SOMETHING CAN BE TRAINED ON" \
    "baja/manchester/menu/track-export-menu.js:THE LAYERS ARE ALREADY A FEATURE MATRIX" \
    "baja/manchester/menu/editor-capabilities.js:DOWNLOAD THE LAYERS ON A TRACK AS AN ML TRAINING SET"

  install_group "press listeners are registered past zone.js, so their options survive" \
    "baja/lib/raw-listener.js:addEventListener THAT KEEPS ITS OPTIONS" \
    "baja/manchester/menu/layer-row-press.js:REGISTERED PAST ZONE.JS SO IT STAYS THAT WAY" \
    "baja/chem/ui/chem-part-press.js:PAST ZONE.JS, or the options are dropped" \
    "baja/research.js:PAST ZONE.JS, or the options are dropped" \
    "baja/home.js:PAST ZONE.JS, or the options are dropped"

  install_group "one bad junction is not a bad track, and a design that will not open says so" \
    "baja/bio/track-layer.js:ONE BAD JUNCTION IS NOT A BAD TRACK" \
    "manchester/editor.js:THIS DESIGN DID NOT OPEN, AND WHY"

  install_group "the models menu is called Models" \
    "baja/manchester/menu/menu-factory.js:CALLED MODELS, NOT AI MODELS" \
    "baja/demo.js:CALLED MODELS, NOT AI MODELS, as in the editor"

  install_group "world zero is a coordinate, not a reason to draw nothing" \
    "baja/bio/track.js:A TRACK THAT DRAWS NOTHING AND SAYS NOTHING" \
    "baja/bio/track-flexi.js:ZERO IS A COORDINATE, NaN IS A FAULT"

  # save-obj.js now reads the serializer from the module rather than carrying it, so the
  # two must land together: an old save-obj with the new module is fine, but a save-obj
  # that has lost its own copy without the module being there saves nothing.
  install_group "download the canvas as json, with the bytes the save writes" \
    "manchester/io/graph-to-json.js:WHAT THE CANVAS IS, AS JSON, IN ONE PLACE" \
    "manchester/io/save-obj.js:The serializer lives in one place now" \
    "baja/manchester/menu/editor-capabilities.js:THE CANVAS ITSELF, AS A FILE"

  install_group "remove duplicate variants, by nucleotide or by peptide" \
    "baja/bio/variants/remove-duplicate-variants.js:THE SAME MUTATION, LOADED TWICE" \
    "baja/manchester/menu/editor-capabilities.js:REMOVE DUPLICATE VARIANTS FROM A TRACK"

  install_group "a text label that holds its text, and its menu where it is" \
    "flexigraph/shapes/Rect-text.js:A BOX THAT OVERFLOWS TELLS YOU WHICH ONE WAS CHOSEN" \
    "baja/manchester/menu/mouse-over-highlight.js:THE ITEMS, WHERE THE SHAPE IS"

  # The selection menu, regrouped, and the polyadenylation signal made findable.
  #
  # All-or-none on purpose: the menu row calls the scan, the scan asks the track to
  # highlight polyA, and the track asks the registry for a highlighter to draw it with.
  # Installing the row without the highlighter gives a menu entry that finds signals and
  # cannot show them; installing the registry without the flexi coordinate fix paints them
  # off the edge of the canvas. Either way the feature looks broken rather than missing,
  # which is the harder of the two to diagnose.
  install_group "the selection menu in nine rows, and polyA signals found and painted" \
    "baja/bio/polya/polya-signals.js:POLYADENYLATION SIGNALS IN A STRETCH OF SEQUENCE" \
    "baja/bio/highlighter.js:THE POLYADENYLATION SIGNAL IS SIX BASES" \
    "baja/bio/track.js:REFUSE A FEATURE THERE IS NO HIGHLIGHTER FOR" \
    "baja/bio/track-flexi.js:BOTH ENDS AND THE BASELINE GO THROUGH THE GRID" \
    "baja/manchester/menu/highlight-annotations-menu.js:TWO KINDS OF ROW" \
    "baja/manchester/menu/selected-sequence-menu.js:NINE ROWS, NOT THIRTEEN" \
    "baja/bio/mirna/mirna-sites.js:LOAD THE ANNOTATION CLASS"

  # The peptide, copied off the residue menu.
  #
  # All-or-none: the row reads the protein through track-peptide.js and puts it on the
  # clipboard through copy-text.js. The row without either of them is a button that throws;
  # copy-text.js without the row is dead weight. They go together or not at all.
  install_group "copy the whole peptide from the residue menu, and say whether it went" \
    "baja/lib/copy-text.js:PUT TEXT ON THE CLIPBOARD, AND SAY WHETHER IT WENT" \
    "baja/bio/orfs/track-peptide.js:THE WHOLE PROTEIN THIS TRACK DRAWS" \
    "baja/manchester/menu/mouse-over-highlight.js:THE WHOLE PROTEIN, not the residue that was clicked"

  # The track and selection menus, centred and modal instead of pinned to a corner.
  #
  # All-or-none: gene.js and mouse-over-highlight.js both ask popup-menu.js for modal mode.
  # Without the renderer they would ask for an option it does not know and get an ordinary
  # pointer menu at 0,0 -- the top-left corner, which is the exact complaint this fixes.
  install_group "the track and selection menus open centred and modal, and never as a chip" \
    "baja/manchester/menu/popup-menu.js:MODAL: THE MIDDLE OF THE SCREEN, OVER A BACKDROP" \
    "flexigraph/gene.js:CENTRED AND MODAL, AT EVERY LEVEL" \
    "baja/manchester/menu/mouse-over-highlight.js:CENTRED, WHICHEVER WAY IT WAS OPENED"

  # BLAST a peptide against UniProt from inside the editor.
  #
  # All-or-none, and the python is the reason: the client polls an endpoint that has to
  # exist. Install the menu rows without it and every BLAST ends in a 404 a second after it
  # is started; install the endpoint without the view and the hits arrive with nowhere to
  # be drawn. The markers are specific to THIS change on the two menu files, which are in
  # earlier groups too -- a marker those groups share would let a cached copy from before
  # the BLAST rows pass the served-check.
  install_group "blast a peptide against uniprot without leaving the editor" \
    "py/bio/protein/blast-uniprot.py:BLAST A PEPTIDE AGAINST UNIPROT, through EMBL-EBI" \
    "baja/bio/protein/blast-uniprot.js:BLAST THIS PEPTIDE AGAINST UNIPROT, WITHOUT LEAVING THE EDITOR" \
    "baja/bio/protein/blast-view.js:THE HITS FROM A UNIPROT BLAST, AS A TABLE YOU CAN READ" \
    "baja/manchester/menu/mouse-over-highlight.js:BLAST THE PROTEIN AGAINST UNIPROT" \
    "baja/manchester/menu/selected-sequence-menu.js:WHAT IS THIS, AND WHAT ELSE LOOKS LIKE IT"

  # The server indicator moves out of the way and gains a way out.
  #
  # All-or-none: core.js drives a badge that has to exist, and the badge is useless without
  # the core change that feeds it. Install core.js alone and every slow call looks for a
  # module that is not there; install the badge alone and nothing ever calls it, leaving the
  # full-screen panel in place and the complaint unfixed.
  install_group "the model indicator sits in the corner and can be left" \
    "baja/lib/server-badge.js:WHAT THE SERVER IS DOING, OFF TO THE SIDE, WHILE YOU CARRY ON" \
    "lib/core.js:A BADGE, NOT A PANEL"

  # The premature stop gets the stop codon's pillar.
  #
  # One file, but it needs its own group: gene-draw.js is listed in earlier groups whose
  # markers it still carries, so a cached copy from before the PTC shape would pass their
  # served-check and the annotation would go on drawing as a line of text.
  install_group "a premature stop is drawn like a stop codon, in amber" \
    "flexigraph/gene-draw.js:A PREMATURE STOP IS THE SAME KIND OF THING"

  # Copy the selection as nucleotides, as the protein, or as FASTA.
  #
  # Both files or neither: the menu now routes every copy through copy-text.js, so without
  # it each row throws on a module that is not there. copy-text.js shipped with the residue
  # menu, but a server that took that deploy and not this one would still have the old
  # selection menu, so it is listed again here with its own marker.
  install_group "copy nucleotides, protein or fasta out of a selection" \
    "baja/lib/copy-text.js:PUT TEXT ON THE CLIPBOARD, AND SAY WHETHER IT WENT" \
    "baja/manchester/menu/selected-sequence-menu.js:COPY, AS A DRAWER"

  # The BLAST hits land on the track, and polyA moves onto the Sequence menu.
  #
  # All-or-none, and protein-of-track.js is why: the BLAST layer and the CDD layer both
  # read it now. Install the layer without it and every BLAST ends with hits that cannot be
  # placed; install cdd-domain-layer.js without it and the domain layer stops drawing on
  # every coding track, which is far worse than the thing being added.
  install_group "blast hits as a layer, one residue mapper, polya on the sequence menu" \
    "baja/bio/protein/protein-of-track.js:THE TRACK'S PROTEIN, AND WHERE EACH RESIDUE SITS" \
    "baja/bio/protein/blast-layer.js:THE BLAST HITS, AS A LAYER ON THE TRACK" \
    "baja/bio/protein/blast-uniprot.js:ON THE TRACK FIRST" \
    "baja/bio/protein/cdd-domain-layer.js:ONE DEFINITION, in baja/bio/protein/protein-of-track.js" \
    "baja/manchester/menu/selected-sequence-menu.js:POLYADENYLATION SIGNALS IN THE SELECTED BASES"

  # The arrows between matched exons land on the blocks they point at.
  #
  # All-or-none: the renderer now prefers the partner LAYER, and the two files above it are
  # what put that layer on the link. Install the renderer alone and every existing link
  # still carries only a track, so the arrows fall back to the converted path rather than
  # the exact one; install the producers alone and the renderer ignores the field. Neither
  # half is wrong on its own, which is exactly why they would be shipped apart and the bug
  # would look half-fixed.
  install_group "exon match arrows reach the partner block, and follow a moved track" \
    "baja/bio/track-layer.js:THE FAR END HAS TO BE IN THE SAME SPACE AS THE NEAR ONE" \
    "baja/bio/match-layer.js:THE LAYER AT THE FAR END, not just the track it sits on" \
    "baja/bio/match-regions.js:KEPT, not discarded"

  # The exon match links stop carrying a live track into the saved file.
  install_group "exon match links are saved as names, and resolved on the canvas" \
    "baja/bio/match-layer.js:NAMES ARE WHAT SURVIVE; THE OBJECTS ARE NOT SAVED" \
    "baja/bio/track-layer.js:THE PARTNER IS LOOKED UP ON THE CANVAS, NOT TAKEN ON TRUST"

  # The arrow leaves by the edge facing the other track, instead of through the exon.
  install_group "match arrows leave the track by the edge that faces their partner" \
    "baja/bio/track-layer.js:EACH END LEAVES BY THE EDGE THAT FACES THE OTHER TRACK" \
    "baja/bio/match-layer.js:NO HEIGHT UNLESS ONE IS ASKED FOR"

  # The toolbar takes its own presses, and the release with them.
  #
  # All-or-none: gene.js stops the mouse-up opening a menu under a button it just handled,
  # and layer-row-press.js stops its own window listener doing the same from the other
  # side. Either alone leaves half the presses still landing underneath, which looks like
  # the fix did not work rather than like half of it shipped.
  install_group "the top toolbar owns its presses and nothing under it is clicked" \
    "flexigraph/gene.js:THE TOOLBAR TAKES THE PRESS, AND THE RELEASE WITH IT" \
    "baja/manchester/menu/layer-row-press.js:AND A CONTROL PAINTED ON THIS VERY CANVAS IS STILL A CONTROL"

  # Filling a table without being told how many rows.
  install_group "a fill request with no row count fills the empty rows that are there" \
    "baja/plate/ops/fill-table.js:HOW MANY ROWS, WHEN THE REQUEST DID NOT SAY"

  # "left justify all": an operation the editor did not have.
  #
  # All-or-none: the capability is what a prompt finds and the module is what it runs.
  # Registered without the module every "left justify" ends in a missing file; shipped
  # without the capability the module is unreachable and the prompt is still turned down.
  install_group "left justify the tracks, without moving anything up or down" \
    "baja/bio/align-tracks.js:LINE THE TRACKS UP DOWN THE LEFT" \
    "baja/manchester/menu/editor-capabilities.js:LINE THE TRACKS UP DOWN THE LEFT: every track is given"

  # ---- how conserved one exon is, and which orthologs still have it ----------------
  #
  # All-or-none, and here that matters more than usual. The menu item is the only way in,
  # exon-conservation.js is what it runs, and conservation-for.js is the cache both it and
  # the prompt's own conservation capabilities now go through. Ship the menu without the
  # module and the item dies on a missing file; ship exon-conservation.js without
  # conservation-for.js and every press refetches a minute of Ensembl alignments; ship
  # conservation-for.js without the edited capability list and there are two caches keyed
  # differently, which is the quiet one -- the picture still draws, from the wrong answer.
  install_group "how conserved this exon is, and loading an ortholog that has it" \
    "baja/bio/exon-conservation.js:HOW CONSERVED IS THIS ONE EXON, AND WHICH ORTHOLOGS STILL HAVE IT" \
    "baja/bio/conservation-for.js:THE ALIGNMENTS FOR ONE GENE, FETCHED ONCE" \
    "baja/manchester/menu/menu-factory.js:HOW CONSERVED IS THIS EXON, AND WHICH ORTHOLOGS STILL HAVE IT" \
    "baja/manchester/menu/editor-capabilities.js:LOOKED UP ONCE PER GENE, by baja/bio/conservation-for.js"

  # ---- acceptor competition within a window of the exon's own acceptor -------------
  #
  # All-or-none. The menu item is the only way in and the module is what it runs, so the
  # item without the module is a press that ends in a missing file, and the module without
  # the item is unreachable. Both markers are phrases from comments written for this
  # change, so a stale cached copy of either file cannot pass the served-check.
  install_group "what competes with an exon acceptor, scored across a window" \
    "baja/bio/splicing/acceptor-competition.js:WHAT ELSE COULD BE THE ACCEPTOR, WITHIN A WINDOW OF THE ONE THAT IS" \
    "baja/bio/splicing/acceptor-competition-view.js:THE COMPETITION, FULL SCREEN AND DRAWN" \
    "baja/manchester/menu/menu-factory.js:competing with it while it is intact, by score"

  # The verdict wording and the picture ship together on purpose. The old verdict read
  # "level with a competing site" above "rank 1 of 4" and named no site; the module now
  # names the site and its distance and refuses to rank two saturated scores, and the menu
  # opens the drawing instead of the list. Either half alone leaves the contradiction on
  # screen, so both markers are phrases written for this change.
  install_group "the acceptor competition, drawn full screen and said in words" \
    "baja/bio/splicing/acceptor-competition.js:THE VERDICT HAS TO SAY WHICH SITE AND HOW FAR" \
    "baja/manchester/menu/menu-factory.js:FULL SCREEN, NOT A SIDE PANEL"

  # ---- the same question from a prompt, over whatever exons are in front of you ----
  #
  # All-or-none, and the capability is the half that fails loudest if it ships alone: a
  # registered capability whose module is missing turns a typed request into a crash
  # rather than a refusal. The sweep and its view go together for the same reason the
  # single-exon pair does.
  install_group "acceptor competition from a prompt, across the visible exons" \
    "baja/bio/splicing/acceptor-competition-sweep.js:THE SAME QUESTION ASKED OF MANY EXONS AT ONCE" \
    "baja/bio/splicing/acceptor-competition-sweep-view.js:WHICH EXON IS THE CONTESTED ONE, as a list you can open" \
    "baja/manchester/menu/editor-capabilities.js:WHAT COMPETES WITH AN ACCEPTOR, OVER WHATEVER EXONS ARE IN FRONT OF YOU" \
    "baja/manchester/menu/editor-capabilities.js:VISIBLE MEANS ON THE CANVAS RIGHT NOW, tested rather than assumed"

  # ---- the colours mean one thing each, and say so on the screen -------------------
  #
  # All-or-none across both views on purpose: the whole point of this change is that a
  # colour carries the same meaning in the table as in the drawing. Shipping the key
  # without the table fix, or the other way round, leaves exactly the contradiction it
  # was written to remove.
  install_group "one meaning per colour, written on both views" \
    "baja/bio/splicing/acceptor-competition-view.js:THE COLOURS SAY WHAT THEY MEAN, ON THE SCREEN" \
    "baja/bio/splicing/acceptor-competition-sweep-view.js:ONE MEANING PER COLOUR, THE SAME ONE THE DRAWING USES"

  # ---- the competing acceptors as a layer on the track ----------------------------
  #
  # All-or-none: the button lives in the view and the drawing lives in the layer module,
  # so the view alone is a press that ends in a missing file and the module alone is
  # unreachable. Both markers are phrases written for this change.
  install_group "draw the competing acceptors on the track" \
    "baja/bio/splicing/acceptor-competition-layer.js:THE BAR IS THE CONSEQUENCE, NOT THE SITE" \
    "baja/bio/splicing/acceptor-competition-view.js:ONTO THE TRACK, AND THEN OUT OF THE WAY"

  # ---- a layer is read against the TRACK's x range, not its own data's -------------
  #
  # Two files, one fault. The track sets every layer's screen width to its own width each
  # frame, so a layer built over the span of its data is stretched from that span across
  # the whole track. blast-layer.js had it from the start and nothing saw it, because its
  # test fixture had no xi/xf either.
  install_group "layers are drawn in the track's frame, not their data's" \
    "baja/bio/splicing/acceptor-competition-layer.js:THE LAYER'S X DOMAIN IS THE TRACK'S, NOT THE DATA'S" \
    "baja/bio/protein/blast-layer.js:THE LAYER'S X DOMAIN IS THE TRACK'S, NOT THE HITS'"

  # ---- the exon stability report's refusal path, which raced -----------------------
  #
  # One file, but it must not ship without its marker: the fault is a two-minute hang on
  # a track the run already refused, and it fires only when a millisecond ticks over
  # between two calls, so a stale copy would look fine almost every time.
  install_group "a refusal ends the stability report's wait, whatever the clock did" \
    "baja/bio/splicing/exon-stability-report.js:THE CLOCK STARTS BEFORE THE LAUNCH, NOT AFTER IT"

  # ---- remove the donor and the exon runs on into the next one ---------------------
  #
  # All-or-none across three files: the menu item is the only way in, donor-merge.js is
  # the analysis behind it and apply-donor-merge.js makes the change. The menu without
  # the modules is a press that ends in a missing file; the apply without the analysis
  # has no plan to apply, and that one edits the track, so a half-installed group would
  # be worse than none.
  install_group "remove a donor and merge the exon with the next one" \
    "baja/bio/splicing/donor-merge.js:REMOVE THE DONOR AND THE EXON RUNS ON INTO THE NEXT ONE" \
    "baja/bio/splicing/apply-donor-merge.js:APPLY the donor removal" \
    "baja/manchester/menu/menu-factory.js:Remove donor (merge with next exon)"

  # Exon -> Models -> "BajaCLIP: RBPs that hold this exon in or out". For one exon, the
  # proteins predicted to sit where the ENCODE knockdowns say they move exons, and which
  # way. The directions are a table measured once (tools/research/rbp-splice) and shipped
  # in bajaclip-lib; the binding is BajaCLIP's.
  #
  # All-or-none, because each piece is a dead end without the next. The menu entry opens
  # rbp-direction.js; that posts to rbp-direction.py; that imports bajaclip.direction, which
  # reads the table through weights/__init__.py and loads the model through scan.py's new
  # `name` argument. Any one of them on a box without the others is a menu entry that ends
  # in a missing file or an ImportError.
  #
  # THE v3 WEIGHTS DO NOT RIDE ALONG. *.pt is not in git, so bajaclip_v3.pt reaches the
  # server by being copied into py/bajaclip-lib/bajaclip/weights/. Until it is, the tool
  # still answers: it scores with the bundled v1 model and says on the menu that it did,
  # because the directions were measured with v3 and a silent substitute would not be the
  # same claim. Nothing else on the box changes either way; load_model() with no name is
  # the v1 path it always was.
  install_group "BajaCLIP on an exon: which RBPs hold it in or push it out" \
    "baja/bio/splicing/exon-ai-models.js:WHAT HOLDS THIS EXON IN, OR PUSHES IT OUT" \
    "baja/bio/rbp/rbp-direction.js:WHICH PROTEINS HOLD THIS EXON IN, AND WHICH PUSH IT OUT" \
    "py/bio/rbp/rbp-direction.py:THE DIRECTION IS MEASURED AND THE BINDING IS PREDICTED" \
    "py/bajaclip-lib/bajaclip/direction.py:AND IT HAS TO BE THE ARRANGEMENT, NOT THE COMPOSITION" \
    "py/bajaclip-lib/bajaclip/scan.py:WHICH MODEL IS ASKED FOR BY NAME, AND A MISSING ONE IS NOT SUBSTITUTED" \
    "py/bajaclip-lib/bajaclip/weights/__init__.py:A SECOND MODEL IS NAMED HERE BUT DOES NOT RIDE ALONG" \
    "py/bajaclip-lib/bajaclip/weights/direction_map.v3.tsv:core_splicing_factor"
  # ---- a pasted synthesis quote, read and mapped onto the tracks -------------------
  #
  # All-or-none across four files. The paste branch in manchester/editor.js is the only
  # way in, paste-oligos.js is what it calls, and that calls the parser and the mapper.
  # editor.js shipped alone would call a file that is not there, on every paste.
  install_group "read a pasted synthesis quote and map its oligos to the tracks" \
    "baja/chem/oligo-notation.js:THE BASES ARE NEVER READ BY A MODEL" \
    "baja/chem/map-oligos-to-tracks.js:ONE IMPLEMENTATION OF THE SEARCH, with the index handed in" \
    "baja/chem/place-oligo-compounds.js:THE NOTATION ITSELF, KEPT" \
    "baja/data/paste-oligos.js:THE RESULT IS A PAGE, NOT A PANEL" \
    "baja/data/paste-oligos-view.js:THE PAGE IS PUT DOWN, NOT THROWN AWAY, WHEN YOU GO TO SOMETHING" \
    "baja/chem/select-one-compound.js:SELECT THIS COMPOUND AND NOTHING ELSE" \
    "manchester/editor.js:A SYNTHESIS QUOTE IS NOT PROSE AND IS NOT A SEQUENCE"

  # ---- find or remove duplicate compounds ------------------------------------------
  #
  # All-or-none: the capability is what a prompt finds and the module is what it runs,
  # and this one DELETES compounds, so a registered capability whose module is missing
  # would turn a typed request into a crash rather than a refusal.
  install_group "find or remove duplicate compounds" \
    "baja/bio/duplicate-compounds.js:WHERE THIS AND THE CANVAS PART COMPANY" \
    "baja/manchester/menu/editor-capabilities.js:THE SAME COMPOUND TWICE. Running a walk twice"

  # ---- a track's name tab owns its own press, and says so under the pointer --------
  #
  # All-or-none. track.js paints the hover light from a flag layer-row-press.js sets, so
  # the renderer alone is a light that never comes on and the handler alone is a press
  # that is taken from what is underneath with nothing to show for it.
  install_group "the track name tab owns its press and lights under the pointer" \
    "baja/bio/track.js:UNDER THE POINTER, THE TAB SAYS SO" \
    "baja/manchester/menu/layer-row-press.js:THE PANELS IN THE TOP-LEFT OWN THEIR PIXELS TOO"

  # ---- compound location arrows stand down once the compound is visible ------------
  #
  # All-or-none, and here that is the point: gene-draw.js decides when the arrow goes and
  # oligo.js decides when the sequence label comes back, at the same width on purpose.
  # Ship one without the other and a zoom band appears with no arrow and no label.
  install_group "compound arrows stand down once the compound can be seen" \
    "flexigraph/gene-draw.js:THE NUMBER WAS ANSWERING THE WRONG QUESTION" \
    "flexigraph/oligo.js:THE SAME NUMBER AS THE ARROW'S, and it has to be"

  # ---- a mapped sequence is zoomed to, or offered when it landed in more than one --
  #
  # One file, but the marker matters: without it a stale copy keeps reporting a genomic
  # coordinate and moving nothing, which is indistinguishable from the feature working
  # on a track where the hit happens to be in view already.
  install_group "zoom to a mapped sequence, or pick from the places it mapped" \
    "baja/manchester/menu/paste-sequence-map.js:THE COMPOUND THAT WAS JUST MAPPED, AND NOTHING ELSE"

  # ---- compounds as IDT order codes ------------------------------------------------
  #
  # All-or-none. The menu entry in gene.js is the only way in and export-idt.js is what
  # it runs, so the menu alone is a press that ends in a missing file. This export turns
  # into a purchase order, which is why its refusals matter more than its output: a code
  # missing a modification is a valid order for an unmodified oligo.
  # ---- the ordering strand is the antisense of what the compound binds ------------
  #
  # All-or-none: the accessor decides what "synthesis" means and select-compounds.js is
  # one of the readers that was going round it. Ship one without the other and two
  # places on the same canvas give different answers for the same compound.
  install_group "a single-stranded compound orders as the antisense of its target" \
    "baja/bio/compound-sequences.js:TWO SEQUENCES IN ONE FIELD ARE NOT ONE SEQUENCE" \
    "baja/manchester/select-compounds.js:THROUGH THE ONE ACCESSOR, not off the field" \
    "baja/manchester/menu/track-design-menu.js:sequence IS THE TARGET, synthesisSequence is what you order" \
    "baja/chem/place-oligo-compounds.js:sequence IS THE TARGET and synthesisSequence is what would be ordered"

  # ---- an IDT order is spelled with the strand you would order --------------------
  #
  # The chains in saved files were built from o.sequence back when half the writers put
  # the TARGET there, so a code spelled out of such a chain orders the site the compound
  # binds: a molecule that does nothing, on an order form that looks exactly right. The
  # chemistry now says what each position IS and the synthesis sequence says which base
  # sits in it, and a compound with no ordering strand is not exported at all.
  #
  # gene.js and the compound panel are here because both filled a "synthesis sequence"
  # column from o.sequence when the field was empty, which is the target.
  install_group "an IDT order is spelled with the synthesis sequence" \
    "baja/chem/export-idt.js:two chain spellings in the application" \
    "flexigraph/gene.js:NO FALLBACK TO r.sequence" \
    "baja/manchester/menu/mouse-over-highlight.js:THE ORDERING STRAND, NOT THE FIELD" \
    "baja/bio/compound-sequences.js:TWO SEQUENCES IN ONE FIELD ARE NOT ONE SEQUENCE"

  # ---- a pasted line with two columns in it is two things --------------------------
  #
  # The search split the columns; the compound was then built from the RAW LINE, so its
  # target -- and through generateCompound its synthesis sequence -- was
  # "TGATTCAGTTTATCACTCAG<tab>CTGAGTGATGAACTGAATCA", and its span was the length of the
  # whole line. Nothing downstream could tell that from a long oligo.
  install_group "a pasted line with two columns does not become one oligo" \
    "baja/chem/paste-sequences.js:A PASTED LINE IS NOT A SEQUENCE UNTIL THE COLUMNS ARE OFF IT" \
    "baja/chem/paste-sequences-w.js:A PASTED LINE IS NOT A SEQUENCE UNTIL THE COLUMNS ARE OFF IT" \
    "baja/chem/paste-sequences-without-chemistry.js:A PASTED LINE IS NOT A SEQUENCE UNTIL THE COLUMNS ARE OFF IT" \
    "baja/parsers/sirna-syntax-to-sequence.js:A PASTED LINE IS NOT A SEQUENCE UNTIL THE COLUMNS ARE OFF IT"

  # ---- SynOligo notation: the same order, written so it can be read ----------------
  #
  # An IDT code says /i2MOErC/ where this says (moeC), and it writes a methylated MOE
  # cytosine as the same code as the unmethylated one, so a compound that is ambiguous
  # as an IDT order is unambiguous here. chain-residues.js is the residue reader both
  # exports go through, so the two cannot come to describe different molecules.
  install_group "export compounds as SynOligo notation" \
    "baja/chem/chain-residues.js:RESIDUES, ONE AT A TIME" \
    "baja/chem/export-synoligo.js:COMPOUNDS AS SYNOLIGO NOTATION" \
    "baja/chem/export-idt.js:ONE ROW. Everything needed to CHECK it" \
    "flexigraph/gene.js:the two formats that are ORDERS"

  # ---- the panels in the top left open their options ------------------------------
  #
  # A side menu opens as a title chip that expands on hover, which is right for a menu
  # nobody asked for and wrong for one the user just clicked a panel to get: the chip
  # read "Select..." and the options were a second reach for the same thing. The stats
  # card now opens its items, and the selection card's header and padding open the whole
  # selection's menu instead of consuming the click and doing nothing.
  install_group "the top-left panels open their options on a click" \
    "flexigraph/gene.js:THE OPTIONS, NOT A PILL"

  # ---- one exporter, four shapes, two menus ---------------------------------------
  #
  # The selection menu and the whole-board Oligos menu were each going to carry their
  # own copy of every format, and the one that matters -- an IDT code, which becomes a
  # purchase order -- would have had two implementations with one of them going stale.
  # exportCompounds is the single definition; each menu decides only WHICH compounds.
  install_group "export compounds as IDT, SynOligo, sequences or BED" \
    "flexigraph/gene.js:EXPORT A SET OF COMPOUNDS, IN ONE OF THE FOUR SHAPES"

  # ---- the chain spelling the saved files actually hold ----------------------------
  #
  # A compound's chain on the server is "[moe](T)[sp]", not "moe(T)sp". Both readers
  # matched the bare form only, so a linkage written "[sp]" was read as NO LINKAGE: a
  # fully phosphorothioated gapmer came out of the IDT export with no stars anywhere.
  # That orders the same bases with phosphodiester bonds -- made, shipped, and degraded
  # in serum before it reaches anything, with nothing about the file looking wrong.
  install_group "a bracketed linkage is a phosphorothioate" \
    "baja/chem/chain-residues.js:THE BRACKETED LINKAGE IS THE ONE THAT MATTERED" \
    "baja/chem/structure/idt/idt-format.js:BRACKETED OR BARE: the saved files hold"

  # ---- the download hub had the target in both sequence columns --------------------
  #
  # It read o.sequence and o.synthesisSequence off the compound, and on a minus-strand
  # track generateCompound writes the same string into both: an XLSX with the target
  # twice and the ordering strand nowhere. The name column held the target too.
  install_group "a download names the target and the ordering strand apart" \
    "manchester/io/download-hub.js:THE SEQUENCES, THROUGH THE ONE ACCESSOR" \
    "baja/chem/respell-idt.js:AN IDT CODE, RESPELLED OVER A GIVEN SEQUENCE"

  # ---- a retired model id is one line to fix, not twenty-two -----------------------
  #
  # claude-sonnet-4-5 was retired on 2026-11-30 and the API began answering 404 for it.
  # Every python tool named its own default, so the editor prompt bar died at once.
  # resolve_model now moves a retired id to its successor in one table, which keeps a
  # saved project or a scheduled job that still names the old one working.
  # ---- a parameter the model no longer takes --------------------------------------
  #
  # Moving every caller onto claude-sonnet-5-5 was answered with 400: "`temperature` is
  # deprecated for this model". Every one of those callers is a script with nothing to
  # say about sampling parameters, so the named parameter is dropped and the request is
  # asked again -- the name comes from the error, not from a table that would have to be
  # edited for the next model. The retry has its own budget, so it cannot loop and it
  # happens even with max_retries at 0, which is what the callers here use.
  install_group "a deprecated sampling parameter is dropped and retried" \
    "py/ion-lib/claude_chat.py:A PARAMETER THIS MODEL NO LONGER TAKES"

  # ---- the IDT order file was downloading the target ------------------------------
  #
  # The formatter writes whatever bases the chain holds, and the chain was built from
  # o.sequence when that field held the TARGET: the order file spelled the site the
  # compound binds, with every modification in the right place.
  install_group "the IDT order file spells the ordering strand" \
    "manchester/io/download-hub.js:THE LETTERS ARE THE ORDERING STRAND"

  # ---- the Project Manager --------------------------------------------------------
  #
  # The work of getting one thing done is spread across four apps -- a design in the
  # editor, a workbook of costs in Project, data in Analytics, files in My Files -- and
  # each knows its own file and nothing about the others, so there was nowhere to see
  # what a project IS. This holds PATHS, not copies: a copy is a second version of a
  # design the editor no longer updates. First cut is the shell and the file set; cost,
  # schedule and the compound summary follow, read from the workbook and the design the
  # project already points at.
  #
  # console-shell.js is the look both consoles wear. The vocabulary grew in fundraising
  # while that was the only console and none of it is about fundraising; a second copy
  # would have drifted by the first time either was touched.
  # ---- the Project door on the home screen -----------------------------------------
  #
  # A project is the work itself, as opposed to the apps the work is done in. Until
  # there was a door for it the only way in was to pick an app and remember which file
  # in it belonged to what. "Projects already under way" passes a flag rather than
  # keeping its own list of what exists: two lists of the same files, in two places, is
  # two answers to the same question.
  install_group "start a project from the home screen" \
    "baja/home.js:A PROJECT OPENS AS A DASHBOARD" \
    "project/projects-screen.js:THE CONFIRMATION IS DRAWN IN HERE" \
    "project/dashboard.js:ONE PROJECT, AT A GLANCE" \
    "project/file-kinds.js:WHAT A FILE IS, AND WHAT OPENS IT" \
    "project/console.js:DONE IS THE WAY BACK TO READING IT" \
    "project/console.js:ADD BY KIND, NOT BY BROWSING"

  install_group "the Project Manager, and one console shell under both consoles" \
    "baja/ui/console-shell.js:THE CONSOLE SHELL: the look every full-screen console" \
    "project/console.js:THE PROJECT MANAGER." \
    "project/find-files.js:THE FILES IN AN ACCOUNT THAT MATCH SOMETHING" \
    "project/pick-from-files.js:PICK ONE OF THE ACCOUNT" \
    "fundraise/console.js:THE LOOK COMES FROM baja/ui/console-shell.js" \
    "baja/applications.js:The project itself, as opposed to the workbook"

  # ---- Share opens the sharing dialog ---------------------------------------------
  #
  # The editor's Share printed a URL into an infoPrompt: the owner's own path under the
  # owner's own user name. No copy, no access granted, no email -- it opened for nobody
  # but the person who already had the file. manchester/design-share.js is the dialog
  # the Genome Viewer and the design strategies already use, and it now takes a project:
  # a public view-only link, or a copy and an email per named person. What is shared is
  # what is SAVED, read back with /load-file, because re-serializing the live graph means
  # nulling the canvas and the listeners the way the save routine does.
  install_group "the editor Share button opens the sharing dialog" \
    "baja/manchester/editor-eln.js:SHARE OPENS THE SHARING DIALOG" \
    "manchester/design-share.js:ONE SHARING DIALOG"

  # ---- the modal's text was navy on navy ------------------------------------------
  install_group "the export report is legible on the dark panel" \
    "flexigraph/gene.js:LIGHT TEXT: THE MODAL IS NAVY"

  install_group "a retired model id is mapped in one place" \
    "py/ion-lib/claude_chat.py:MODELS THAT NO LONGER EXIST, AND WHAT REPLACES THEM" \
    "py/ion-lib/claude_usage.py:claude-sonnet-5-5" \
    "py/bio/editor/plan.py:claude-sonnet-5-5" \
    "py/bio/editor/variant-question.py:claude-sonnet-5-5" \
    "py/bio/mirna/published-mirs.py:claude-sonnet-5-5" \
    "py/bio/project/cells-fill.py:claude-sonnet-5-5" \
    "py/bio/project/formula-write.py:claude-sonnet-5-5" \
    "py/bio/project/menu-pick.py:claude-sonnet-5-5" \
    "py/bio/project/rows-annotate.py:claude-sonnet-5-5" \
    "py/bio/project/table-answer.py:claude-sonnet-5-5" \
    "py/bio/project/table-fill.py:claude-sonnet-5-5" \
    "py/bio/project/text-events.py:claude-sonnet-5-5" \
    "py/ssaso/design-report.py:claude-sonnet-5-5"

  # ---- the same list, organized by what you would do about it -----------------------
  #
  # The tool listed proteins by what they do to exons. It now lists them by goal, because
  # an oligo on a protein's site takes away what that protein was doing: block one that
  # holds exons in and this exon is pushed out, block one that pushes them out and it is
  # held in. Each row carries the span an oligo would have to cover and opens a walk over
  # it, and the loader gained a third tier -- a raw direction that the measured eCLIP peaks
  # agree with, where no RBP-specific call was reached.
  #
  # All-or-none, and the halves fail differently if split. The menu label alone promises a
  # grouping the module does not draw. The module alone reads block_gives, site_lo and
  # site_hi off rows the server does not send yet, so every candidate silently lands in
  # neither list and the menu offers nothing. The server script alone sends fields nothing
  # reads. direction.py alone changes which rows the server asks for.
  install_group "blocking a site to push an exon out or hold it in" \
    "baja/bio/splicing/exon-ai-models.js:NOW ORGANIZED BY WHAT YOU WOULD DO ABOUT IT" \
    "baja/bio/rbp/rbp-direction.js:AND THE LIST IS ORGANIZED BY WHAT YOU WOULD DO, NOT BY WHAT THE PROTEIN DOES" \
    "py/bio/rbp/rbp-direction.py:AND WHICH OF THEM IS A SITE AN OLIGO COULD SIT ON" \
    "py/bajaclip-lib/bajaclip/direction.py:BLOCKING ONE OF THESE SITES IS THE POINT OF ASKING"

  # ---- a protein with no measured direction is its own answer, not an empty list ----
  #
  # The menu scored only the protein and region pairs the ENCODE knockdown scan called a
  # direction for, 28 of the 502 in the table, and said "none predicted here" when none of
  # them bound. For SMN2 exon 7 that was the wrong impression from the right data: HNRNPA1
  # is called in the two upstream regions only, so the silencer nusinersen covers, HNRNPA1
  # in the 300 nt downstream, was never scored and the exon came back empty. Every protein
  # is now scored in every region. The ones predicted to be there with no called direction
  # get their own heading with the table auroc beside them and no direction, since none was
  # measured, and the proteins the running model has no head for are named rather than
  # dropped, which matters whenever v1 stands in for v3.
  #
  # All-or-none, and each half fails differently alone. direction.py alone widens what the
  # server asks for and nothing reads the extra rows. The server script alone sends rows
  # the module counts among the candidates, so the headline reports uncalled rows as
  # measured pairs. The module alone reads auroc, lean and no_head off rows the server does
  # not send, and draws a heading over an empty list on every exon.
  install_group "a site with no measured direction is shown as one" \
    "baja/bio/rbp/rbp-direction.js:AND AN EMPTY LIST IS TWO DIFFERENT ANSWERS, SO IT IS NEVER PRINTED AS ONE" \
    "py/bio/rbp/rbp-direction.py:AND THE ROWS WITH NO MEASURED DIRECTION ARE SENT TOO" \
    "py/bajaclip-lib/bajaclip/direction.py:The ONE place that reads a sign off an auroc"
fi


  # ---- a file opens beside the project, not instead of it -------------------------
  #
  # Opening a file replaced the project page with the editor, so in the console it had
  # to refuse outright -- "Save the project before opening a file" was the button's whole
  # behaviour for anybody who had typed anything. A tab leaves the project exactly as it
  # was, edits and all.
  #
  # And Remove stopped asking. It asked through baja/lib/confirm.js, whose modal fallback
  # renders UNDER a fixed overlay, so the question was invisible and the button looked
  # dead -- the third time that trap has been walked into from one of these screens.
  # Removing a file from a project deletes nothing, so there was nothing to ask.
  install_group "a project file opens in a new tab, and Remove works" \
    "project/file-kinds.js:A NEW TAB, NOT THIS ONE" \
    "project/console.js:REMOVING IT FROM THE PROJECT IS NOT DELETING IT, and that is why this"

  # ---- build and edit the schedule as a gantt chart -------------------------------
  #
  # The fundraising console has drawn stages on a calendar with costs and milestones for
  # a while. A project wants that picture, so project/gantt.js writes the SAME plan object
  # and fundraise/plan-view.js draws it unchanged: one definition of what a plan is, one of
  # how it looks, and a project already scheduled is not scheduled again to raise money
  # against it.
  #
  # Two things the renderer learned, both additive -- a plan without them draws as before:
  # how far along a stage is (drawn faint at full length with the finished share solid over
  # it, because shortening the bar would read as a shorter stage), and where today is,
  # which is the only thing that makes a part-filled bar mean anything.
  #
  # Dates are midday UTC. A stage starts on a DAY but a plan carries instants, and midnight
  # read as UTC lands every date on the day before throughout the Americas -- a bug nobody
  # reports because it reads as a typo.
  install_group "build and edit a project schedule as a gantt chart" \
    "project/gantt.js:BUILD AND EDIT A PROJECT" \
    "fundraise/plan-view.js:HOW FAR ALONG A STAGE IS, when whoever built the plan said" \
    "fundraise/plan-view.js:WHERE TODAY IS" \
    "project/console.js:A SCHEDULE IS WORTH DRAWING" \
    "project/dashboard.js:Schedule and cost"


  # ---- Save is on the schedule screen ---------------------------------------------
  #
  # It offered only "Use this schedule", which handed the plan back to the project
  # console and left it unsaved there: the work was done, the chart was right, and
  # nothing on the screen said that closing the tab would lose all of it. The second
  # press was on another screen and invisible from this one.
  install_group "the schedule screen saves the project itself" \
    "project/gantt.js:SAVE IS ON THIS SCREEN, not two screens away" \
    "project/console.js:WRITING THE PROJECT, with no screen of its own attached"

  # ---- the consoles on a phone ----------------------------------------------------
  #
  # These screens are built as HTML strings with inline styles, and an inline style
  # cannot be overridden by a rule in a sheet -- which is fine until a phone, because a
  # media query is the only way to say "below this width, differently" and an inline
  # style has nowhere to put one. So the few things that must change on a narrow screen
  # are driven from classes defined once in the shell.
  #
  # In the order of how much each mattered:
  #
  #   16px fields. Mobile Safari zooms the page in when a field smaller than 16px takes
  #   focus and does not zoom back out. Every form here used 14px, so every tap on every
  #   box left the page zoomed and scrolled sideways.
  #
  #   A flex item will not shrink below its content unless told it may. Each console puts
  #   one column in the body with a basis of 460px; min-width defaults to min-content, so
  #   the column refused to come down to a phone's width and took the screen with it.
  #
  #   The schedule's stage row needs 740px, so % done and the move and remove buttons ran
  #   off the right edge: a stage could be typed but not moved or removed, and nothing
  #   said why. It is now a row of columns the sheet turns into a stack of named fields.
  #
  # And a date with no time keeps its day. "2026-09-29" parses as midnight UTC, so read
  # in the reader's own zone it came out as 28 September everywhere west of London: a
  # project typed as started on the 29th said the 28th back to whoever typed it.
  install_group "the consoles work on a phone" \
    "baja/ui/console-shell.js:THESE SCREENS ARE WRITTEN IN INLINE STYLES" \
    "baja/ui/console-shell.js:A DATE WITHOUT A TIME IS A DAY, AND STAYS THAT DAY" \
    "project/gantt.js:SIX COLUMNS ON A DESKTOP, A STACK OF NAMED FIELDS ON A PHONE" \
    "project/pick-from-files.js:The native file input draws a light grey system button" \
    "project/console.js:class=\"cs-stack\" style=\"display:flex;gap:12px;flex-wrap:wrap;" \
    "project/projects-screen.js:NOT cs-stack ANY MORE"

  # ---- a project says where it has got to, in one line ----------------------------
  #
  # Saving a project now writes a one-line summary, shown at the top of the project page
  # and in the list of projects.
  #
  # THE ORDER IS THE WHOLE POINT. project/status-note.js reads the project and works out
  # where it stands with NO MODEL INVOLVED: positions filled, what the schedule says,
  # which stage today falls in, what is late. It then compares that against the status
  # the LAST sentence was written from, which the note carries with it -- so "what
  # happened last time" is the difference between two snapshots of the same facts, not a
  # model's recollection. Only then is a model asked to read those facts aloud.
  #
  # The line sits where a reader stops reading and starts believing, so: every figure in
  # it is in the status object stored beside it, the prompt forbids rounding "70% done"
  # into "nearly finished" and forbids judgement and advice, and the line is marked as
  # written by a model rather than shown as something the project measured.
  #
  # An unreachable model costs the writing and nothing else: the save already happened,
  # the status object is still right, and the screens fall back to a plainer line
  # assembled from it.
  install_group "a project summarizes where it has got to when it is saved" \
    "project/status-note.js:WHERE A PROJECT HAS GOT TO, AS A FACT AND THEN AS A SENTENCE" \
    "py/bio/project/status-line.py:THE FACTS ARE WORKED OUT BEFORE THIS RUNS" \
    "project/console.js:THE ONE-LINE SUMMARY, BUILT AFTER THE SAVE AND NEVER BEFORE IT" \
    "project/console.js:CALLED A DESCRIPTION, NOT A SUMMARY" \
    "project/dashboard.js:WHERE IT STANDS, FIRST" \
    "project/projects-screen.js:WHERE IT HAS GOT TO, in the project"


  # ---- the file row's role dropdown IS the positions ------------------------------
  #
  # It offered Primary design, Design, Workbook, Analytics, Report, Data, Other -- a
  # vocabulary invented before Status existed. Two inches below it the same page asked
  # the same question in different words: which file is the primary screen, the
  # dose-response, the order that went out. A file could be marked Analytics here and
  # be nothing at all down there, with nothing reconciling the two.
  #
  # So the positions are the roles. Choosing one fills that position, dated, and the
  # Primary button goes the same way rather than setting a field and a word by hand.
  # Workbook and Analytics are gone: neither named a question anybody asks of a
  # programme, which is why nothing ever read them.
  install_group "a file row names one of the project positions, not its own vocabulary" \
    "project/console.js:WHAT A FILE IS FOR, FROM ONE LIST"

  # ---- the primary design is not in the dropdown ----------------------------------
  #
  # Every other position is set from the role dropdown and nowhere else, but that one
  # has had its own control on the same row all along: the Primary badge, which marks
  # and unmarks it. Offering it in the dropdown too put one statement in two places on
  # a single row, which is what consolidating the list was for.
  #
  # A file that already IS the primary design shows that in the select as a value it
  # cannot be changed from -- otherwise the select falls back to its first option and
  # quietly reassigns the file on the next change.
  install_group "the primary design is marked by its badge, not by the dropdown" \
    "project/console.js:NOT THE PRIMARY DESIGN, in either"

  # ---- adding a file starts with what it is for -----------------------------------
  #
  # The files section had two buttons: "Add Design", and "Add another file" which
  # showed every file in the account on the theory that the person knows which
  # extensions count. It is now one dropdown: say what the file is for and the chooser
  # searches for the files that could be it. One more choice, several fewer things to
  # read, and the upload sits in the same place.
  #
  # Each entry names its own file type, in project/slots.js beside the positions, so
  # the Add dropdown and the role dropdown on a row cannot disagree about what a design
  # or an order is. A design is .baja or .design; an order, a screen, a dose-response
  # and raw results are CSVs or spreadsheets (.tsv and .xls are those same two formats
  # under other extensions, and a chooser that refuses the file somebody is looking
  # straight at is the failure this screen exists to avoid); a report is a PDF; Other is
  # anything with an extension.
  #
  # "Data" is gone. Every table in a programme is already one of the positions -- the
  # order, the screen, the dose-response, the raw results -- so it named nothing the
  # others did not, and a file filed under it was one nobody could find from the
  # question they were asking.
  install_group "adding a file starts from what it is for, and offers only those files" \
    "project/slots.js:WHAT A RESULT ARRIVES AS" \
    "project/slots.js:THINGS A PROJECT CARRIES THAT ANSWER NO POSITION" \
    "project/console.js:WHAT A FILE IS FOR DECIDES WHICH FILES ARE OFFERED" \
    "project/console.js:ONE CONTROL: say what you are adding" \
    "project/console.js:NO HEADING AND NO EXPLANATION" \
    "baja/ui/console-shell.js:A TITLE IS OPTIONAL"

  # ---- Status is a comment, and the summary reads the chart, the files and it ------
  #
  # Status was five named positions, one row each. Two things wrong: what a file is FOR
  # is already said on the file itself, in the role beside it, so the positions were a
  # second rendering of the same facts; and none of it was status -- a position being
  # filled says a file exists, not how the work is going.
  #
  # What nothing else on the page can work out is the sentence somebody would say out
  # loud: the assay drifted, the vendor slipped a week, we are waiting on the ethics
  # board. The chart has the dates and the files have the artifacts, so the comment is
  # the only place for what neither of them knows.
  #
  # The summary at the top now reads exactly those three: the Gantt chart with its
  # milestones placed against today, the files with what each is for, and the comment.
  # It is told never to contradict the comment -- the person who typed it knows
  # something the chart does not -- and to prefer a milestone to a stage, because a
  # milestone is what a programme is measured by.
  install_group "Status is a comment, and the summary reads the chart, files and comment" \
    "project/console.js:STATUS IS A COMMENT NOW, not a list of positions" \
    "project/dashboard.js:STATUS IS A COMMENT, in the owner" \
    "project/status-note.js:THE FILES, AND WHAT EACH ONE IS FOR" \
    "project/status-note.js:MILESTONES, SORTED AND PLACED AGAINST TODAY" \
    "py/bio/project/status-line.py:THE OWNER" \
    "py/bio/project/status-line.py:MILESTONES ARE WHAT A PROGRAMME IS MEASURED BY"

  # ---- a status object saved by an older version ----------------------------------
  #
  # THIS BROKE THE PROJECTS PAGE. The status object used to carry `files` as a COUNT
  # with a `positions` array beside it; it now carries `files` as a list and no
  # positions. Every project saved before that has the old shape in doc.note.status,
  # and plain() went straight to st.files.slice -- "(st.files || []).slice is not a
  # function" -- which threw while drawing the row, took the whole list with it, and
  # left the page on "Reading your folders..." for ever with the error only in the
  # console: the one project at fault invisible and the ones that were fine gone too.
  #
  # A stored object is a record written by whatever version was running that day, so
  # every read of one now goes through readStatus: a field of the wrong type is treated
  # as absent rather than trusted into a method call, and what cannot be recovered is
  # not invented (an old status recorded that there were three files, not which three).
  #
  # And the drawing is survivable either way: the banner never throws, a row that
  # cannot be drawn is one broken row with its Open button, and a render that fails
  # says so instead of leaving the page mid-load.
  install_group "an older saved status cannot take the projects page down" \
    "project/status-note.js:THIS IS WHAT BROKE THE PROJECTS PAGE" \
    "project/status-note.js:ONE BAD PROJECT MUST NOT TAKE THE LIST DOWN" \
    "project/projects-screen.js:PER ROW, so one project that cannot be drawn" \
    "project/projects-screen.js:THE LAST THING THIS SCREEN DOES"

  # ---- groups: named lists of people, so an address is typed once -----------------
  #
  # A group is a list of addresses under a name, kept in the owner's own file. Sharing a
  # project with one shares it with every address in it; WHICH KIND of sharing that is
  # gets chosen per project (project/share-how.js): one project everybody edits, or a
  # copy each.
  #
  # The server does check the list -- /share-with writes each member into the shared
  # folder's .share file and /collab/save refuses a caller the list does not name -- so
  # it is a real lock on a real file. What it cannot do is prove who is at the door: a
  # request carries the address it CLAIMS, so somebody who knows a member's address
  # could present it. A lock that accepts a name rather than a key, and share-how.js
  # says so to the person deciding what to put in a shared project.
  # ---- groups are global, and a name is the group --------------------------------
  #
  # They were each person's own file. Two people could each have a "VRI" and neither saw
  # the other's projects in it. The server now holds them, one file per group, and these
  # screens read and write that: there is no local document to save, and no rename,
  # because the name IS the group.
  # ---- the work itself, on the home page ------------------------------------------
  #
  # The four doors said what this application can do and nothing about what is in it, so
  # somebody coming back to a project went through Project, then Projects already under
  # way, to find out which one. The three the projects page would put at the top are on
  # the splash page now, in the same order, each with a small chart of its schedule where
  # there is one -- the stages as thin tracks, the milestones as marks, and today, which
  # is the whole point: a thumbnail without it is a picture of a schedule rather than of
  # where the work has got to. Pressing one opens that project.
  #
  # The thumbnail lives beside the full plan view, sharing its cleaning and its rule about
  # what a faint bar means, so the small chart and the one it links to cannot disagree.
  # ---- a variant that is already on a track ---------------------------------------
  #
  # Naming a variant asked "Put it on which track?" whether or not that variant was
  # already sitting on one of the tracks in front of the person, so the only way to find
  # out was to add a second copy and notice. A track carrying the same change twice has
  # every count wrong by one and two markers on the same base.
  #
  # The copies already there are offered as somewhere to GO, before adding is offered.
  # The matching sees through notation -- R237W and p.Arg237Trp are one change -- because
  # what is on a track was written by whatever put it there and almost never in the words
  # somebody now types.
  # ---- deleting a variant says whether it was deleted -----------------------------
  #
  # The Delete item called track.removesnp(snp) inside a catch that swallowed
  # everything, then reported "Deleted ... Undo restores it" unconditionally. removesnp
  # matches by identity and said nothing when it found nothing, so a variant that is not
  # the object in THAT track's array -- which is what happens on an mRNA drawn beside its
  # gene, where the menu is given the track under the pointer -- was never removed and
  # the message said it had been.
  #
  # removesnp reports now, the menu looks for the track that actually holds the variant,
  # and the success message sits behind that answer. Still matched by identity: two
  # different changes at one base are two variants, and matching more loosely to find
  # something to delete would delete the wrong one.
  # ---- merge a variant with its duplicate, from the marker ------------------------
  #
  # Loading ClinVar over a track that already carries it leaves two lollipops on one
  # base. The bulk de-duplicator was the only way to deal with it and acts on the whole
  # canvas, which is a lot to reach for when the duplicate is the one under the pointer.
  #
  # Offered only when another variant on that track really is the same change -- position,
  # kind, reference and alternate, the definition the de-duplicator already uses. Two
  # DIFFERENT changes at one base are two variants.
  #
  # And it MERGES rather than only removing: everything the dropped copies know is filled
  # into the blanks on the one that is kept. The module said de-duplicating never costs an
  # annotation, and it did -- a ClinVar record has the clinical call, a described change
  # has somebody's words in its comment, and keeping the richer copy threw the note away.
  # Only into blanks, so a field the copies disagree about keeps the keeper's value.
  install_group "merge a variant with its duplicate from the marker" \
    "baja/manchester/menu/snp-menu.js:THE SAME CHANGE, ON THE CANVAS TWICE" \
    "baja/bio/variants/remove-duplicate-variants.js:WHAT THE COPIES BEING DROPPED KNOW IS CARRIED ACROSS FIRST" \
    "baja/bio/variants/remove-duplicate-variants.js:ONLY THE SET THE CALLER ASKED ABOUT"

  install_group "deleting a variant says whether it was deleted" \
    "baja/bio/track.js:RETURNS WHETHER IT ACTUALLY REMOVED ONE" \
    "baja/bio/track-flexi.js:RETURNS WHETHER IT ACTUALLY REMOVED ONE" \
    "baja/bio/track-composite.js:Whether ANY of them held it" \
    "baja/manchester/menu/snp-menu.js:WHETHER IT WAS ACTUALLY REMOVED DECIDES WHAT IS SAID" \
    "baja/bio/variants/remove-duplicate-variants.js:removesnp matches by identity and used to return"

  install_group "go to a variant that is already on a track, rather than adding it twice" \
    "baja/data/variant-search.js:IS THIS CHANGE ALREADY ON A TRACK" \
    "baja/manchester/menu/editor-capabilities.js:THE COPIES OF A NAMED CHANGE THAT ARE ALREADY ON A TRACK" \
    "baja/manchester/menu/editor-capabilities.js:WHAT IS ALREADY ON A TRACK COMES FIRST"

  install_group "the three projects to pick up, with their schedules" \
    "fundraise/plan-view.js:THE SAME PLAN, SMALL ENOUGH TO SIT ON A TILE" \
    "fundraise/plan-view.js:A ROW IS THE SAME THICKNESS WHATEVER THE PLAN" \
    "baja/home.js:THE THREE PROJECTS MOST LIKELY TO BE WANTED, WITH THEIR SCHEDULES" \
    "baja/home.js:ONE PROJECT, BY PATH" \
    "baja/home.js:A PROJECT IN A GROUP IS ONE OF THIS PERSON"

  install_group "groups are global and their names cannot clash" \
    "project/groups.js:THE GROUPS ARE GLOBAL, AND THE NAME IS THE IDENTITY" \
    "project/groups.js:the groups somebody already had, before they were global" \
    "project/groups-screen.js:THERE IS NOTHING TO SAVE ANY MORE" \
    "project/groups-screen.js:WHAT THE GROUP IS WORKING ON, on the row itself" \
    "project/groups-screen.js:WHOSE GROUP IT IS" \
    "project/groups-screen.js:DELETE ONLY ON A GROUP THIS PERSON MADE" \
    "project/projects-screen.js:ONE CALL, AND THE GROUP IS THE SERVER"

  install_group "groups of people to share a project with" \
    "project/groups.js:NAMED LISTS OF PEOPLE, SO AN ADDRESS IS TYPED ONCE" \
    "project/groups-screen.js:THE GROUPS SCREEN: named lists of people" \
    "project/projects-screen.js:SHARING A PROJECT WITH A GROUP" \
    "manchester/design-share.js:addresses to start with in the To box"

  # ---- one project, shared, with edits going into it ------------------------------
  #
  # Sharing was described as "each person gets their own copy", and that was not the
  # server's doing. /share-with keeps ONE file under the owner's folder, writes the
  # recipient's address into that folder's .share list, and hands the recipient a
  # pointer to it; /collab/save writes that one file in place after checking the list,
  # refuses a view-only share, and tells the others it changed. The copy behaviour came
  # from the CLIENT: the console saved through /save-user-data, which derives the folder
  # from whichever account asked, so the second person's edits landed in their own files
  # and the first person never saw them.
  #
  # A shared project now saves back to the file it came from. Two people editing one
  # file means the second save must not eat the first, so the file is re-read
  # immediately before writing and the save is refused if it moved, naming who moved it
  # and saying the work is still on screen. Refused rather than merged: a project holds
  # a schedule, a file list and somebody's note, and a merge that guessed which half to
  # keep would look like success. Check-then-write is two requests and not a
  # transaction, so this makes the overwrite rare rather than impossible; the server is
  # where it could be made impossible.
  #
  # A copy is still a copy: both arrive as a pointer to the same file, so the DOCUMENT
  # records which kind it was and a copy saves into the reader's own files.
  #
  # And the choice is asked before the addresses, because calling both of them "sharing"
  # is how somebody ends up waiting for edits that are never coming. The screen is plain
  # about what the member list is: the server does check it before letting anybody
  # write, so it is a real lock, but a request carries the address it CLAIMS -- a lock
  # that accepts a name rather than a key.
  install_group "a project can be shared to work on together, with edits going into one file" \
    "project/console.js:WHERE THE FILE ACTUALLY LIVES, WHICH IS NOT ALWAYS WHERE IT WAS OPENED FROM" \
    "project/console.js:TWO PEOPLE EDITING ONE FILE: THE SECOND SAVE MUST NOT EAT THE FIRST" \
    "project/console.js:A COPY IS NOT THE SHARED FILE" \
    "project/console.js:WHOSE PROJECT THIS IS, when it is not the reader" \
    "project/share-how.js:WHICH KIND OF SHARING, ASKED BEFORE THE ADDRESSES" \
    "project/projects-screen.js:TWO WAYS TO SHARE, AND THEY ARE DIFFERENT THINGS" \
    "project/groups-screen.js:THERE ARE TWO WAYS TO SHARE AND THEY ARE DIFFERENT THINGS"

  # ---- a saved group vanished, and Cancel did not cancel --------------------------
  #
  # A group saved fine and was gone the moment the screen asked for it back. The save
  # works because /save-user-data builds the folder itself from `user` and `spath`; the
  # load asked for '/<the email, URI-encoded>/groups/groups.json', and no such folder
  # exists. A user's folder is named by encodeEmail(), which is AES with a server-side
  # key: a client cannot compute it. What /load-file does with key:'user' is SUBSTITUTE
  # -- a path containing '/myfiles/' has that replaced with the caller's own folder --
  # so '/myfiles/...' is how a client names its own file.
  #
  # The symptom was silence: a missing file answers with a refusal-shaped body, which
  # load() reads as "no groups yet", correct for a first run and indistinguishable from
  # asking in the wrong place.
  #
  # Two more from the same screen. Cancel on the group list carried on to the share
  # dialog anyway, which is a button that does not do what it says. And the group step
  # was shown even with no groups, so "Work on it together" on a fresh account landed on
  # a page headed "No groups yet" whose only button was Cancel; it is skipped now, the
  # new-group box is on the picker too, and there is a way past it for sharing with
  # somebody who is in no group.
  install_group "a group survives being saved, and Cancel cancels" \
    "project/groups.js:THE PATH THE SERVER UNDERSTANDS, WHICH IS NOT ONE WITH AN EMAIL IN IT" \
    "project/projects-screen.js:CANCEL MEANS CANCEL" \
    "project/projects-screen.js:THE GROUP STEP IS SKIPPED WHEN THERE ARE NO GROUPS" \
    "project/groups-screen.js:THE BOX IS HERE WHEN PICKING TOO" \
    "project/groups-screen.js:AND A WAY PAST IT"

  # ---- the share dialog must not contradict the button that opened it -------------
  #
  # Reported as "these two buttons are reversed", and they were not: the chooser
  # resolved 'together' for Work on it together and 'copy' for Send a copy, every time.
  # The NEXT screen said "Each person gets their own copy and an email with the link" to
  # everybody -- true of a design strategy, and a flat contradiction of the button just
  # pressed on a project shared to work on together. A screen that contradicts the one
  # before it is a wiring bug as far as anybody using it is concerned.
  #
  # The heading and that line are the caller's to say now, with the old wording as the
  # default so a design strategy and a genome still read correctly.
  install_group "the share dialog says which kind of sharing it is" \
    "manchester/design-share.js:WHAT THIS SECTION DOES IS THE CALLER" \
    "project/projects-screen.js:THE DIALOG MUST NOT CONTRADICT THE BUTTON THAT OPENED IT"

  # ---- a project in a group is open to everybody in it ----------------------------
  #
  # That is what putting it there means. The group carries the list of its projects;
  # one /share-with per address both GRANTS the access (the server writes each address
  # into the shared folder's .share file, and /collab/save refuses anybody that file
  # does not name) and SENDS the mail. One call, both jobs, which is why there is no
  # separate notification step to go wrong. Sharing a project with a group therefore
  # needs no dialog at all: the addresses are known, so it goes on the list and every
  # member is shared with and emailed, reported one at a time because twenty members is
  # twenty round trips and a screen that goes quiet looks broken.
  #
  # Somebody who joins afterwards is caught up on what the group already has, at the
  # moment they are added, while the person adding them is watching.
  #
  # TAKING A PROJECT OUT DOES NOT TAKE BACK THE ACCESS. The server grants by writing to
  # .share and has no route that removes one again, so nothing the client can call
  # un-grants it. Taking it out stops the project being shared to anybody who joins
  # later; the people already named keep what they were given, and the screen says so.
  # Saying "removed" and leaving it open would be the worst outcome available. A revoke
  # route on the server is the change that would make removal mean what it says.
  install_group "a project in a group is shared with everybody in it, and they are told" \
    "project/group-share.js:GIVING A GROUP A PROJECT, AND TELLING THEM" \
    "project/groups.js:THE PROJECTS THE GROUP WORKS ON" \
    "project/groups.js:TAKING A PROJECT OUT OF A GROUP DOES NOT TAKE BACK THE ACCESS" \
    "project/projects-screen.js:A GROUP MEANS EVERYBODY IN IT" \
    "project/projects-screen.js:WHICH GROUPS IT IS IN" \
    "project/projects-screen.js:ASSIGNING A GROUP FROM THE ROW" \
    "project/groups-screen.js:CATCHING A NEW MEMBER UP ON THE GROUP" \
    "project/groups-screen.js:SAID PLAINLY, BECAUSE"

  # ---- the Groups button did nothing on an account with no projects ---------------
  #
  # It was wired inside paint(), which runs at the END of render() -- and render()
  # returned early when there were no projects, before reaching it. So on exactly the
  # account that has no projects yet, which is the one most likely to be setting up a
  # group, the button did nothing at all. The head bar is not redrawn by show() either,
  # so binding it per render was wrong even where it worked: paint() is for the rows
  # show() has just written. It is wired once now, beside Back and Start a project, and
  # the empty branch paints anyway so the next thing added to paint() does not find the
  # same trap waiting.
  install_group "the Groups button works with no projects" \
    "project/projects-screen.js:THE HEAD BAR IS WIRED ONCE, HERE, WITH THE OTHER TWO"

  # ---- administering subscriptions ------------------------------------------------
  #
  # Adding and removing subscriptions, for one person or a whole domain.
  #
  # THE GATE IS ON THE SERVER AND IT IS A VERIFIED SESSION. The check in applications.js
  # decides only whether the entry is worth drawing: the module is one anybody can run,
  # and a browser is the one place a client-side check is trivially removed. What
  # refuses is /admin/subscriptions, which reads the HMAC session the server itself
  # minted and answers 403 to a caller who merely SAYS they are the administrator --
  # everything else in that server identifies people by the address a request claims,
  # which is a one-line curl away from anybody granting themselves a subscription.
  #
  # SO THIS SCREEN DOES NOTHING UNTIL THE SERVER SIDE IS DEPLOYED, and the server side
  # needs sessions being minted, because before that there is nothing to verify and
  # every call is refused. That is the correct failure -- closed -- and the screen says
  # so rather than leaving somebody to guess. The server work is in baja-server
  # (branch session-identity): the session change, the admin routes, and the
  # subscriptions/<domain>/_domain.json fallback that makes a whole domain possible.
  # The administrators are a list they keep themselves (config/admins.json on the
  # server, seeded with jeffmilto@gmail.com when it does not exist -- never with
  # whoever asked first, which would be a land grab). One role: anybody on it can add
  # and remove subscriptions AND administrators, so anyone added can remove whoever
  # added them, which the screen says above the box. The last administrator cannot be
  # removed, because an empty list is a system nobody can administer.
  #
  # The way in is a tile on the home page that ASKS the server (/admin/whoami) rather
  # than carrying a name of its own: a hard-coded address would mean a deploy every
  # time somebody was added, and would disagree with the server in the meantime.
  install_group "the subscriptions admin screen" \
    "admin/subscriptions.js:SUBSCRIPTIONS: WHO HAS ONE, AND FOR WHAT" \
    "admin/subscriptions.js:THREE STATES, NOT TWO" \
    "admin/admins.js:WHO MAY ADMINISTER SUBSCRIPTIONS" \
    "admin/admins.js:AND THE GATE IS THIS FILE, NOT A SESSION" \
    "admin/subscriptions.js:Write <b>all</b> in Apps for every app" \
    "baja/home.js:ADMINISTRATION, FOR THE PEOPLE WHO DO IT" \
    "baja/applications.js:NO ADMINISTRATOR LIST HERE"

  # ---- the admin screens say what went wrong -------------------------------------
  #
  # The Subscriptions screen reported "Could not read them: [object Object]". GETJSON and
  # POSTJSON resolve on a non-2xx rather than rejecting and hand back Angular's
  # HttpErrorResponse, whose body is nested under .error; both screens were stringifying
  # that object. The three ordinary failures here -- a server installed without these
  # routes, no verified session because the Angular build was not installed, and an
  # account that is not an administrator -- all looked identical.
  #
  # One reader now digs out the server's own words and names which of those it is.
  install_group "the admin screens say what went wrong instead of [object Object]" \
    "admin/call.js:ONE ADMIN REQUEST, AND A READABLE SENTENCE WHEN IT FAILS" \
    "admin/subscriptions.js:THE MESSAGE COMES FROM admin/call.js AND IS ALREADY A WHOLE SENTENCE" \
    "admin/admins.js:ASK whoami ONLY WHEN THE SERVER ACTUALLY REFUSED"

  # ---- the account folder id is not shown in a file path -------------------------
  #
  # Every path begins with the account's folder id: the address AES-encoded, sixty-four
  # characters of hex, identical on every row. It was taking the width that the part
  # somebody reads needs. One definition of what to show, replacing a copy in each of two
  # screens, which is how a third gets written.
  #
  # The same render turned up a second fault it had been hiding: a role the dropdown no
  # longer offers -- the Workbook and Analytics taken out of it, or the primary design,
  # which the badge marks instead -- made the select fall back to its FIRST option, so the
  # row read as something the file was not and the next change to it made that true.
  install_group "a file path without the account folder id, and a role the list dropped" \
    "project/file-kinds.js:WHERE A FILE IS, AS SOMEBODY WOULD SAY IT" \
    "project/console.js:It is sixty-four characters of hex, identical on" \
    "project/console.js:A ROLE THE LIST DOES NOT OFFER IS STILL SHOWN" \
    "project/find-files.js:the address encoded, sixty-four characters of hex" \
    "project/projects-screen.js:From project/file-kinds.js, which is where this lives now"

  # ---- the projects page: what order, and moving a row ---------------------------
  #
  # Most recently saved first was the only order. A list of twenty projects is read for
  # different reasons -- what is running, what is finished, where is the one called SPTLC2
  # -- and the save date answers none of them. Order by Status, Name, Recently saved, or a
  # hand-made order kept as a list of paths in the account, which is the one the others
  # cannot approximate.
  #
  # Up and down rather than drag: this screen is used on a phone, where a long-press drag
  # fights the page scroll and a drop between two rows has to be guessed at.
  #
  # The states themselves were written out in the console dropdown and read as a bare
  # string on the projects page, so sorting by state first meant deciding what the states
  # are. Two words changed with that move -- Planning became Potential and Stopped became
  # Deprecated -- and old documents are mapped on the way in rather than migrated.
  install_group "order the projects page by status or by hand" \
    "project/states.js:WHAT STATE A PROJECT IS IN, AND IN WHAT ORDER STATES COME" \
    "project/order.js:THE ORDER SOMEBODY PUT THEIR PROJECTS IN" \
    "project/projects-screen.js:HOW THE LIST IS ORDERED, AND IT IS NOT ONE ANSWER" \
    "project/projects-screen.js:ONE MENU, NOT SIX BUTTONS" \
    "project/projects-screen.js:NO VISIBLE LABEL EITHER" \
    "baja/ui/console-shell.js:ONE MENU ON A ROW, INSTEAD OF A RANK OF BUTTONS" \
    "project/console.js:FROM project/states.js, WHICH IS WHERE THE STATES LIVE" \
    "project/dashboard.js:THROUGH project/states.js, LIKE THE OTHER TWO SCREENS"

  # ---- a filename in the status line is said to be a file ------------------------
  #
  # A bare filename dropped into a sentence reads as the name of a thing that was done:
  # "SPTLC2-ko-rerun.xlsx" looks like a rerun somebody performed rather than a spreadsheet
  # somebody attached, and nothing in the sentence tells the reader which. The role is the
  # better qualifier where there is one. In the prompt and in the plain fallback both,
  # because the fallback is what a reader sees whenever the model cannot be reached.
  install_group "a filename in the status line is said to be a file" \
    "project/status-note.js:A FILENAME NEVER STANDS ON ITS OWN IN A SENTENCE" \
    "py/bio/project/status-line.py:A FILENAME IS NEVER LEFT TO STAND ON ITS OWN"

  # ---- a PDF can be uploaded -----------------------------------------------------
  #
  # The Report position searches the account for PDFs. The upload control beside that
  # list offered a fixed set of text extensions, so its system picker would not show a
  # PDF, and anything that got through was refused: /save-user-data writes
  # fs.writeFileSync(path, '' + value), a UTF-8 string, which turns a PDF into a file of
  # the right name and the wrong bytes.
  #
  # /upload was already there and is binary-safe -- multipart, parsed with formidable,
  # written from a Buffer, chunked with a size check before the .part is renamed into
  # place. Nothing on the server changed. Text keeps the simpler route: one request, and
  # no temporary file left behind if the tab closes.
  #
  # What the system picker offers is now read off the same pattern that searches the
  # account, so the two cannot disagree again, and what a position asks for is checked
  # before anything is sent -- a .txt could previously be uploaded into a position that
  # only lists designs and would then sit there as the project.
  install_group "upload a PDF for a report" \
    "project/upload-file.js:A FILE OFF THE COMPUTER AND INTO THE ACCOUNT, BYTE FOR BYTE" \
    "project/pick-from-files.js:TWO ROUTES, CHOSEN BY WHAT THE FILE ACTUALLY IS" \
    "project/pick-from-files.js:TWO LIMITS, BECAUSE THERE ARE TWO ROUTES" \
    "project/slots.js:WHAT THE SYSTEM FILE PICKER SHOULD OFFER" \
    "project/console.js:WHAT THE SYSTEM PICKER OFFERS, AND WHAT TO SAY WHEN THE WRONG KIND IS"

  install_group "one bookmark panel: corner, bottom panel or a main window" \
    "baja/manchester/menu/bookmark-panel.js:THE ONE BOOKMARK PANEL" \
    "baja/manchester/menu/bookmark-panel.js:in any of THREE HOSTS" \
    "baja/manchester/menu/bookmark-nav.js:one face of baja/manchester/menu/bookmark-panel.js" \
    "baja/manchester/modal/show-bookmarks.js:THE OLD BOOKMARK WINDOW, RETIRED INTO THE PANEL" \
    "baja/manchester/menu/editor-capabilities.js:CAMERA POSITIONS kept with the design" \
    "baja/manchester/menu/editor-capabilities.js:THE CORNER IS WHAT A PLAIN REQUEST MEANS" \
    "manchester/editor.js:THE PANEL SAVES NOW" \
    "baja/manchester/menu/bookmark-panel.js:THERE ARE TWO BOOKMARK STORES"

  install_group "select the compounds whose target is the sequence under them" \
    "baja/bio/compound-target-match.js:IS THIS COMPOUND ALLELE-SELECTIVE?" \
    "baja/bio/compound-target-match.js:THE QUESTION ONLY EXISTS WHERE THERE IS A MUTATION" \
    "baja/bio/compound-target-match.js:THE ALLELE FRAME IS NOT A FIELD TO READ" \
    "baja/manchester/menu/select-compounds-on-reference.js:SELECT THE COMPOUNDS BY WHETHER THEY ARE ALLELE-SELECTIVE" \
    "baja/manchester/menu/select-compounds-on-reference.js:THIS IS NOT THE allele_only FILTER on select_compounds" \
    "baja/manchester/menu/editor-capabilities.js:ALLELE-SELECTIVITY IS DECIDED FROM THE SEQUENCES, BOTH WAYS ROUND" \
    "baja/manchester/menu/compounds-editor.js:NOT ALLELE-SELECTIVE, DECIDED FROM THE SEQUENCES"

  install_group "every compound selector actually selects, not just counts" \
    "baja/chem/select-compounds-set.js:SELECT A SET OF COMPOUNDS, SO THAT THEY ARE ACTUALLY SELECTED" \
    "baja/chem/select-compounds-set.js:AND RECONCILE THE SELECTION WINDOW, which is the step every one of the three" \
    "baja/manchester/menu/select-compounds-on-reference.js:THROUGH THE ONE SELECTOR. setSelectedCompounds only assigns the array" \
    "baja/manchester/menu/select-compounds-by.js:AND PUT NOTHING IN IT" \
    "baja/manchester/menu/editor-capabilities.js:over a selection panel showing the one" \
    "baja/manchester/menu/compounds-editor.js:SELECT ALL SAID A NUMBER AND SELECTED NOTHING" \
    "baja/manchester/menu/compound-ai-filter.js:reported a count over an unchanged canvas and selection window" \
    "baja/manchester/annotation/dynamic-rule-application.js:SELECT ALL SAID A NUMBER AND SELECTED NOTHING" \
    "baja/manchester/open-screen-noli.js:SELECT ALL SAID A NUMBER AND SELECTED NOTHING" \
    "baja/manchester/open-screen-minimal.js:SELECT ALL SAID A NUMBER AND SELECTED NOTHING: setSelectedCompounds assigns the" \
    "baja/manchester/open-screen-m.js:SELECT ALL SAID A NUMBER AND SELECTED NOTHING: setSelectedCompounds assigns the" \
    "experimental/init.js:SELECT ALL SAID A NUMBER AND SELECTED NOTHING"

  install_group "say when the compounds and the variants are on different tracks" \
    "baja/bio/compound-target-match.js:IS THERE A VARIANT OVER THIS SPAN ON SOME OTHER TRACK" \
    "baja/bio/compound-target-match.js:ONE FIELD CAN HOLD MORE THAN ONE SEQUENCE, and dropping the separator welds them into" \
    "baja/bio/compound-target-match.js:The shared splitter decides where one sequence ends" \
    "baja/bio/compound-sequences.js:ONE TARGET SITE, EVEN WHEN THE FIELD HOLDS TWO SEQUENCES" \
    "baja/manchester/menu/select-compounds-on-reference.js:The open tracks go in too, so a compound whose variants are on ANOTHER track"

  install_group "allele-selectivity does not depend on which read was stored first" \
    "baja/bio/compound-target-match.js:EVERY READ THE COMPOUND CARRIES, NOT JUST THE FIRST" \
    "baja/bio/compound-target-match.js:EVERY FIELD THAT CARRIES A READ OF THE SITE, not the first one that is filled in" \
    "baja/manchester/menu/select-compounds-on-reference.js:SHOW THE WORKING WHEN THERE IS NOTHING TO SHOW"

  install_group "not allele-selective means the complement, so the counts add up" \
    "baja/manchester/menu/select-compounds-on-reference.js:NOT ALLELE-SELECTIVE MEANS NOT ALLELE-SELECTIVE" \
    "baja/manchester/menu/select-compounds-on-reference.js:WHERE THE ANSWER GOES. setResultMessage puts it in the result area, which stays" \
    "baja/manchester/menu/editor-capabilities.js:is the COMPLEMENT of selective: every compound that could be answered"

  install_group "an AS badge on every allele-selective compound" \
    "flexigraph/oligo.js:---- THE AS BADGE ----" \
    "baja/bio/compound-target-match.js:MARK THE COMPOUND WITH ITS VERDICT, so the canvas can draw an AS badge" \
    "baja/bio/compound-target-match.js:XF IS EXCLUSIVE ON AN OLIGO, and reading it as inclusive refused every compound" \
    "baja/bio/compound-target-match.js:each read is compared against a window of ITS length, and a compound is only" \
    "baja/bio/track-flexi.js:WHERE THE SELECTION IS, WHEN YOU CANNOT SEE THE COMPOUNDS" \
    "baja/manchester/menu/zoom-to-selected-compounds.js:ZOOM TO THE SELECTED COMPOUNDS" \
    "baja/manchester/menu/zoom-to-selected-compounds.js:Framed one TRACK at a time" \
    "baja/manchester/menu/editor-capabilities.js:GETTING TO THE SELECTION, not just being told it exists" \
    "baja/manchester/menu/compounds-editor.js:GETTING TO THE SELECTION. A count in the panel does not say where" \
    "baja/bio/track.js:ON EVERY OLIGO PAINT, MAKE SURE synthesisSequence IS THE ANTISENSE" \
    "baja/bio/track.js:AND THE HELM IS RESPELLED TO MATCH, so the chemistry string and the sequence are" \
    "baja/bio/compound-sequences.js:A STORED STRAND THAT READS AS AN ANTISENSE IS TRUSTED OVER THE DERIVED" \
    "baja/manchester/menu/select-compounds-on-reference.js:MARK ONLY: work out every verdict and draw the AS badges" \
    "baja/manchester/menu/compounds-editor.js:The badge rather than the selection" \
    "baja/manchester/menu/allele-selective-design.js:ALLELE-SELECTIVE BY CONSTRUCTION" \
    "baja/manchester/menu/editor-capabilities.js:draw an AS badge beside every allele-selective compound"

  install_group "non-allele-selective is askable, and the flag that cannot answer it says so" \
    "baja/manchester/menu/editor-capabilities.js:SELECT COMPOUNDS BY WHETHER THEY ARE ALLELE-SELECTIVE, decided from" \
    "baja/manchester/menu/editor-capabilities.js:IT DOES NOT NEGATE: false is ignored and" \
    "baja/manchester/menu/editor-capabilities.js:AND THE SAME GUARD, WHICH MATTERS MORE HERE"

  install_group "nothing found offers to add it, when the query names a variant" \
    "baja/data/variant-search.js:DOES THIS TEXT NAME A VARIANT AT ALL" \
    "baja/data/variant-search.js:offering to add a variant called ASO-14 is worse than the refusal" \
    "baja/manchester/menu/editor-capabilities.js:NOTHING FOUND, SO OFFER TO ADD IT" \
    "baja/manchester/menu/editor-capabilities.js:A FUNCTION WHEN THE OFFER DEPENDS ON WHAT WAS ASKED"

  install_group "the off-targets menus are centred, and carry no title pill" \
    "baja/manchester/menu/run-off-targets.js:CENTRED, AND WITHOUT THE TITLE PILL" \
    "baja/manchester/menu/floating-menu.js:CENTRED, FOR A MENU THAT IS NOT COMING FROM A POINTER" \
    "flexigraph/gene.js:can ask for the menu to be centred instead of put in a corner"

  install_group "export the compounds on one named track, counted the same way it writes" \
    "baja/bio/compound-export-scope.js:ONE RESOLVER BECAUSE THE PREVIEW AND THE FILE MUST AGREE" \
    "baja/bio/compound-export-scope.js:A NAME MAY FIT MORE THAN ONE TRACK" \
    "baja/manchester/menu/export-compounds.js:SCOPED IN ONE PLACE, shared with the Ask box" \
    "baja/manchester/menu/export-compounds.js:NAMED AFTER THE TRACK IT CAME FROM" \
    "baja/manchester/menu/editor-capabilities.js:THE EXPORT SCOPE, resolved by the same module the exporter itself uses" \
    "baja/manchester/menu/editor-capabilities.js:COUNTED FROM THE TRACK WHEN ONE IS NAMED, not from the selection"

  install_group "the ordering strand takes the gene strand into account" \
    "baja/bio/track-strand.js:A span of track x is a span of GENOMIC coordinates" \
    "baja/bio/track-strand.js:THIS IS WHY IT CANNOT BE rc OF THE TRACK TEXT" \
    "baja/bio/compound-sequences.js:WHAT ACTUALLY BINDS THE SITE, WITH THE STRAND TAKEN INTO ACCOUNT" \
    "baja/bio/compound-sequences.js:MEASURED AGAINST THE DERIVED ANTISENSE, not against the track text" \
    "baja/bio/track.js:MEASURED AGAINST THE TRANSCRIPT, NOT AGAINST THE TRACK TEXT" \
    "baja/bio/track.js:AND IT HAS TO BE THIS SITE AT ALL"

  install_group "no model or vendor name reaches the screen" \
    "lib/core.js:A FILE NAME MADE FIT TO SHOW SOMEBODY" \
    "lib/core.js:NO MODEL OR VENDOR NAME REACHES THE SCREEN" \
    "baja/manchester/menu/my-claude-usage.js:THE SAME SCRUBBER THE WAITING BADGE USES" \
    "py/ion-lib/claude_chat.py:THESE MESSAGES ARE SHOWN TO THE USER"

  install_group "a transposable element layer can be asked for in the prompt" \
    "baja/data/repeat-track.js:THE LOOKUP IS GENOMIC, AND A SPLICED TRACK IS NOT" \
    "baja/data/repeat-track.js:THE GENE STRAND, NOT THE SLICE STRAND" \
    "baja/manchester/menu/editor-capabilities.js:LOAD TRANSPOSABLE ELEMENTS AND REPEATS onto a track" \
    "baja/manchester/menu/editor-capabilities.js:REPORTED FROM WHAT WAS DRAWN"

  install_group "the compound rows make room for the off-target labels" \
    "baja/manchester/menu/spread-compound-rows.js:GIVE THE COMPOUND ROWS ENOUGH ROOM FOR THE LABELS" \
    "baja/manchester/menu/spread-compound-rows.js:THE STEP IS MEASURED, NOT PICKED" \
    "baja/manchester/menu/run-off-targets.js:ROOM FOR THE LABELS BEFORE THEY START ARRIVING"

  install_group "allele-selective design covers length-changing variants" \
    "baja/bio/mutant-window.js:THE MUTANT COPY OF A WINDOW, AND WHERE EVERY BASE OF IT CAME FROM" \
    "baja/bio/mutant-window.js:WHICH MEANS THE INDEX IS NO LONGER THE POSITION" \
    "baja/manchester/menu/allele-selective-design.js:A SUBSTITUTION IS NOT THE ONLY THING WORTH DESIGNING AGAINST" \
    "baja/manchester/menu/allele-selective-design.js:THE REFERENCE ALLELE MATTERS NOW TOO" \
    "baja/manchester/menu/allele-selective-design.js:WHERE THIS CANDIDATE SITS ON THE TRACK" \
    "baja/manchester/menu/allele-selective-design.js:THE OLIGO AND ITS FOOTPRINT ARE DIFFERENT LENGTHS ACROSS A JUNCTION"

  install_group "the target is the reference frame and the synthesis strand is derived" \
    "baja/bio/compound-frames.js:THE TWO SEQUENCE FIELDS A DESIGNER WRITES, EACH MEANING ONE THING" \
    "baja/bio/compound-frames.js:AND THE SYNTHESIS STRAND IS DERIVED, NOT TAKEN" \
    "baja/manchester/menu/track-design-menu.js:THE TARGET IN THE REFERENCE GENOME FRAME, AND THE ORDERING" \
    "baja/manchester/menu/track-design-menu.js:sequence IS THE TARGET, in the REFERENCE GENOME frame"

  install_group "fix all compounds is askable, and reports what it changed" \
    "baja/chem/fix-compounds.js:BRING EVERY COMPOUND BACK INTO AGREEMENT WITH THE TRACK UNDER IT" \
    "baja/chem/fix-compounds.js:A RECORD THE TRACK CANNOT CONFIRM IS NOT APPLIED" \
    "baja/chem/fix-compounds.js:IT REPORTS WHAT IT CHANGED, PER COMPOUND" \
    "baja/manchester/menu/editor-capabilities.js:FIX THE COMPOUNDS: rebuild every" \
    "baja/manchester/menu/editor-capabilities.js:REPORTED FROM WHAT CHANGED, not from what was asked"

  install_group "an indel allele is settled against the reference span" \
    "baja/bio/track-strand.js:AS MANY BASES AS THE REFERENCE IS LONG, NOT AS MANY AS THE ALTERNATE" \
    "baja/bio/track-strand.js:The same correction here: the ALT is compared over the alternate"

  install_group "a compound across a deletion gets a verdict instead of a refusal" \
    "baja/bio/compound-target-match.js:AN INDEL MAKES THE TWO COPIES DIFFERENT LENGTHS, AND THAT IS NOT A REASON TO" \
    "baja/bio/compound-target-match.js:Enough window either side for the compound plus whatever the allele adds"

  install_group "zoom into snp makes room for what is stacked above the track" \
    "baja/manchester/menu/snp-menu.js:HOW TALL THE WINDOW IS, FROM WHAT IS ACTUALLY STACKED HERE" \
    "baja/manchester/menu/snp-menu.js:DERIVED, BECAUSE THE RIGHT HEIGHT IS NOT A CONSTANT"

  install_group "a motif in the strand that gets made is selectable" \
    "baja/bio/compound-filter.js:A MOTIF IS LOOKED FOR IN THE STRAND THAT GETS MADE" \
    "baja/bio/compound-filter.js:run reads as CCCC, so asking the target would answer a different question" \
    "baja/manchester/menu/editor-capabilities.js:A RUN OF BASES IN THE STRAND THAT GETS MADE"

  install_group "filter compounds by chemistry, with the reason for each rule" \
    "baja/chem/chemistry-of.js:WHAT A COMPOUND IS MADE OF, READ OFF ITS HELM" \
    "baja/chem/chemistry-of.js:ONE READER, BECAUSE THE VOCABULARY IS ALREADY IN FOUR PLACES" \
    "baja/chem/chemistry-rules.js:THE DESIGN RULES, EACH WITH THE REASON IT EXISTS" \
    "baja/chem/chemistry-rules.js:A RULE THAT CANNOT BE JUDGED IS NOT A RULE THAT PASSED" \
    "baja/chem/chemistry-rules-panel.js:THE THIRD COLUMN IS THE ONE THAT MATTERS" \
    "baja/bio/compound-filter.js:A NAMED SUGAR, MATCHED THE WAY SOMEBODY WRITES IT" \
    "baja/manchester/menu/editor-capabilities.js:SHOW THE CHEMISTRY DESIGN RULES, what each one is for"

  # ---- a project shared with a group is in the member's list, and opens ------------
  #
  # Reported as "since jeffmilto@gmail.com is a member of the VRI group that user should
  # see the same thing on the project page". Two separate faults, either of which alone
  # looks like the whole bug.
  #
  # The LISTING walked the signed-in person's own folders and nothing else, so a project
  # owned by somebody else and shared with a group was never looked for. The group
  # already records each project's path and owner, so the list is read from the group
  # rather than by walking another person's drive, and only for groups the server says
  # are theirs -- group names are global, so the list of groups is not the list of
  # groups whose work is theirs.
  #
  # The ACCESS CHECK is the server half and is patched below: listing a project somebody
  # cannot open would have turned one fault into a row that fails when pressed.
  # ---- the BajaSplice exon finder, in the ML menu and as a prompt -----------------
  #
  # BajaSplice 3.4 shipped an exon finder (bajasplice/exons.py) that scores acceptor/donor
  # PAIRS with ExonNet, and nothing in the interface reached it: the only cryptic exon finder
  # a person could run was the older conservation-model one on the exon right-click menu.
  # Scoring the pair is the whole point -- a cryptic exon's two ends are individually weak,
  # median 0.02 at the acceptor, so the site-pairing module in the same folder cannot find
  # one. The finding stays in the library and these only draw it.
  # ---- loading one variant by rsID ------------------------------------------------
  #
  # "load rs1567203083" came back as "not something the editor can do". It was: the
  # capability that accepts rsIDs also said to use load_variants for known database
  # variants, and load_variants fetches a SET over a region and cannot fetch one named
  # variant, so the planner followed that sentence to the module that cannot do it.
  # Behind it the rsID handoff dropped the text and reopened an empty form, so even
  # when reached it asked for the rsID a second time.
  # ---- Duplicate and Move on the track menu itself ---------------------------------
  #
  # Both were reachable already, two steps in under Edit track, as "Copy to new track" and
  # "Move track". They are among the things reached for most, so they go on the track menu,
  # and Move gained the axis choice: the usual reason to move a track is to line it up with
  # another, which means holding one coordinate still.
  # ---- a saved track whose collections arrived as strings --------------------------
  #
  # "Cannot create property shapeFunction on string [" out of the render loop, reported as
  # scrolling having stopped: an uncaught throw there stops the update and the canvas is
  # dead. Every collection was read as x && x.length > 0 and then iterated, and a JSON
  # string passes that test and iterates its characters.
  # ---- saying WHY a track was pruned ------------------------------------------------
  #
  # "removing invalid track (NaN/zero coordinates or dimensions): undefined" twice on a
  # load. Two tracks went away and the message named neither which ones nor why: a
  # half-built track pruned before its grid is attached reads exactly like a real track
  # with broken coordinates, and those want opposite fixes. Also fixes GETXT asking for a
  # content type as its responseType, which warned on every call.
  # ---- My data: a way back, and the bigWigs -----------------------------------------
  #
  # Opening Layers > Data resources > My data put the editor into select-track mode with no
  # exit: a click that missed a track returned silently and Escape did nothing. And the
  # card's own blurb offered bigWig, VCF and BED "kinds" that did not exist, so the only
  # way in was a file browser over the whole drive and a bigWig could not be reached from
  # the card that names bigWigs. The loader was there the whole time.
  install_group "My data: a way back, and the bigWigs" \
    "baja/data/my-data.js:A WAY BACK TO THE CANVAS" \
    "baja/data/my-data.js:BOTH SPELLINGS. A bigWig is as often named .bigwig as .bw" \
    "baja/data/data-resources-library.js:THE THREE KINDS THE CARD ALREADY PROMISED" \
    "baja/data/data-resources-library.js:THROUGH __onParentTrack, like every other card here" \
    "baja/data/my-data.js:GIVEN A TRACK, DO THE THING" \
    "baja/data/my-data.js:THE PANEL IS MOUNTED, NOT THROWN AWAY" \
    "baja/data/apply-bigwig-to-track.js:Apply a bigWig coverage onto" \
    "baja/data/data-resources-library.js:FILE FIRST, THEN THE TRACK"

  install_group "saying why a track was pruned" \
    "flexigraph/gene.js:WHICH CHECK FAILED, AND ON WHAT" \
    "lib/core.js:is a CONTENT TYPE, not a responseType"

  install_group "a saved track whose collections arrived as strings" \
    "flexigraph/list-of.js:A COLLECTION THAT ARRIVED AS A STRING IS NOT A LIST OF CHARACTERS" \
    "flexigraph/gene.js:A SAVED COLLECTION THAT IS A STRING, not a list of its characters" \
    "baja/bio/load-track.js:the loading is"

  # ---- a copied track draws its layers ----------------------------------------------
  #
  # The copy listed its layers in the chip and drew none. A layer positions itself through
  # its own tgraph, and Object.assign copied that grid BY REFERENCE: both layers shared one,
  # and it sits over the ORIGINAL track, so the copy's layers painted onto the track they
  # came from. track.js also flattened every custom layer into a base TrackLayer, dropping
  # its painter, which is a second way for them not to appear.
  install_group "a copied track draws its layers" \
    "baja/bio/track.js:A LAYER DRAWS THROUGH ITS OWN GRID, AND assign COPIES THAT GRID BY REFERENCE" \
    "baja/bio/track.js:KEEP WHATEVER CLASS THE LAYER ACTUALLY IS" \
    "baja/bio/track-flexi.js:A LAYER DRAWS THROUGH ITS OWN GRID, AND assign COPIES THAT GRID BY REFERENCE"

  install_group "Duplicate and Move on the track menu" \
    "baja/manchester/menu/move-axis.js:WHICH WAY A TRACK IS ALLOWED TO MOVE" \
    "baja/manchester/menu/mouse-over-highlight.js:DUPLICATE, WHERE A HAND REACHES FOR IT" \
    "baja/manchester/menu/mouse-over-highlight.js:MOVE, WITH AN AXIS" \
    "baja/manchester/menu/edit-current-track.js:THE SAME COPY THE Duplicate ITEM MAKES" \
    "baja/manchester/menu/mouse-over-highlight.js:THE MENU IS CLOSED FIRST, THEN THE QUESTION IS ASKED"

  install_group "loading one variant by rsID" \
    "baja/data/prompt-variant.js:WITH TEXT, IT JUST DOES IT" \
    "baja/data/variant-from-prompt.js:The text goes WITH it" \
    "baja/manchester/menu/editor-capabilities.js:THIS IS THE ONE THAT LOADS A SINGLE" \
    "baja/manchester/menu/editor-capabilities.js:IT CANNOT FETCH ONE NAMED VARIANT" \
    "baja/manchester/menu/editor-capabilities.js:AN rsID IS A SHAPE, NOT A WORD"

  # ---- what holds an exon in, and what keeps it out ---------------------------------
  #
  # A window is dinucleotide shuffled, which destroys motif structure while holding base
  # composition, and the EXON is re-scored by ExonNet, which scores the acceptor and donor
  # as a pair. Sequence whose destruction lowers the score was holding the exon in;
  # sequence whose destruction raises it was keeping it out. bajasplice/cis.py answers
  # this for one SITE and attribution.py per base; neither answers inclusion.
  install_group "what holds an exon in and what keeps it out" \
    "py/bajasplice-lib/bajasplice/exon_cis.py:Which sequence holds a cassette exon IN, and which keeps it OUT" \
    "py/bio/splice/exon-inclusion-map.py:Which sequence holds this exon in, and which keeps it out" \
    "baja/bio/splicing/exon-inclusion-layer.js:WHAT HOLDS THIS EXON IN, AND WHAT KEEPS IT OUT" \
    "baja/manchester/menu/editor-capabilities.js:MAP WHICH SEQUENCE HOLDS AN EXON IN AND WHICH KEEPS IT OUT"

  install_group "the BajaSplice exon finder" \
    "baja/bio/splicing/cryptic-exon-layer.js:THE BAJASPLICE EXON FINDER, DRAWN ON THE TRACK IT SEARCHED" \
    "baja/bio/splicing/cryptic-exon-layer.js:GENE MODE WHERE THERE IS A GENE" \
    "py/bio/splice/exon-finder.py:The BajaSplice exon finder: candidate exons scored as acceptor-donor PAIRS" \
    "baja/manchester/menu/trackdb.js:median 0.02 at the acceptor, so anything that picks strong" \
    "baja/manchester/menu/editor-capabilities.js:FIND CANDIDATE EXONS in a track with the BajaSplice exon finder"

  # ---- predicted NMD for the variants on a track, as a layer of peaks ---------------
  #
  # BajaNMD answers for an exon going in or out. Nothing answered for the variants already
  # on a track, so which truncating changes destroy the message and which escape had to be
  # worked out by hand from the exon it sat in. Each variant is written into the spliced
  # message and the stop it makes is scored; the peaks are a polygon layer on the track.
  install_group "predicted NMD for the variants on a track" \
    "baja/bio/variants/nmd-variant-layer.js:WHICH VARIANTS ON THIS TRACK END THE MESSAGE EARLY ENOUGH TO DESTROY IT" \
    "baja/manchester/menu/editor-capabilities.js:DECAY, PER VARIANT, DRAWN WHERE THE VARIANTS ARE" \
    "baja/manchester/menu/mouse-over-highlight.js:WHICH OF THEM DESTROY THE MESSAGE"

  # ---- a submenu of a centred menu is centred too ----------------------------------
  #
  # The track menu opens in the middle, and a row's click is handed the coordinates its menu
  # was given, which for a centred menu are 0, 0. So Models, and every level under it,
  # opened at the top-left corner. A centred menu now hands the middle on to whatever menu
  # its row opens, popup or side menu, for that one handoff.
  install_group "a submenu of a centred menu is centred too" \
    "baja/manchester/menu/popup-menu.js:A SUBMENU OF A CENTRED MENU IS CENTRED TOO"

  # ---- variant consequence analysis, on the model shelf ---------------------------
  #
  # The NMD layer could be reached from the Variants menu and by prompt but not from
  # Machine Learning, which is where the other per-track analyses are listed.
  install_group "variant consequence analysis on the model shelf" \
    "baja/ml/models-catalogue.js:VARIANT CONSEQUENCE ANALYSIS IS THE SAME MODULE THE VARIANTS MENU RUNS" \
    "baja/bio/variants/nmd-variant-layer.js:WHICH VARIANTS ON THIS TRACK END THE MESSAGE EARLY ENOUGH TO DESTROY IT" \
    "baja/manchester/menu/mouse-over-highlight.js:Variant consequence analysis (NMD peaks)" \
    "baja/manchester/menu/editor-capabilities.js:ON THE MODEL SHELF IT IS CALLED VARIANT CONSEQUENCE ANALYSIS"

  # ---- the NMD score is learned from experiments -------------------------------------
  #
  # The variant NMD layer scored each stop with the NMDetective-B rule tree: one number
  # under 150 nt from the start and another past it, one for any exon over 407 nt. It is
  # scored now by BajaNMD-variant, fitted to deep mutational scans of premature stops and
  # checked on genes it was not fitted to. All-or-none: the layer needs the tables.
  install_group "the NMD score is learned from experiments" \
    "baja/bio/variants/nmd-variant-model.js:BAJANMD-VARIANT, AS THE BROWSER READS IT" \
    "baja/bio/variants/nmd-variant-layer.js:THE HEIGHT OF A PEAK IS A MEASURED QUANTITY, PREDICTED" \
    "baja/ml/models-catalogue.js:THE NMD SCORE ON THIS CARD IS LEARNED FROM EXPERIMENTS" \
    "baja/manchester/menu/editor-capabilities.js:SCORED BY A MODEL TRAINED ON EXPERIMENTS, BajaNMD-variant"

  # ---- an exon that changes no protein says so --------------------------------------
  #
  # The consequence call took the start codon's place from the transcript WITHOUT the cassette,
  # so an exon landing ahead of the start codon pushed that codon downstream while the offset
  # stayed put: the included transcript was translated out of frame and reported a frameshift
  # that was not there. On a four-tissue GTEx junction set that is about a sixth of the
  # cassettes with a coding host, every one of them called a repressor when it destroys nothing.
  # The offset now moves with such an exon, and an included protein identical to the reference
  # returns no_change, which needs no CDS arithmetic to be right and also catches exons past the
  # stop codon, where GENCODE's CDS bounds sit a codon or two from where translation ends.
  #
  # All five files together: the verdict is new vocabulary, and a surface that knows only two
  # answers draws no_change below the sequence line in repressor colour, claiming decay that
  # does not happen. test_consequence.py is deliberately NOT listed; it runs from the checkout
  # and the server has no use for it.
  install_group "an exon that changes no protein says so" \
    "py/baja-repressor-finder-lib/baja_repressor_finder/consequence.py:THE START CODON MOVES WITH A 5'UTR INSERTION" \
    "py/baja-repressor-finder-lib/baja_repressor_finder/consequence.py:THE PLAIN TEST FIRST, BECAUSE IT NEEDS NO ARITHMETIC" \
    "baja/bio/splicing/repressor-exon-layer.js:drawn flat on the line rather than below it" \
    "baja/bio/splicing/repressor-exons.js:change no protein (UTR or past the stop)" \
    "py/bio/cryptic/repressor-exons-track.py:A THIRD ANSWER THAT IS NOT A HEDGE" \
    "baja/manchester/menu/editor-capabilities.js:CHANGES NO PROTEIN, and comes back as no_change"

  # ---- repressor exons in the coverage on a track ----------------------------------
  #
  # A coverage bump in an intron said nothing about what it does to the message, so whether a
  # cryptic exon destroys the transcript or changes the protein had to be worked out by hand
  # from the frame. The spliced message is now translated with the exon and without it, and the
  # verdict is summed over the boundaries BajaSplice scores rather than read off the nearest
  # dinucleotide: one base moves the frame, so the nearest-dinucleotide rule left the verdict
  # unsafe on 55% of candidates and the weighted sum leaves 5% genuinely split. The verdicts are
  # a polygon layer, repressor below the sequence line and switch above it.
  #
  # The library's modules are listed one by one, as the BajaNMD group lists its own, so the
  # entry script's sys.path fallback finds them on a box where the package was never pip
  # installed into the venv. All of them or none: a menu entry whose script is missing is
  # worse than no entry, and an entry script whose library is missing fails at import with
  # nothing useful on screen.
  install_group "repressor exons in the coverage on a track" \
    "baja/bio/splicing/repressor-exons.js:REPRESSOR EXONS FOUND IN THE COVERAGE ON A TRACK, AND LABELLED WHERE THEY ARE" \
    "baja/bio/splicing/repressor-exons.js:WHY INCLUSION IS NOT REPORTED HERE" \
    "baja/bio/splicing/repressor-exon-layer.js:REPRESSOR EXONS DRAWN AS POLYGONS OVER THE COVERAGE THAT FOUND THEM" \
    "baja/bio/splicing/repressor-exon-layer.js:HEIGHT IS CONFIDENCE, NOT ABUNDANCE" \
    "py/bio/cryptic/repressor-exons-track.py:REPRESSOR EXONS ON A TRACK, FROM THE COVERAGE ALREADY LOADED" \
    "py/bio/cryptic/repressor-exons-track.py:WHY COVERAGE GIVES NO INCLUSION LEVEL" \
    "baja/manchester/menu/editor-capabilities.js:FIND REPRESSOR EXONS in the coverage already loaded on a track" \
    "py/baja-repressor-finder-lib/baja_repressor_finder/__init__.py:does it destroy the message or change the protein?" \
    "py/baja-repressor-finder-lib/baja_repressor_finder/config.py:Where the reference data and the calibration tables live" \
    "py/baja-repressor-finder-lib/baja_repressor_finder/genome.py:Reading the genome and the annotation, once per run" \
    "py/baja-repressor-finder-lib/baja_repressor_finder/boundaries.py:Which splice boundaries the sequence supports, and how much weight each one carries" \
    "py/baja-repressor-finder-lib/baja_repressor_finder/consequence.py:Does the exon destroy the message or change the protein?" \
    "py/baja-repressor-finder-lib/baja_repressor_finder/attribute.py:Which RBP is holding the exon shut, where that can be justified" \
    "py/baja-repressor-finder-lib/baja_repressor_finder/io.py:Getting candidate exons out of RNA-seq evidence" \
    "py/baja-repressor-finder-lib/baja_repressor_finder/cli.py:cryptic exons from RNA-seq, with their consequence and their regulator" \
    "py/baja-repressor-finder-lib/baja_repressor_finder/calibration/tdp43.tsv:461 catalogue cryptic exons against 1844 exons released by other RBPs"

  install_group "a project shared with a group is in the member's list" \
    "project/projects-screen.js:A PROJECT SHARED WITH A GROUP IS IN THE LIST, WHOEVER OWNS THE FOLDER IT LIVES IN" \
    "project/projects-screen.js:THE GROUPS FIRST, because they are part of WHERE the list comes from" \
    "project/projects-screen.js:A REFUSAL IS NOT A CORRUPT FILE"

# ---- 2c: the karyotype view: which variants go to the oligo editor ----------------
#
# A patch rather than a copy (manchester/karyotype.js is 20,000 lines and not otherwise part
# of a deploy). It edits five places in the server's copy, or changes nothing and says why.
# A refusal here is reported and the rest of the deploy carries on.
if [[ $DO_API -eq 1 ]]; then
  step "Karyotype: choose left, right or both variants for the editor"
  if curl -fsSL "$RAW/$REF/tools/hotfix/install-karyotype-side-choice.py" -o "$TMP/k.py" 2>/dev/null; then
    python3 "$TMP/k.py" "$APPS_DIR" || say "  Not applied (see above). Everything else carries on."
  else
    say "  install-karyotype-side-choice.py is not at ${REF:0:12}; skipped."
  fi
  step "Karyotype: the target sequence says which strand it is in"
  if curl -fsSL "$RAW/$REF/tools/hotfix/install-karyotype-allele-strand.py" -o "$TMP/k3.py" 2>/dev/null; then
    python3 "$TMP/k3.py" "$APPS_DIR" || say "  Not applied (see above). Everything else carries on."
  else
    say "  install-karyotype-allele-strand.py is not at ${REF:0:12}; skipped."
  fi
  step "Karyotype: one editor track per VCF, labelled gene · file"
  if curl -fsSL "$RAW/$REF/tools/hotfix/install-karyotype-vcf-tracks.py" -o "$TMP/k2.py" 2>/dev/null; then
    python3 "$TMP/k2.py" "$APPS_DIR" || say "  Not applied (see above). Everything else carries on."
  else
    say "  install-karyotype-vcf-tracks.py is not at ${REF:0:12}; skipped."
  fi

  # ---- Files & Folder -> Upload opens the upload panel ------------------------------
  #
  # Upload did nothing at all. baja/ml/upload-large-file.js ended with a hardcoded
  # clearComponent/setComponent on mainPanel, and five of its six callers draw a mainPanel,
  # so the name looked universal. The sixth is manchester/fb.js, the Files & Folder page,
  # which draws mainFilePanel, mainFilePanel1 and bottomPanel and no mainPanel. Mounting
  # into a ref the page never declared puts the panel nowhere and raises nothing, so the
  # caller had nothing to catch and the console stayed clean: the one failure that looks
  # exactly like a dead menu item. The mount ref is now a parameter, defaulting to
  # mainPanel so the other five are untouched, and fb.js names bottomPanel, its own content
  # slot, so the header and the menu bar stay up while the panel is open.
  #
  # NEITHER FILE HAS EVER BEEN IN AN install_group. Both were edited in git before today
  # and neither is listed anywhere above, so nothing written to either has reached the
  # server by this script. That is why they are listed together here rather than only the
  # one line that changed.
  #
  # All-or-none, and each half fails differently alone. The module alone changes a default
  # to itself and nothing calls it with a ref. The page alone passes a 4th argument to a
  # module that still ignores it, which is the broken behavior exactly.
  # A VCF whose columns are separated by spaces loaded nothing, and said nothing. The parser
  # split every data line on a tab and dropped anything under 8 columns, so a space-separated
  # file produced one field per line and every line went; the caller got an empty list, the
  # track got no layer, and nothing was printed or raised. That is indistinguishable from a
  # file with no variants in range, which is why it read as the loader being broken. Such a
  # file is read now, and reported as malformed rather than quietly accepted, and an empty
  # answer always carries the counts that say why it is empty.
  install_group "a VCF that is not tab separated loads, and says it is malformed" \
    "py/bio/lj-phased-vcf.py:WHAT SEPARATED THE COLUMNS, AND SAYING SO WHEN IT WAS NOT A TAB"

  # And Loaded 0 says why it is 0. A VCF of chr16, chr3 and chrX loaded onto a chr11 track
  # reported Loaded 0 and nothing else, which sent somebody to a browser console log to find
  # out that the file simply did not cover that chromosome. Zero has several causes that look
  # identical from that message. The parser already counts them; this reads those counts into
  # one sentence, in one module, used by the track-first flow and the file-first flow, so the
  # two cannot end up wording it differently.
  #
  # All-or-none. The note module alone is a file nothing calls. Either flow alone leaves the
  # other still reporting a bare number, and leaves the sentence being written in two places,
  # which is the fault rather than the fix.
  install_group "a VCF load says why it loaded what it did" \
    "baja/data/vcf-load-note.js:WHY A VCF LOAD CAME BACK WITH THE NUMBER IT DID, IN ONE SENTENCE, IN ONE PLACE" \
    "baja/data/my-data.js:on its own is the report that sent somebody to a console log" \
    "baja/data/apply-vcf-to-track.js:onNote, if given, is called once with a sentence saying why the number is what it is" \
    "manchester/fb.js:Why the total is what it is, collected across tracks and said once"

  install_group "Files and Folder Upload opens where the page actually is" \
    "baja/ml/upload-large-file.js:NOT EVERY CALLER DRAWS A mainPanel, and this file used to name it outright" \
    "manchester/fb.js:MOUNTED INTO bottomPanel, NAMED HERE RATHER THAN ASSUMED THERE"

  # ---- the PDR player -------------------------------------------------------------------
  #
  # A PDR-1 disc is a 3D-printed record whose audio is stored as raised white dots. The
  # player reads one from a phone photo or a short video and plays it: py/pdr/server.py,
  # served at /pdr/. It is a service of its own with its own venv and unit, NOT part of
  # baja-server, so installing these files is only half of it. The other half happens once,
  # by hand: tools/ops/setup-pdr.sh builds the venv, writes the pdr-api unit, proves it reads
  # a disc and gives it the /pdr/ route.
  #
  # THIS GROUP IS THE ONLY LIST OF WHAT THE PLAYER IS MADE OF. setup-pdr.sh checks for these
  # files and refuses to start without them, but does not fetch them, so there is no second
  # list to fall behind this one.
  #
  # neural.py is a second kind of payload: the clip as codes for a learned model of sound
  # instead of as Opus. server.py imports it unconditionally, so it is in the group whether
  # or not this server has the model installed; the model itself (torch and 300 MB of
  # weights) is NOT installed by a deploy, only by setup-pdr.sh --neural.
  #
  # mucodec_tool.py is the adapter to a second codec, MuCodec, which is what puts five songs
  # on an HD disc. It is only ever started on a machine with a graphics card and MuCodec set
  # up (tools/ops/setup-mucodec.sh), which this server is not; here it is one unused file,
  # in the group because neural.py names it and the directory is kept whole.
  #
  # make_disc.py is the other direction, a video in and a printable disc out. The service
  # does not call it; it is here so the directory on the server is the whole kit, and
  # because it imports pdr.py and build.py and has to be the version that matches them.
  #
  # All-or-none because they import each other: server.py without pdr_frames.py is a service
  # that fails on its first line, and pdr_frames.py against an older pdr.py reads a disc
  # format the encoder no longer writes.
  #
  # AND THE SERVICE IS BOUNCED WHEN ONE OF THEM CHANGES. baja-server reads its python from
  # disk on every call, so a new file is live the moment it lands. This is a long-running
  # process that imported its modules when it started: without a restart the new file sits
  # on disk, the old code keeps answering, and the deploy says installed. The same fault the
  # served-check further down exists for, in a process that check does not look at.
  PDR_FILES=(py/pdr/pdr.py py/pdr/pdr_frames.py py/pdr/server.py py/pdr/neural.py py/pdr/mucodec_tool.py py/pdr/build.py py/pdr/make_disc.py py/pdr/web/index.html py/pdr/requirements.txt py/pdr/requirements-neural.txt)
  pdr_sum() { local f; for f in "${PDR_FILES[@]}"; do cat "$APPS_DIR/$f" 2>/dev/null || true; done | sha256sum; }
  PDR_WAS="$(pdr_sum)"
  PDR_REQ_WAS="$(sha256sum "$APPS_DIR/py/pdr/requirements.txt" 2>/dev/null || true)"
  install_group "the PDR player reads a printed disc from a phone photo or video" \
    "py/pdr/pdr.py:HD: the same disc and the same fiducials, with more on it" \
    "py/pdr/pdr_frames.py:so a picture cannot say which of a pair it is: both are tried" \
    "py/pdr/server.py:A disc can hold several songs" \
    "py/pdr/neural.py:SEVERAL SONGS, AND A SECOND CODEC (payload version 2)" \
    "py/pdr/mucodec_tool.py:The one place this kit touches MuCodec" \
    "py/pdr/requirements-neural.txt:what the PDR player needs to decode neural audio discs" \
    "py/pdr/build.py:the HD profiles have a finer grid and a smaller dot" \
    "py/pdr/make_disc.py:WHAT FITS IS WORKED OUT BEFORE ANYTHING IS ENCODED" \
    "py/pdr/web/index.html:A disc with several songs: a row per track" \
    "py/pdr/requirements.txt:the PDR player service, installed into its own venv by tools/ops/setup-pdr.sh"
  if [[ -f "$APPS_DIR/py/pdr/server.py" ]]; then
    if ! systemctl cat pdr-api >/dev/null 2>&1; then
      say "  The player's files are in place but it has never been set up as a service. Once:"
      say "      curl -fsSL $RAW/$REF/tools/ops/setup-pdr.sh -o ~/setup-pdr.sh && sudo env REF=$REF bash ~/setup-pdr.sh"
    elif [[ "$(pdr_sum)" != "$PDR_WAS" ]]; then
      if [[ "$(sha256sum "$APPS_DIR/py/pdr/requirements.txt" 2>/dev/null || true)" != "$PDR_REQ_WAS" ]]; then
        say "  py/pdr/requirements.txt changed: run setup-pdr.sh --keep-code again so the venv has what it now asks for."
      fi
      if [[ $DO_RESTART -eq 1 ]]; then
        systemctl restart pdr-api
        sleep 2
        if systemctl is-active --quiet pdr-api; then
          say "  pdr-api restarted on the new files"
        else
          say "  pdr-api DID NOT COME BACK on the new files:  journalctl -u pdr-api -n 30"
        fi
      else
        say "  pdr-api is still running the OLD files (--no-restart): sudo systemctl restart pdr-api"
      fi
    fi
  fi
fi

# ---- 3: the Angular app ------------------------------------------------------
#
# This is the only step that compiles anything, and the only one that can fail for
# reasons that have nothing to do with the change being deployed (memory, a registry
# that is not reachable, a node too old). So it is opt-in, it says what it is about to
# overwrite before it does, and it keeps the previous web root beside the new one.
if [[ $DO_WEB -eq 1 ]]; then
  step "The Angular app"

  # Where the built app is served from. A guess here would overwrite a live site, so an
  # ambiguous answer stops rather than picking one.
  if [[ -z "${WEB_DIR:-}" ]]; then
    WEB_DIR="$(find_web_dir)" || true
    if [[ -n "$WEB_DIR" ]]; then
      say "Serving directory: $WEB_DIR (found; set WEB_DIR= to override)"
    else
      say "I could not tell where the built app is served from."
      say "nginx will say. Both of these print it:"
      say "  sudo nginx -T 2>/dev/null | grep -nE 'server_name|root '"
      say "  sudo grep -rl --include=index.html app-root /opt /var/www /srv /usr/share/nginx"
      die "Then re-run with WEB_DIR=<the directory holding index.html>."
    fi
  fi
  [[ -f "$WEB_DIR/index.html" ]] || die "$WEB_DIR has no index.html in it. That is probably not the serving directory."

  # The source. A checkout already on the box is used as it is; otherwise it is cloned
  # into /opt/src, which is this script's own directory and not in anyone's way.
  if [[ -z "${SRC_DIR:-}" ]]; then
    for d in /opt/src/baja /opt/baja-src ~/baja ~/src/baja; do
      [[ -d "$d/.git" && -f "$d/angular.json" ]] && { SRC_DIR="$d"; break; }
    done
  fi
  if [[ -z "${SRC_DIR:-}" ]]; then
    SRC_DIR=/opt/src/baja
    mkdir -p /opt/src
    if [[ ! -d "$SRC_DIR/.git" ]]; then
      say "Cloning milton900807/baja into $SRC_DIR…"
      git clone --depth 50 https://github.com/milton900807/baja.git "$SRC_DIR" \
        || die "Could not clone. If the repository is private, clone it by hand once with credentials this box has, then re-run with SRC_DIR=<that checkout>."
    fi
  fi
  say "Source: $SRC_DIR"
  command -v node >/dev/null || die "node is not installed, so the app cannot be built here. Build it where you normally do and copy dist into $WEB_DIR."
  command -v npm  >/dev/null || die "npm is not installed."
  say "node $(node -v), npm $(npm -v)"

  # A BRANCH OTHER THAN THE ONE THE SOURCE WAS CLONED AT. The source is a shallow clone, and
  # a shallow clone tracks one branch: `fetch origin BRANCH` for any other leaves the commit
  # in FETCH_HEAD and creates no origin/BRANCH, so BRANCH=fix/... stopped here with
  # "'origin/fix/...' is not a commit and a branch cannot be created from it". The fetch
  # now names where the branch is to land, and the checkout goes to that, whichever branch
  # it is.
  git -C "$SRC_DIR" fetch --depth 50 origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH" \
    || die "Could not fetch origin/$BRANCH. Is there a branch of that name in milton900807/baja?"
  git -C "$SRC_DIR" rev-parse -q --verify "refs/remotes/origin/$BRANCH^{commit}" >/dev/null \
    || die "Fetched, but origin/$BRANCH is not there to build from."
  git -C "$SRC_DIR" checkout -q -B "$BRANCH" "origin/$BRANCH" || die "Could not check out $BRANCH."
  git -C "$SRC_DIR" reset -q --hard "origin/$BRANCH"
  say "At $(git -C "$SRC_DIR" log --oneline -1)"

  # THIS TREE IS INSTALLED WITH --legacy-peer-deps. That is the intended mode, not a
  # workaround applied after something failed.
  #
  # ngx-monaco-editor-v2 asks for Angular 18 peers while the application is on Angular 17,
  # and the tree holds @angular/core at 17.3.8 beside an @angular/animations 17.3.12 that
  # demands core 17.3.12 exactly. Neither is new and neither breaks the build; the versions
  # that are actually installed are the ones the app has always been built against.
  #
  # It used to try a plain `npm ci` first and fall back. That printed forty lines of
  # ERESOLVE across the screen on every single frontend deploy, in the middle of the step
  # that takes longest, and the retry that followed was the real install. A deploy that
  # prints its own expected failure teaches whoever is watching to read errors as noise,
  # which is the opposite of what an error is for. So the flag is passed up front and the
  # reason is stated once.
  say "Installing dependencies with --legacy-peer-deps (this is the slow part)…"
  say "  (Angular 17 app, one package asking for 18 peers: expected, and how this tree builds.)"
  npm_in() { ( cd "$SRC_DIR" && npm "$@" --no-audit --no-fund ); }
  if [[ -f "$SRC_DIR/package-lock.json" ]]; then
    npm_in ci --legacy-peer-deps || {
      say "npm ci could not use the committed lock; installing without it."
      npm_in install --legacy-peer-deps
    }
  else
    npm_in install --legacy-peer-deps
  fi

  say "Building…"
  ( cd "$SRC_DIR" && npm run build ) || die "The build failed. Nothing was copied; $WEB_DIR is untouched."

  OUT="$SRC_DIR/dist"
  [[ -d "$OUT" ]] || die "No dist directory after the build."
  # Angular 17 writes dist/<project>/browser; older layouts write dist/<project>. Take
  # whichever one actually has an index.html in it.
  if [[ ! -f "$OUT/index.html" ]]; then
    CAND="$(find "$OUT" -maxdepth 3 -name index.html -printf '%h\n' 2>/dev/null | head -1)"
    [[ -n "$CAND" ]] || die "Built, but no index.html anywhere under $OUT."
    OUT="$CAND"
  fi
  say "Built into $OUT"

  # env.js is written on the server and is not in the build: it carries the landing-page
  # copy and the client ids for this domain. Losing it blanks the page, so it is put back
  # whatever the build produced.
  KEEP="$TMP/keep"; mkdir -p "$KEEP"
  for f in assets/env.js assets/config.json; do
    [[ -f "$WEB_DIR/$f" ]] && { mkdir -p "$KEEP/$(dirname "$f")"; cp -p "$WEB_DIR/$f" "$KEEP/$f"; say "Keeping $f"; }
  done

  STAMP="$(date +%Y%m%d%H%M%S)"
  BACKUP="$WEB_DIR.before-$STAMP"
  cp -a "$WEB_DIR" "$BACKUP"
  say "Previous site copied to $BACKUP"

  OWNER="$(stat -c '%u:%g' "$WEB_DIR")"
  if command -v rsync >/dev/null; then
    rsync -a --delete --exclude 'assets/env.js' --exclude 'assets/config.json' "$OUT"/ "$WEB_DIR"/
  else
    find "$WEB_DIR" -mindepth 1 -maxdepth 1 ! -name assets -exec rm -rf {} +
    cp -a "$OUT"/. "$WEB_DIR"/
  fi
  for f in assets/env.js assets/config.json; do
    [[ -f "$KEEP/$f" ]] && { mkdir -p "$WEB_DIR/$(dirname "$f")"; cp -p "$KEEP/$f" "$WEB_DIR/$f"; }
  done
  chown -R "$OWNER" "$WEB_DIR" 2>/dev/null || true
  say "Installed into $WEB_DIR"
fi

# ---- restart and prove it ----------------------------------------------------
if [[ $DO_RESTART -eq 1 ]]; then
  step "Restarting baja-server"
  systemctl restart baja-server
  OUT2=""
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
    sleep 1
    OUT2="$(curl -fsS "localhost:$PORT/stripe/donation-session" 2>/dev/null || true)"
    [[ -n "$OUT2" ]] && break
  done
  systemctl is-active --quiet baja-server || die "baja-server did not come back. journalctl -u baja-server -n 50"
  if [[ -n "$OUT2" ]]; then
    printf '%s' "$OUT2" | python3 -c '
import json, sys
d = json.load(sys.stdin)
print("  donation endpoint: stripeConfigured=%s  separate account=%s"
      % (d.get("stripeConfigured"), d.get("donationAccountIsSeparate")))
' 2>/dev/null || true
  else
    say "  the endpoint did not answer on port $PORT (re-run with PORT=<port> if the API listens elsewhere)."
  fi
fi

# ---- proving the SERVER PATCH is the code that is running ---------------------
#
# The patch steps above print applied, skipped or REFUSED per piece, and a refusal is followed
# by "Everything else carries on" -- which is right for a deploy and wrong for the person
# reading it, because the deploy then ends saying it worked. A patch that did not land has now
# cost four rounds of fixing code that was already correct in git.
#
# So the running server is ASKED. /access/why with no path prints its own functions back and
# reports each fix by a feature its code contains, which is a fact about the process rather than
# about this checkout.
if [[ $DO_API -eq 1 && $DO_RESTART -eq 1 ]]; then
  step "Checking the group access fix is the code that is running"
  FP="$(curl -fsS "localhost:$PORT/access/why" -H "x-user-id: deploy@localhost" 2>/dev/null || true)"
  if [[ -z "$FP" ]]; then
    say "  /access/why did not answer. If this deploy was meant to install it, the patch did not land."
  else
    printf '%s' "$FP" | python3 -c '
import json, sys
try:
    d = json.load(sys.stdin)
except Exception:
    print("  /access/why answered something that is not JSON; the patch may be half applied.")
    raise SystemExit(0)
r = d.get("running") or {}
if not r:
    print("  /access/why answered without a running block: an older version of the route.")
    raise SystemExit(0)
bad = [k for k, v in r.items() if not v]
for k in sorted(r):
    print("  %-46s %s" % (k, "yes" if r[k] else "NO"))
if bad:
    print("  ^ the ones marked NO are not in the running code. The patch above did not land;")
    print("    re-read the group access step and do not spend time on the application yet.")
else:
    print("  every piece of the group access fix is live in the running process.")
' 2>/dev/null || say "  could not read the answer from /access/why."
  fi
fi

# ---- proving the server serves it --------------------------------------------
#
# A file on disk is not the same claim as a file being served. baja-server hands modules
# out through /script, and between the restart above and that endpoint there is room for
# an in-memory cache, a stale worker, or a path that resolves somewhere other than where
# this script just wrote. Each of those looks identical from the outside: the deploy says
# installed, the browser runs the old code, and the next hour is spent debugging the
# wrong thing.
#
# So every module this run installed is asked for BACK, through the running server, and
# checked for the marker that identifies the new version. A miss here is not fatal -- the
# bytes are on disk and a second bounce usually settles it -- but it is said plainly.
if [[ $DO_API -eq 1 && ${#SERVED_CHECK[@]} -gt 0 && $DO_RESTART -eq 1 ]]; then
  step "Checking the server serves what was installed"
  SERVED_BAD=0
  for entry in "${SERVED_CHECK[@]}"; do
    f="${entry%%|*}"; mk="${entry#*|}"
    # Only lionscript modules go through /script; python is loaded from disk per call.
    case "$f" in *.js) ;; *) continue ;; esac
    dir="${f%/*}"; base="${f##*/}"
    enc="${dir//\//%2F}"
    # THE BODY IS JSON, AND THE FILE IS A STRING INSIDE IT. /script answers
    # {rule_value: "<the whole file>"}, so every quote in the source arrives as \" and every
    # newline as \n. Grepping the raw body for a marker taken from the source therefore FAILS
    # for any marker containing a quote -- which reported baja/home.js as served stale, through
    # two deploys and several restarts, on a marker of data-door="research" while the file was
    # current the whole time. Twenty minutes went into a server that was doing nothing wrong.
    #
    # So rule_value is decoded first and the marker is matched against the file itself. python3
    # is already required by this script for the dist patches.
    raw="$(curl -fsS "localhost:$PORT/script?spath=$enc&rule_name=$base&v=$(date +%s)" 2>/dev/null || true)"
    if [[ -z "$raw" ]]; then
      say "  $f: the server did not answer for it on port $PORT"; SERVED_BAD=$((SERVED_BAD+1)); continue
    fi
    body="$(printf '%s' "$raw" | python3 -c 'import json,sys
try:
    sys.stdout.write(json.load(sys.stdin).get("rule_value") or "")
except Exception:
    pass' 2>/dev/null || true)"
    # A body that would not decode is still worth checking as it came: better a marker matched
    # against raw JSON than no check at all.
    [[ -n "$body" ]] || body="$raw"

    # AND THE DISK IS READ BEFORE THE SERVER IS BLAMED. "on disk but the server is still handing
    # out the old one" was an assumption, not a finding: a group that did not install leaves an
    # old file on disk, which is a different fault with a different fix, and saying the wrong one
    # sends somebody to restart a server that was never the problem.
    if [[ -f "$APPS_DIR/$f" ]] && ! grep -q -F -- "$mk" "$APPS_DIR/$f"; then
      say "  $f: NOT INSTALLED -- the marker is not in the file on disk either, so this did not"
      say "      reach the server because it was never written. Check the install_group above."
      SERVED_BAD=$((SERVED_BAD+1)); continue
    fi
    if printf '%s' "$body" | grep -q -F -- "$mk"; then
      say "  $f: served, current"
    else
      say "  $f: SERVED STALE -- on disk but the server is still handing out the old one"
      SERVED_BAD=$((SERVED_BAD+1))
    fi
  done
  if [[ $SERVED_BAD -gt 0 ]]; then
    say ""
    say "  $SERVED_BAD file(s) are on disk but not being served. Bounce it again:"
    say "      sudo systemctl restart baja-server"
    say "  and if they are still stale, the server is loading them from somewhere other"
    say "  than $APPS_DIR -- check APPS_DIR against the service's own working directory."
  fi
fi

say ""
say "Done. Hard-refresh the browser (the app is cached): Ctrl-Shift-R, or Cmd-Shift-R."
[[ $DO_WEB -eq 1 ]] || say "The Angular app was not touched. Add --frontend to build and install it too."
