#!/bin/sh
# Zero-dependency POSIX sh + awk exact-minute todo reminder engine for Android MacroDroid.
# No root, no Termux, no network. Safe for Android mksh/toybox and Linux/Git-Bash sh.

set -eu

VAULT_DIR="${OBSIDIAN_VAULT_DIR:-/sdcard/Documents/ObsidianVault}"
DIARY_FOLDER="日记"
DIARY_FOLDER_EXPLICIT=0
STATE_DIR="${OBSIDIAN_REMINDER_STATE_DIR:-/sdcard/ObsidianJournalReminder}"
CATCHUP_GRACE=2
NOW_OVERRIDE=""
DRY_RUN=0
CMD="step"

while [ "$#" -gt 0 ]; do
  case "$1" in
    step|due-msg|due-id|dirty)
      CMD="$1"
      shift
      ;;
    --vault)
      VAULT_DIR="$2"
      shift 2
      ;;
    --diary-folder)
      DIARY_FOLDER="$2"
      DIARY_FOLDER_EXPLICIT=1
      shift 2
      ;;
    --state-dir)
      STATE_DIR="$2"
      shift 2
      ;;
    --grace)
      CATCHUP_GRACE="$2"
      shift 2
      ;;
    --now)
      NOW_OVERRIDE="$2"
      shift 2
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    *)
      shift
      ;;
  esac
done

# Quick field readers for MacroDroid actions (zero trailing newline, zero side effects)
if [ "$CMD" = "due-msg" ]; then
  if [ -f "$STATE_DIR/last-due-msg.txt" ]; then
    cat "$STATE_DIR/last-due-msg.txt"
  fi
  exit 0
fi

if [ "$CMD" = "due-id" ]; then
  if [ -f "$STATE_DIR/last-due-id.txt" ]; then
    cat "$STATE_DIR/last-due-id.txt"
  else
    printf '0'
  fi
  exit 0
fi

# Resolve current date/time components without GNU-only flags
if [ -n "$NOW_OVERRIDE" ]; then
  TODAY="${NOW_OVERRIDE%% *}"
  TIME_PART="${NOW_OVERRIDE#* }"
  NOW_H="${TIME_PART%%:*}"
  REST_T="${TIME_PART#*:}"
  NOW_M="${REST_T%%:*}"
  if [ "$REST_T" = "$NOW_M" ]; then
    NOW_S="00"
  else
    NOW_S="${REST_T#*:}"
  fi
else
  TODAY="$(date +%Y-%m-%d)"
  NOW_H="$(date +%H)"
  NOW_M="$(date +%M)"
  NOW_S="$(date +%S)"
fi

strip_zero() {
  v="$1"
  while [ "${#v}" -gt 1 ] && [ "${v#0}" != "$v" ]; do
    v="${v#0}"
  done
  printf '%s' "$v"
}

H_NUM="$(strip_zero "$NOW_H")"
M_NUM="$(strip_zero "$NOW_M")"
S_NUM="$(strip_zero "$NOW_S")"
NOW_MIN=$(( H_NUM * 60 + M_NUM ))

# Pure POSIX previous-date calculation (avoids GNU date -d incompatibility on Android toybox)
prev_date_of() {
  d_str="$1"
  y="$(strip_zero "${d_str%%-*}")"
  rest="${d_str#*-}"
  mo="$(strip_zero "${rest%%-*}")"
  da="$(strip_zero "${rest#*-}")"
  if [ "$da" -gt 1 ]; then
    da=$(( da - 1 ))
  else
    if [ "$mo" -gt 1 ]; then
      mo=$(( mo - 1 ))
    else
      mo=12
      y=$(( y - 1 ))
    fi
    case "$mo" in
      1|3|5|7|8|10|12) da=31 ;;
      4|6|9|11) da=30 ;;
      2)
        if [ $(( y % 400 )) -eq 0 ] || { [ $(( y % 4 )) -eq 0 ] && [ $(( y % 100 )) -ne 0 ]; }; then
          da=29
        else
          da=28
        fi
        ;;
    esac
  fi
  printf '%04d-%02d-%02d' "$y" "$mo" "$da"
}

PREV_DAY="$(prev_date_of "$TODAY")"

# Read diaryFolder from plugin data.json when not explicitly passed via --diary-folder
if [ "$DIARY_FOLDER_EXPLICIT" -eq 0 ]; then
  DATA_JSON="$VAULT_DIR/.obsidian-mobile/plugins/obsidian-journal-timeline/data.json"
  if [ ! -f "$DATA_JSON" ]; then
    DATA_JSON="$VAULT_DIR/.obsidian/plugins/obsidian-journal-timeline/data.json"
  fi
  if [ -f "$DATA_JSON" ]; then
    PARSED_FOLDER="$(sed -n 's/.*"diaryFolder"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$DATA_JSON" | head -n 1)"
    if [ -n "$PARSED_FOLDER" ]; then
      DIARY_FOLDER="$PARSED_FOLDER"
    fi
  fi
fi

# Path traversal guard: reject any `..` segment or Windows drive prefix
has_parent_segment() {
  case "/$1/" in
    */../*) return 0 ;;
  esac
  return 1
}

# Protected directory guard (mirrors AGENTS.md: 自由笔记/, Notes/, 可能箱/, 屏幕时间/ at any nesting level)
is_protected_rel() {
  rel_low="$(printf '%s' "$1" | sed 's|\\|/|g' | tr 'A-Z' 'a-z')"
  rel_wrapped="/${rel_low#/}"
  case "$rel_wrapped" in
    */自由笔记/*|*/notes/*|*/可能箱/*|*/屏幕时间/*|*/自由笔记|*/notes|*/可能箱|*/屏幕时间)
      return 0
      ;;
  esac
  return 1
}

file_mtime() {
  f="$1"
  if [ -z "$f" ] || [ ! -f "$f" ]; then
    printf '0'
    return 0
  fi
  mt="$(stat -c %Y "$f" 2>/dev/null || stat -f %m "$f" 2>/dev/null || printf '0')"
  case "$mt" in
    ''|*[!0-9]*) printf '0' ;;
    *) printf '%s' "$mt" ;;
  esac
}

find_diary() {
  target_date="$1"
  raw_folder="$(printf '%s' "$DIARY_FOLDER" | sed 's|\\|/|g; s|^[[:space:]]*||; s|[[:space:]]*$||')"
  case "$raw_folder" in
    [A-Za-z]:*) return 0 ;;
  esac
  clean_folder="$(printf '%s' "$raw_folder" | sed 's|//*|/|g; s|^/*||; s|/*$||')"
  [ -n "$clean_folder" ] || clean_folder="日记"
  if has_parent_segment "$clean_folder" || is_protected_rel "$clean_folder"; then
    return 0
  fi
  yy="${target_date%%-*}"
  rem="${target_date#*-}"
  mm="${rem%%-*}"
  std_rel="$clean_folder/$yy/$mm/$target_date.md"
  std="$VAULT_DIR/$std_rel"
  if [ -f "$std" ] && ! is_protected_rel "$std_rel"; then
    printf '%s' "$std"
    return 0
  fi
  root="$VAULT_DIR/$clean_folder"
  if [ ! -d "$root" ]; then
    return 0
  fi
  found="$(find "$root" -type f -name "$target_date.md" 2>/dev/null | {
    best_path=""
    best_mt=-1
    while IFS= read -r cand; do
      [ -n "$cand" ] || continue
      rel="${cand#"$VAULT_DIR"/}"
      if is_protected_rel "$rel"; then
        continue
      fi
      mt="$(file_mtime "$cand")"
      if [ -z "$best_path" ] || [ "$mt" -gt "$best_mt" ]; then
        best_path="$cand"
        best_mt="$mt"
      elif [ "$mt" -eq "$best_mt" ]; then
        first_lex="$(printf '%s\n%s\n' "$cand" "$best_path" | LC_ALL=C sort | head -n 1)"
        if [ "$first_lex" = "$cand" ]; then
          best_path="$cand"
        fi
      fi
    done
    printf '%s' "$best_path"
  })"
  printf '%s' "$found"
}

TODAY_FILE="$(find_diary "$TODAY")"
PREV_FILE="$(find_diary "$PREV_DAY")"
CUR_STAMP="${TODAY}|$(file_mtime "$TODAY_FILE")|$(file_mtime "$PREV_FILE")"

if [ "$CMD" = "dirty" ]; then
  LAST_STAMP=""
  if [ -f "$STATE_DIR/last-stamp.txt" ]; then
    LAST_STAMP="$(cat "$STATE_DIR/last-stamp.txt")"
  fi
  if [ "$CUR_STAMP" != "$LAST_STAMP" ]; then
    printf '1'
  else
    printf '0'
  fi
  exit 0
fi

# Resolve awk binary
AWK_BIN=""
if command -v awk >/dev/null 2>&1; then
  AWK_BIN="awk"
elif command -v toybox >/dev/null 2>&1 && toybox awk 'BEGIN{exit 0}' >/dev/null 2>&1; then
  AWK_BIN="toybox awk"
else
  printf '0'
  exit 0
fi

SENT_FILE="$STATE_DIR/sent-${TODAY}.txt"
SEQ_FILE="$STATE_DIR/notify-seq-${TODAY}.txt"

# State directory writes & old-date cleanup MUST ONLY happen when DRY_RUN=0
if [ "$DRY_RUN" -eq 0 ]; then
  mkdir -p "$STATE_DIR"
  for old in "$STATE_DIR"/sent-*.txt "$STATE_DIR"/notify-seq-*.txt; do
    [ -e "$old" ] || continue
    if [ "$old" != "$SENT_FILE" ] && [ "$old" != "$SEQ_FILE" ]; then
      rm -f "$old"
    fi
  done
  [ -f "$SENT_FILE" ] || : > "$SENT_FILE"
fi

if [ -z "$TODAY_FILE" ] || [ ! -f "$TODAY_FILE" ]; then
  if [ "$DRY_RUN" -eq 0 ]; then
    printf '%s' "$CUR_STAMP" > "$STATE_DIR/last-stamp.txt"
    : > "$STATE_DIR/last-due-msg.txt"
    printf '0' > "$STATE_DIR/last-due-id.txt"
  fi
  if [ "$DRY_RUN" -eq 1 ]; then
    printf '{"date":"%s","nowMin":%d,"dueCount":0,"waitSec":0,"msg":""}\n' "$TODAY" "$NOW_MIN"
  else
    printf '0'
  fi
  exit 0
fi

# Temporary file stays out of STATE_DIR during --dry-run (100% zero side effects)
if [ "$DRY_RUN" -eq 1 ]; then
  TMP_BASE="${TMPDIR:-/tmp}"
  ITEMS_TMP="$TMP_BASE/.obs-todo-items-$$.tmp"
else
  ITEMS_TMP="$STATE_DIR/.items-$$.tmp"
fi
trap 'rm -f "$ITEMS_TMP"' EXIT

BOM_STR="$(printf '\357\273\277')"
FWSP_STR="$(printf '\343\200\200')"

$AWK_BIN -v TODAY="$TODAY" -v PREV_FILE="$PREV_FILE" -v BOM="$BOM_STR" -v FWSP="$FWSP_STR" '
function strip_bom(s) {
  if (BOM != "" && index(s, BOM) == 1) {
    return (length(s) > length(BOM) ? substr(s, length(BOM) + 1) : "")
  }
  return s
}
function rtrim(s,   fl) {
  s = "" s
  sub(/[ \t\r]+$/, "", s)
  if (FWSP != "") {
    fl = length(FWSP)
    while (length(s) >= fl && substr(s, length(s) - fl + 1) == FWSP) {
      s = (length(s) > fl ? substr(s, 1, length(s) - fl) : "")
      sub(/[ \t\r]+$/, "", s)
    }
  }
  return s
}
function trim(s,   fl) {
  s = rtrim(s)
  sub(/^[ \t\r]+/, "", s)
  if (FWSP != "") {
    fl = length(FWSP)
    while (index(s, FWSP) == 1) {
      s = (length(s) > fl ? substr(s, fl + 1) : "")
      sub(/^[ \t\r]+/, "", s)
    }
  }
  return s
}
function leading_ws_len(s,   tmp) {
  tmp = s
  if (FWSP != "") gsub(FWSP, " ", tmp)
  if (match(tmp, /^[ \t]+/)) return RLENGTH
  return 0
}
function floor_div60(x) {
  if (x >= 0) return int(x / 60)
  return -int((-x + 59) / 60)
}
function mod60(x,   r) {
  r = x % 60
  if (r < 0) r += 60
  return r
}
function abs_val(x) {
  return (x < 0 ? -x : x)
}
function fmt_hhmm(m,   h, mm) {
  h = int(m / 60)
  mm = m % 60
  return sprintf("%02d:%02d", h, mm)
}
function is_leap_year(y) {
  return ((y % 400 == 0) || (y % 4 == 0 && y % 100 != 0))
}
function days_in_month(y, m) {
  if (m == 1 || m == 3 || m == 5 || m == 7 || m == 8 || m == 10 || m == 12) return 31
  if (m == 4 || m == 6 || m == 9 || m == 11) return 30
  if (m == 2) return (is_leap_year(y) ? 29 : 28)
  return 0
}
function is_valid_ymd(s,   y, m, d, dim) {
  if (s !~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]$/) return 0
  y = int(substr(s, 1, 4) + 0)
  m = int(substr(s, 6, 2) + 0)
  d = int(substr(s, 9, 2) + 0)
  if (m < 1 || m > 12) return 0
  dim = days_in_month(y, m)
  return (d >= 1 && d <= dim)
}
function day_index_of(s,   y, m, d, a, yr, mo) {
  if (!is_valid_ymd(s)) return -999999999
  y = int(substr(s, 1, 4) + 0)
  m = int(substr(s, 6, 2) + 0)
  d = int(substr(s, 9, 2) + 0)
  if (m <= 2) y--
  a = int(y / 400)
  yr = y - a * 400
  mo = (m > 2 ? m - 3 : m + 9)
  return a * 146097 + yr * 365 + int(yr / 4) - int(yr / 100) + int((153 * mo + 2) / 5) + d - 719468
}
function lock_target_date(tag, today_str,   yr, d_idx, t_str, c_idx, t_yr, res) {
  if (is_valid_ymd(tag)) return tag
  if (tag !~ /^[0-9][0-9]-[0-9][0-9]$/) return ""
  if (!is_valid_ymd("2000-" tag)) return ""
  d_idx = day_index_of(today_str)
  if (d_idx < -900000000) return ""
  yr = int(substr(today_str, 1, 4) + 0)
  t_str = sprintf("%04d-%s", yr, tag)
  c_idx = (is_valid_ymd(t_str) ? day_index_of(t_str) : day_index_of(sprintf("%04d-02-28", yr)))
  t_yr = (d_idx - c_idx > 180 ? yr + 1 : yr)
  res = sprintf("%04d-%s", t_yr, tag)
  return (is_valid_ymd(res) ? res : "")
}
function parse_clock(s,   h, mm) {
  gsub(/:/, "", s)
  if (s !~ /^[0-9][0-9][0-9][0-9]$/) return -1
  h = int(substr(s, 1, 2) + 0)
  mm = int(substr(s, 3, 2) + 0)
  if (h < 0 || h > 23 || mm < 0 || mm > 59) return -1
  return h * 60 + mm
}
function has_unmatched_open_paren(s,   tmp, i, c, d) {
  tmp = s
  gsub(/（/, "(", tmp)
  gsub(/）/, ")", tmp)
  d = 0
  for (i = 1; i <= length(tmp); i++) {
    c = substr(tmp, i, 1)
    if (c == "(") d++
    else if (c == ")" && d > 0) d--
  }
  return d > 0
}
function strip_marker(s, out,   m, raw, pref) {
  out["clean"] = s
  out["marker"] = ""
  if (match(s, /[1-9][0-9]?(\)|）)$/)) {
    raw = substr(s, RSTART, RLENGTH)
    pref = (RSTART > 1 ? substr(s, 1, RSTART - 1) : "")
    if (trim(pref) != "" && pref !~ /[0-9]$/ && !has_unmatched_open_paren(pref)) {
      m = raw
      sub(/）$/, ")", m)
      out["clean"] = pref
      out["marker"] = m
    }
  }
}
function strip_var_marker(s, out,   raw, pref) {
  out["clean"] = s
  out["vdef"] = ""
  if (match(s, /[A-Z](\)|）)$/)) {
    raw = substr(s, RSTART, RLENGTH)
    pref = (RSTART > 1 ? substr(s, 1, RSTART - 1) : "")
    if (trim(pref) != "" && !has_unmatched_open_paren(pref)) {
      out["clean"] = pref
      out["vdef"] = substr(raw, 1, 1)
    }
  }
}
function strip_disambig_quote(s,   len) {
  len = length(s)
  if (len >= 2 && substr(s, len, 1) == "\047" && substr(s, len - 1, 1) ~ /^[0-9]$/) {
    return substr(s, 1, len - 1)
  }
  return s
}
function parse_var_ref_prefix(s, out,   c1, rest, rlen, sep_len, after_sep) {
  out["vref"] = ""
  out["sep"] = ""
  out["sub"] = ""
  if (length(s) < 2) return 0
  c1 = substr(s, 1, 1)
  if (c1 !~ /^[A-Z]$/) return 0
  rest = substr(s, 2)
  if (substr(rest, 1, 1) == ")") {
    rlen = 1
  } else if (index(rest, "）") == 1) {
    rlen = length("）")
  } else {
    return 0
  }
  after_sep = (length(rest) > rlen ? substr(rest, rlen + 1) : "")
  if (after_sep == "") {
    out["vref"] = c1
    return 1
  }
  if (substr(after_sep, 1, 1) == ":") {
    sep_len = 1
  } else if (index(after_sep, "：") == 1) {
    sep_len = length("：")
  } else {
    return 0
  }
  if (length(after_sep) <= sep_len) return 0
  out["vref"] = c1
  out["sep"] = substr(after_sep, 1, sep_len)
  out["sub"] = substr(after_sep, sep_len + 1)
  return 1
}
function apply_title_vars(raw_title, vmap, allow_define,   vm, base, vr, resolved) {
  strip_var_marker(trim(raw_title), vm)
  base = strip_disambig_quote(trim(vm["clean"]))
  resolved = base
  if (parse_var_ref_prefix(base, vr)) {
    if (vr["vref"] in vmap) {
      resolved = vmap[vr["vref"]] vr["sep"] vr["sub"]
    }
  }
  if (allow_define && vm["vdef"] != "" && resolved != "" && !(vm["vdef"] in vmap)) {
    vmap[vm["vdef"]] = resolved
  }
  return resolved
}
function resolve_minute_group_vars(group, vmap,   n, names, mins, raw_names, i, id, rname, sig) {
  n = minute_parts(group, names, mins, raw_names)
  if (n <= 0) return group
  mgroup_seq++
  id = mgroup_seq
  mgroup_cnt[id] = n
  sig = ""
  for (i = 1; i <= n; i++) {
    rname = apply_title_vars(raw_names[i], vmap, 1)
    mgroup_name[id, i] = rname
    mgroup_min[id, i] = mins[i]
    sig = (i == 1 ? rname "\034" mins[i] : sig "\034" rname "\034" mins[i])
  }
  mgroup_sig[id] = sig
  return "{@MG:" id "}"
}
function same_resolved_title(t1, t2,   id1, id2) {
  if (t1 == t2) return 1
  if (substr(t1, 1, 5) == "{@MG:" && substr(t2, 1, 5) == "{@MG:") {
    id1 = substr(t1, 6, length(t1) - 6) + 0
    id2 = substr(t2, 6, length(t2) - 6) + 0
    return (mgroup_sig[id1] == mgroup_sig[id2])
  }
  return 0
}
function find_last_eq(s,   pos, best, rest, idx, eq_len) {
  best = 0
  pos = 0
  rest = s
  while ((idx = index(rest, "=")) > 0) {
    pos += idx
    if (pos > best) best = pos
    if (idx >= length(rest)) break
    rest = substr(rest, idx + 1)
  }
  eq_len = length("＝")
  pos = 0
  rest = s
  while ((idx = index(rest, "＝")) > 0) {
    if (pos + idx > best) best = pos + idx
    pos += idx + eq_len - 1
    if (idx + eq_len > length(rest)) break
    rest = substr(rest, idx + eq_len)
  }
  return best
}
function parse_plan_spec(spec, out,   a, b, s1, s2) {
  spec = trim(spec)
  out["start"] = -1
  out["end"] = -1
  if (match(spec, /^([01][0-9]|2[0-3]):?[0-5][0-9][ \t]*[-.][ \t]*([01][0-9]|2[0-3]):?[0-5][0-9]$/)) {
    a = spec
    sub(/[ \t]*[-.][ \t]*([01][0-9]|2[0-3]):?[0-5][0-9]$/, "", a)
    b = spec
    sub(/^([01][0-9]|2[0-3]):?[0-5][0-9][ \t]*[-.][ \t]*/, "", b)
    s1 = parse_clock(a)
    s2 = parse_clock(b)
    if (s1 >= 0 && s2 > s1) {
      out["start"] = s1
      out["end"] = s2
      return 1
    }
    return 0
  }
  if (match(spec, /^\.([01][0-9]|2[0-3]):?[0-5][0-9]$/)) {
    s2 = parse_clock(substr(spec, 2))
    if (s2 >= 0) {
      out["end"] = s2
      return 1
    }
    return 0
  }
  if (match(spec, /^([01][0-9]|2[0-3]):?[0-5][0-9]$/)) {
    s1 = parse_clock(spec)
    if (s1 >= 0) {
      out["start"] = s1
      return 1
    }
    return 0
  }
  return 0
}
function is_protected_plan_prefix(pref) {
  if (pref == "") return 1
  if (pref ~ /[0-9.:\/-]$/) return 1
  if (pref ~ /：$/) return 1
  if (pref ~ /[vV]$/) return 1
  return 0
}
function count_substr(s, needle,   c, pos, nlen, rest) {
  c = 0
  nlen = length(needle)
  if (nlen <= 0) return 0
  rest = s
  while ((pos = index(rest, needle)) > 0) {
    c++
    if (pos + nlen > length(rest)) break
    rest = substr(rest, pos + nlen)
  }
  return c
}
function extract_main_title(t,   s, i1, i2, cut) {
  s = trim(t)
  i1 = index(s, ":")
  i2 = index(s, "：")
  cut = 0
  if (i1 > 1 && (i2 <= 1 || i1 < i2)) cut = i1
  else if (i2 > 1) cut = i2
  if (cut > 1) s = rtrim(substr(s, 1, cut - 1))
  return s
}
function is_sleep_title(t,   main) {
  main = extract_main_title(t)
  return (main == "睡觉" || main == "上床" || main == "入睡" || main == "就寝" || main == "睡眠")
}
function is_main_title_match(plan_t, ref_t) {
  if (ref_t == "") return 0
  if (index(ref_t, ":") > 0 || index(ref_t, "：") > 0) return 0
  return (extract_main_title(plan_t) == ref_t)
}
function minute_parts(group, names, mins, raw_names,   parts, n, i, v, stem, raw_name, vm, clean_name, num_str) {
  if (substr(group, 1, 1) != "{" || substr(group, length(group)) != "}") return 0
  n = split(substr(group, 2, length(group) - 2), parts, "/")
  for (i = 1; i <= n; i++) {
    v = parts[i]
    if (!match(v, /[0-9]+m$/) || RSTART <= 1) return 0
    stem = substr(v, 1, RSTART - 1)
    num_str = substr(v, RSTART, RLENGTH - 1)
    if (substr(stem, length(stem), 1) == "-") return 0
    if (stem !~ /^[^ \t#+{}]+(#[^ \t#+{}]+)?$/) return 0
    raw_name = stem
    sub(/#.*/, "", raw_name)
    strip_var_marker(raw_name, vm)
    clean_name = strip_disambig_quote(trim(vm["clean"]))
    if (clean_name == "" || clean_name ~ /^[0-9]+$/) return 0
    mins[i] = num_str + 0
    if (mins[i] < 1 || mins[i] > 9007199254740991) return 0
    names[i] = clean_name
    raw_names[i] = raw_name
  }
  return n
}
function parse_inline_plan_suffix(body, out,   s, mk, mk2, vm, vm2, p1, p2, pref, got_plan, up_cnt, dn_cnt, arr_char, arr_len, before_arr, group, names, mins, raw_names, clean_base) {
  if (substr(body, 1, 1) == "{") {
    group = substr(body, 1, index(body, "}"))
    if (!minute_parts(group, names, mins, raw_names)) { out["invalid"] = 1; return }
    s = substr(body, length(group)+1)
    parse_inline_plan_suffix("}" s, out)
    if (out["raw_title"] != "}") out["invalid"] = 1
    out["title"] = group
    out["raw_title"] = group
    return
  }
  s = body
  if (match(s, /#[^ \t#]+$/) && RSTART > 1) {
    s = substr(s, 1, RSTART - 1)
  }
  out["pstart_min"] = NONE
  out["pend_min"] = NONE
  out["is_up"] = 0
  out["is_down"] = 0
  out["title"] = ""
  out["raw_title"] = ""
  out["marker"] = ""
  out["invalid"] = 0
  got_plan = 0

  if (match(s, /[0-5][0-9]\.[0-5][0-9]$/)) {
    p1 = int(substr(s, RSTART, 2) + 0)
    p2 = int(substr(s, RSTART + 3, 2) + 0)
    pref = (RSTART > 1 ? substr(s, 1, RSTART - 1) : "")
    strip_marker(pref, mk)
    if (mk["clean"] != "" && (mk["marker"] != "" || !is_protected_plan_prefix(mk["clean"]))) {
      s = mk["clean"]
      out["marker"] = mk["marker"]
      out["pstart_min"] = p1
      out["pend_min"] = p2
      got_plan = 1
    }
  }
  if (!got_plan && match(s, /\.[0-5][0-9]$/)) {
    p2 = int(substr(s, RSTART + 1, 2) + 0)
    pref = (RSTART > 1 ? substr(s, 1, RSTART - 1) : "")
    strip_marker(pref, mk)
    if (mk["clean"] != "" && (mk["marker"] != "" || !is_protected_plan_prefix(mk["clean"]))) {
      s = mk["clean"]
      out["marker"] = mk["marker"]
      out["pend_min"] = p2
      got_plan = 1
    }
  }
  if (!got_plan && match(s, /[0-5][0-9]$/)) {
    p1 = int(substr(s, RSTART, 2) + 0)
    pref = (RSTART > 1 ? substr(s, 1, RSTART - 1) : "")
    strip_marker(pref, mk)
    if (mk["clean"] != "" && (mk["marker"] != "" || !is_protected_plan_prefix(mk["clean"]))) {
      s = mk["clean"]
      out["marker"] = mk["marker"]
      out["pstart_min"] = p1
      got_plan = 1
    }
  }
  if (!got_plan) {
    strip_marker(s, mk)
    if (mk["marker"] != "") {
      s = mk["clean"]
      out["marker"] = mk["marker"]
    }
  }
  s = trim(s)

  up_cnt = count_substr(body, "↑")
  dn_cnt = count_substr(body, "↓")
  if (up_cnt + dn_cnt == 0) {
    out["raw_title"] = s
    strip_var_marker(s, vm)
    clean_base = strip_disambig_quote(trim(vm["clean"]))
    out["title"] = clean_base
    if (clean_base == "") out["invalid"] = 1
    return
  }
  if (up_cnt + dn_cnt > 1) {
    out["invalid"] = 1
    return
  }
  arr_char = (up_cnt == 1 ? "↑" : "↓")
  arr_len = length(arr_char)
  if (length(s) < arr_len || substr(s, length(s) - arr_len + 1) != arr_char || index(s, "#") > 0) {
    out["invalid"] = 1
    return
  }
  before_arr = (length(s) > arr_len ? substr(s, 1, length(s) - arr_len) : "")
  strip_marker(before_arr, mk2)
  if (out["marker"] != "" || mk2["marker"] != "" || before_arr ~ /^[1-9][0-9]?(\)|）)$/) {
    out["invalid"] = 1
    return
  }
  out["is_up"] = (up_cnt == 1 ? 1 : 0)
  out["is_down"] = (dn_cnt == 1 ? 1 : 0)
  out["raw_title"] = trim(before_arr)
  strip_var_marker(trim(before_arr), vm2)
  out["title"] = strip_disambig_quote(trim(vm2["clean"]))
}
function resolve_plan_end_abs(end_abs, plan_end_min, linked_pend_abs, same_hour_base_abs,   delta) {
  if (linked_pend_abs != NONE) return linked_pend_abs
  if (plan_end_min == NONE) return NONE
  if (same_hour_base_abs != NONE) return same_hour_base_abs + plan_end_min
  delta = mod60(end_abs) - plan_end_min
  if (delta < -30) delta += 60
  else if (delta > 30) delta -= 60
  return end_abs - delta
}
function resolve_plan_fields(p, l_ps_min, l_pe_min, l_ps_abs, l_pe_abs, line_base_abs, out) {
  out["ps_min"] = (p["pstart_min"] != NONE ? p["pstart_min"] : l_ps_min)
  out["pe_min"] = (p["pend_min"] != NONE ? p["pend_min"] : l_pe_min)
  if (p["pstart_min"] != NONE) {
    out["l_ps_abs"] = ((p["is_up"] || p["is_down"]) ? line_base_abs + p["pstart_min"] : NONE)
  } else {
    out["l_ps_abs"] = l_ps_abs
  }
  if (p["pend_min"] != NONE) {
    out["l_pe_abs"] = ((p["is_up"] || p["is_down"]) ? line_base_abs + p["pend_min"] : NONE)
  } else {
    out["l_pe_abs"] = l_pe_abs
  }
}
function mark_plan_used(pid, val) {
  if (pid > 0) plan_used[pid] = val
  else if (pid < 0) np_used[-pid] = val
}
function release_plan_pair(p1, p2) {
  mark_plan_used(p1, 0)
  mark_plan_used(p2, 0)
}
function init_pair_out(pair_out) {
  pair_out["hit"] = 0
  pair_out["p1"] = 0
  pair_out["p2"] = 0
  pair_out["title"] = ""
  pair_out["ps_min"] = NONE
  pair_out["pe_min"] = NONE
  pair_out["ps_abs"] = NONE
  pair_out["pe_abs"] = NONE
}
function resolve_up_ref(hr, ref_title, is_today, pair_out,   pass, best_hr, best_idx, k, m, e_hr, first_same, last_same, earlier_idx, earlier_np, matched, hit_np) {
  init_pair_out(pair_out)

  # 1. Search current day unmarked plans (strictly earlier hour, nearest hour DESC then left-to-right)
  best_hr = -1
  best_idx = 0
  for (pass = 1; pass <= (ref_title == "" ? 1 : 2); pass++) {
    for (k = 1; k <= plan_cnt; k++) {
      if (plan_used[k] || plan_hr[k] >= hr) continue
      if (pass == 1) matched = (ref_title == "" || plan_title[k] == ref_title)
      else matched = is_main_title_match(plan_title[k], ref_title)
      if (!matched) continue
      if (plan_hr[k] > best_hr) {
        best_hr = plan_hr[k]
        best_idx = k
      }
    }
    if (best_idx > 0) break
  }

  if (best_idx > 0) {
    plan_used[best_idx] = 1
    earlier_idx = 0
    earlier_np = 0
    if (plan_ps_abs[best_idx] == NONE && plan_pe_abs[best_idx] != NONE) {
      e_hr = -1
      first_same = 0
      last_same = 0
      for (m = 1; m < best_idx; m++) {
        if (plan_used[m]) continue
        if (plan_title[m] != plan_title[best_idx]) continue
        if (plan_hr[m] > e_hr) {
          e_hr = plan_hr[m]
          first_same = m
          last_same = m
        } else if (plan_hr[m] == e_hr) {
          last_same = m
        }
      }
      if (last_same > 0) {
        if (plan_ps_abs[last_same] != NONE && plan_pe_abs[last_same] == NONE) {
          if (first_same != last_same) {
            plan_used[best_idx] = 0
            best_idx = first_same
            plan_used[best_idx] = 1
          } else {
            earlier_idx = first_same
          }
        }
      } else if (is_today && hr < 6) {
        e_hr = -1
        first_same = 0
        last_same = 0
        for (m = 1; m <= np_cnt; m++) {
          if (np_used[m] || np_title[m] != plan_title[best_idx]) continue
          if (e_hr < 0) {
            e_hr = np_hr[m]
            first_same = m
            last_same = m
          } else if (np_hr[m] == e_hr) {
            last_same = m
          } else {
            break
          }
        }
        if (last_same > 0 && np_ps_abs[last_same] != NONE && np_pe_abs[last_same] == NONE) {
          if (first_same != last_same) {
            plan_used[best_idx] = 0
            np_used[first_same] = 1
            pair_out["hit"] = 1
            pair_out["p1"] = -first_same
            pair_out["title"] = np_title[first_same]
            pair_out["ps_min"] = np_ps_min[first_same]
            pair_out["ps_abs"] = np_ps_abs[first_same]
            pair_out["pe_min"] = np_pe_min[first_same]
            pair_out["pe_abs"] = np_pe_abs[first_same]
            return 1
          }
          earlier_np = first_same
        }
      }
    }
    pair_out["hit"] = 1
    pair_out["p1"] = best_idx
    pair_out["title"] = plan_title[best_idx]
    pair_out["pe_min"] = plan_pe_min[best_idx]
    pair_out["pe_abs"] = plan_pe_abs[best_idx]
    if (earlier_idx > 0) {
      plan_used[earlier_idx] = 1
      pair_out["p2"] = earlier_idx
      pair_out["ps_min"] = plan_ps_min[earlier_idx]
      pair_out["ps_abs"] = plan_ps_abs[earlier_idx]
    } else if (earlier_np > 0) {
      np_used[earlier_np] = 1
      pair_out["p2"] = -earlier_np
      pair_out["ps_min"] = np_ps_min[earlier_np]
      pair_out["ps_abs"] = np_ps_abs[earlier_np]
    } else {
      pair_out["ps_min"] = plan_ps_min[best_idx]
      pair_out["ps_abs"] = plan_ps_abs[best_idx]
    }
    return 1
  }

  # 2. For 00:00-05:59 today, fallback to yesterday >= 18:00 unconsumed unmarked plans (already ordered hr DESC, left-to-right)
  if (!is_today || hr >= 6 || np_cnt <= 0) return 0
  hit_np = 0
  for (pass = 1; pass <= (ref_title == "" ? 1 : 2); pass++) {
    for (k = 1; k <= np_cnt; k++) {
      if (np_used[k]) continue
      if (pass == 1) matched = (ref_title == "" || np_title[k] == ref_title)
      else matched = is_main_title_match(np_title[k], ref_title)
      if (!matched) continue
      hit_np = k
      break
    }
    if (hit_np > 0) break
  }
  if (hit_np > 0) {
    np_used[hit_np] = 1
    earlier_np = 0
    if (np_ps_abs[hit_np] == NONE && np_pe_abs[hit_np] != NONE) {
      e_hr = -1
      first_same = 0
      last_same = 0
      for (m = 1; m <= np_cnt; m++) {
        if (np_used[m] || m == hit_np || np_title[m] != np_title[hit_np]) continue
        if (np_hr[m] > np_hr[hit_np] || (np_hr[m] == np_hr[hit_np] && m > hit_np)) continue
        if (e_hr < 0 || np_hr[m] > e_hr) {
          e_hr = np_hr[m]
          first_same = m
          last_same = m
        } else if (np_hr[m] == e_hr) {
          last_same = m
        }
      }
      if (last_same > 0 && np_ps_abs[last_same] != NONE && np_pe_abs[last_same] == NONE) {
        if (first_same != last_same) {
          np_used[hit_np] = 0
          hit_np = first_same
          np_used[hit_np] = 1
        } else {
          earlier_np = first_same
        }
      }
    }
    pair_out["hit"] = 1
    pair_out["p1"] = -hit_np
    pair_out["title"] = np_title[hit_np]
    pair_out["pe_min"] = np_pe_min[hit_np]
    pair_out["pe_abs"] = np_pe_abs[hit_np]
    if (earlier_np > 0) {
      np_used[earlier_np] = 1
      pair_out["p2"] = -earlier_np
      pair_out["ps_min"] = np_ps_min[earlier_np]
      pair_out["ps_abs"] = np_ps_abs[earlier_np]
    } else {
      pair_out["ps_min"] = np_ps_min[hit_np]
      pair_out["ps_abs"] = np_ps_abs[hit_np]
    }
    return 1
  }
  return 0
}
function resolve_down_ref(hr, cur_row, cur_tok, ref_title, pair_out,   pass, hit, k, m, later_idx, matched) {
  init_pair_out(pair_out)
  hit = 0
  for (pass = 1; pass <= (ref_title == "" ? 1 : 2); pass++) {
    for (k = 1; k <= plan_cnt; k++) {
      if (plan_used[k]) continue
      if (!(plan_hr[k] > hr || (plan_row[k] == cur_row && plan_tok[k] > cur_tok))) continue
      if (pass == 1) matched = (ref_title == "" || plan_title[k] == ref_title)
      else matched = is_main_title_match(plan_title[k], ref_title)
      if (!matched) continue
      hit = k
      break
    }
    if (hit > 0) break
  }
  if (hit > 0) {
    plan_used[hit] = 1
    later_idx = 0
    if (plan_ps_abs[hit] != NONE && plan_pe_abs[hit] == NONE) {
      for (m = hit + 1; m <= plan_cnt; m++) {
        if (plan_used[m]) continue
        if (plan_title[m] == plan_title[hit]) {
          if (plan_ps_abs[m] == NONE && plan_pe_abs[m] != NONE) later_idx = m
          break
        }
      }
    }
    if (later_idx > 0) plan_used[later_idx] = 1
    pair_out["hit"] = 1
    pair_out["p1"] = hit
    pair_out["p2"] = later_idx
    pair_out["title"] = plan_title[hit]
    pair_out["ps_min"] = plan_ps_min[hit]
    pair_out["ps_abs"] = plan_ps_abs[hit]
    pair_out["pe_min"] = (later_idx > 0 ? plan_pe_min[later_idx] : plan_pe_min[hit])
    pair_out["pe_abs"] = (later_idx > 0 ? plan_pe_abs[later_idx] : plan_pe_abs[hit])
    return 1
  }
  return 0
}
function claim_marked_plan(title, marker, ref_start_abs, ref_end_abs, closing_only, out,   key, s, best_s, best_dist, best_prev, d, anchor, ref_pt) {
  out["hit"] = 0
  out["idx"] = 0
  out["ps_min"] = NONE
  out["pe_min"] = NONE
  out["ps_abs"] = NONE
  out["pe_abs"] = NONE
  if (marker == "" || title == "") return 0
  key = title "\034" marker
  best_s = 0
  best_dist = 999999999
  best_prev = -1
  for (s = 1; s <= mk_cnt; s++) {
    if (mk_used[s] || mk_key[s] != key) continue
    if (closing_only && mk_pe_abs[s] == NONE) continue
    if (closing_only) {
      d = (ref_end_abs != NONE && mk_pe_abs[s] != NONE ? abs_val(mk_pe_abs[s] - ref_end_abs) : 0)
    } else if (mk_ps_abs[s] != NONE && ref_start_abs != NONE) {
      d = abs_val(mk_ps_abs[s] - ref_start_abs)
    } else {
      anchor = (mk_pe_abs[s] != NONE ? mk_pe_abs[s] : mk_ps_abs[s])
      ref_pt = (ref_end_abs != NONE ? ref_end_abs : ref_start_abs)
      d = (anchor != NONE && ref_pt != NONE ? abs_val(anchor - ref_pt) : 0)
    }
    if (best_s == 0 || d < best_dist || (d == best_dist && mk_from_prev[s] > best_prev)) {
      best_s = s
      best_dist = d
      best_prev = mk_from_prev[s]
    }
  }
  if (best_s > 0) {
    mk_used[best_s] = 1
    out["hit"] = 1
    out["idx"] = best_s
    out["ps_min"] = mk_ps_min[best_s]
    out["pe_min"] = mk_pe_min[best_s]
    out["ps_abs"] = mk_ps_abs[best_s]
    out["pe_abs"] = mk_pe_abs[best_s]
    return 1
  }
  return 0
}
function is_timeline_heading(t) {
  return (t ~ /^##?#?[ \t]*((([01][0-9]|2[0-3])[0-5][0-9])[ \t]*)?([ABab][ \t]*)?(时间轴|今日待办)$/)
}
function is_section_end(t) {
  return (t ~ /^---+$|^#{1,6}[ \t]|^(```|~~~|今日状态[ \t]*(:|：))/)
}
function is_body_stamp(t) {
  return (t ~ /^([01][0-9]|2[0-3])[0-5][0-9]($|[^0-9\/.:~%-])/ && t !~ /^([01][0-9]|2[0-3])[0-5][0-9]年/)
}
function sort_plan_slots(   pi, pj, t_hr, t_title, t_ps_min, t_pe_min, t_ps_abs, t_pe_abs, t_used, t_row, t_tok) {
  for (pi = 2; pi <= plan_cnt; pi++) {
    t_hr = plan_hr[pi]; t_title = plan_title[pi]
    t_ps_min = plan_ps_min[pi]; t_pe_min = plan_pe_min[pi]
    t_ps_abs = plan_ps_abs[pi]; t_pe_abs = plan_pe_abs[pi]
    t_used = plan_used[pi]; t_row = plan_row[pi]; t_tok = plan_tok[pi]
    pj = pi - 1
    while (pj >= 1 && (plan_hr[pj] > t_hr || (plan_hr[pj] == t_hr && (plan_row[pj] > t_row || (plan_row[pj] == t_row && plan_tok[pj] > t_tok))))) {
      plan_hr[pj + 1] = plan_hr[pj]; plan_title[pj + 1] = plan_title[pj]
      plan_ps_min[pj + 1] = plan_ps_min[pj]; plan_pe_min[pj + 1] = plan_pe_min[pj]
      plan_ps_abs[pj + 1] = plan_ps_abs[pj]; plan_pe_abs[pj + 1] = plan_pe_abs[pj]
      plan_used[pj + 1] = plan_used[pj]; plan_row[pj + 1] = plan_row[pj]; plan_tok[pj + 1] = plan_tok[pj]
      pj--
    }
    plan_hr[pj + 1] = t_hr; plan_title[pj + 1] = t_title
    plan_ps_min[pj + 1] = t_ps_min; plan_pe_min[pj + 1] = t_pe_min
    plan_ps_abs[pj + 1] = t_ps_abs; plan_pe_abs[pj + 1] = t_pe_abs
    plan_used[pj + 1] = t_used; plan_row[pj + 1] = t_row; plan_tok[pj + 1] = t_tok
  }
}
function add_actual_event(hr, end_hr, start_min, end_min, title, marker, is_closed, pstart_abs, pend_abs, is_close_only, p1, p2, force_prev, ps_min, pe_min, l_ps_abs, l_pe_abs) {
  if (!force_prev && (title == "" || title == "↑" || title == "↓")) return 0
  actual_cnt++
  actual_hr[actual_cnt] = hr
  actual_end_hr[actual_cnt] = end_hr
  actual_start_min[actual_cnt] = start_min
  actual_end_min[actual_cnt] = end_min
  actual_title[actual_cnt] = title
  actual_marker[actual_cnt] = marker
  actual_closed[actual_cnt] = is_closed
  actual_pstart[actual_cnt] = pstart_abs
  actual_pend[actual_cnt] = pend_abs
  actual_close_only[actual_cnt] = is_close_only
  actual_used[actual_cnt] = 0
  actual_void[actual_cnt] = 0
  actual_p1[actual_cnt] = p1 + 0
  actual_p2[actual_cnt] = p2 + 0
  actual_mk_idx[actual_cnt] = 0
  actual_ps_min[actual_cnt] = ps_min
  actual_pe_min[actual_cnt] = pe_min
  actual_l_ps_abs[actual_cnt] = l_ps_abs
  actual_l_pe_abs[actual_cnt] = l_pe_abs
  actual_is_comp[actual_cnt] = 0
  actual_is_minute_part[actual_cnt] = 0
  actual_is_prev[actual_cnt] = (force_prev ? 1 : 0)
  if (!actual_is_prev[actual_cnt]) {
    if ((pstart_abs != NONE && pstart_abs < 0) || (pend_abs != NONE && pend_abs < 0)) {
      actual_is_prev[actual_cnt] = 1
    }
  }
  return actual_cnt
}
function fail_pending_int() {
  if (!pending_int_active) return
  release_plan_pair(pint_p1, pint_p2)
  if (pint_mk_idx > 0) mk_used[pint_mk_idx] = 0
  pending_int_active = 0
  pint_p1 = 0; pint_p2 = 0; pint_mk_idx = 0
}
function resolve_pending_int(next_start_abs, day_offset,   dur, int_line_base, ps_abs, pe_abs, start_hr, end_hr, cross_day, is_prev) {
  if (!pending_int_active) return
  dur = next_start_abs - pint_start_min
  if (dur < 0 || dur > 1440) {
    fail_pending_int()
    return
  }
  int_line_base = day_offset + pint_hr * 60
  ps_abs = (pint_l_ps_abs != NONE ? pint_l_ps_abs : (pint_ps_min != NONE ? int_line_base + pint_ps_min : NONE))
  pe_abs = resolve_plan_end_abs(next_start_abs, pint_pe_min, pint_l_pe_abs, (pint_ps_min != NONE ? int_line_base : NONE))
  cross_day = (pint_start_min < day_offset)
  start_hr = (pint_start_min < 0 ? 0 : int(pint_start_min / 60))
  end_hr = floor_div60(next_start_abs)
  is_prev = (day_offset == 0 && cross_day && pint_marker != "") ? 1 : 0
  add_actual_event(start_hr, end_hr, pint_start_min, next_start_abs, pint_title, pint_marker, 1, ps_abs, pe_abs, 0, pint_p1, pint_p2, is_prev, pint_ps_min, pint_pe_min, pint_l_ps_abs, pint_l_pe_abs)
  advance_main(next_start_abs)
  pending_int_active = 0
  process_companions(pint_comps, pint_start_min, next_start_abs, int_line_base, pint_hr, pint_row, pint_tok, pint_is_today, 0, 1, 0)
  pint_p1 = 0; pint_p2 = 0; pint_mk_idx = 0
}
function void_pending_open() {
  if (pending_open_idx <= 0) return
  actual_void[pending_open_idx] = 1
  release_plan_pair(actual_p1[pending_open_idx], actual_p2[pending_open_idx])
  if (actual_mk_idx[pending_open_idx] > 0) {
    mk_used[actual_mk_idx[pending_open_idx]] = 0
    actual_mk_idx[pending_open_idx] = 0
  }
  actual_p1[pending_open_idx] = 0
  actual_p2[pending_open_idx] = 0
  pending_open_idx = 0
}
function close_attached_companions(open_idx, e, hr, cur_row, cur_tok, is_today, line_base,   j) {
  if (open_idx <= 0) return
  for (j = 1; j <= comp_top; j++) {
    if ((j in comp_title) && comp_attached_open[j] == open_idx) {
      close_companion(j, e, "", hr, cur_row, cur_tok, is_today, line_base)
    }
  }
}
function finalize_pending_open_bare(end_abs, end_hr, cur_row, cur_tok, is_today, line_base,   idx, dur, open_base, same_hr, pe_abs) {
  if (pending_open_idx <= 0) return 0
  idx = pending_open_idx
  dur = end_abs - actual_start_min[idx]
  if (dur < 0 || dur > 1440) return 0
  open_base = floor_div60(actual_start_min[idx]) * 60
  same_hr = (actual_ps_min[idx] != NONE && actual_pe_min[idx] != NONE && actual_l_pe_abs[idx] == NONE)
  pe_abs = resolve_plan_end_abs(end_abs, actual_pe_min[idx], actual_l_pe_abs[idx], (same_hr ? open_base : NONE))
  actual_closed[idx] = 1
  actual_end_min[idx] = end_abs
  actual_end_hr[idx] = end_hr
  actual_pend[idx] = pe_abs
  if (pe_abs != NONE && pe_abs < 0) actual_is_prev[idx] = 1
  advance_main(end_abs)
  pending_open_idx = 0
  close_attached_companions(idx, end_abs, end_hr, cur_row, cur_tok, is_today, line_base)
  return 1
}
function hint_start(day_offset, hr, line_base_abs) {
  return (main_end >= day_offset || (hr == 0 && main_end != NONE)) ? main_end : line_base_abs
}
function can_start_main(s) {
  return s >= main_end && s >= pending_placeholder_start
}
function close_pending_open_by_next_start(next_start_abs, next_hr, cur_row, cur_tok, is_today, line_base) {
  # Only accepted main starts reach here, after resolving any required plan.
  pending_placeholder_start = NONE; pending_placeholder_open = 0
  if (pending_open_idx <= 0) return
  if (!finalize_pending_open_bare(next_start_abs, next_hr, cur_row, cur_tok, is_today, line_base)) {
    void_pending_open()
  }
}
function finalize_pending_open_named(end_abs, end_hr, line_base_abs, p, pair,   idx, dur, has_open_ps, mk_link, l_ps_min, l_pe_min, l_ps_abs, l_pe_abs, cf, resolved_title, open_base, final_ps_abs, merged_pe_min, final_l_pe_abs, same_hr, final_pe_abs) {
  idx = pending_open_idx
  dur = end_abs - actual_start_min[idx]
  if (dur < 0 || dur > 1440) {
    release_plan_pair(pair["p1"], pair["p2"])
    return 0
  }
  resolved_title = (pair["hit"] ? pair["title"] : p["title"])
  has_open_ps = (actual_ps_min[idx] != NONE || actual_l_ps_abs[idx] != NONE)
  if (pair["hit"]) {
    l_ps_min = pair["ps_min"]; l_pe_min = pair["pe_min"]
    l_ps_abs = pair["ps_abs"]; l_pe_abs = pair["pe_abs"]
  } else if (claim_marked_plan(resolved_title, p["marker"], actual_start_min[idx], end_abs, has_open_ps, mk_link)) {
    l_ps_min = mk_link["ps_min"]; l_pe_min = mk_link["pe_min"]
    l_ps_abs = mk_link["ps_abs"]; l_pe_abs = mk_link["pe_abs"]
  } else {
    l_ps_min = NONE; l_pe_min = NONE; l_ps_abs = NONE; l_pe_abs = NONE
  }
  resolve_plan_fields(p, l_ps_min, l_pe_min, l_ps_abs, l_pe_abs, line_base_abs, cf)

  # Merge closing-side title & linkMarker (mirrors finalizePendingOpen: e.g. 上床 -> 睡觉, add marker)
  if (resolved_title != "") actual_title[idx] = resolved_title
  if (p["marker"] != "") actual_marker[idx] = p["marker"]

  open_base = floor_div60(actual_start_min[idx]) * 60
  if (cf["l_ps_abs"] != NONE) final_ps_abs = cf["l_ps_abs"]
  else if (p["pstart_min"] != NONE) final_ps_abs = (actual_is_bare[idx] ? line_base_abs : open_base) + p["pstart_min"]
  else if (actual_l_ps_abs[idx] != NONE) final_ps_abs = actual_l_ps_abs[idx]
  else if (actual_ps_min[idx] != NONE) final_ps_abs = open_base + actual_ps_min[idx]
  else final_ps_abs = NONE

  merged_pe_min = (cf["pe_min"] != NONE ? cf["pe_min"] : actual_pe_min[idx])
  if (cf["l_pe_abs"] != NONE) final_l_pe_abs = cf["l_pe_abs"]
  else if (actual_is_bare[idx] && p["pstart_min"] != NONE && p["pend_min"] != NONE) final_l_pe_abs = line_base_abs + p["pend_min"]
  else if (p["pend_min"] != NONE) final_l_pe_abs = NONE
  else final_l_pe_abs = actual_l_pe_abs[idx]
  same_hr = (p["pend_min"] == NONE && actual_ps_min[idx] != NONE && actual_pe_min[idx] != NONE && actual_l_pe_abs[idx] == NONE)
  final_pe_abs = resolve_plan_end_abs(end_abs, merged_pe_min, final_l_pe_abs, (same_hr ? open_base : NONE))

  actual_pstart[idx] = final_ps_abs
  actual_pend[idx] = final_pe_abs
  actual_closed[idx] = 1
  actual_end_min[idx] = end_abs
  actual_end_hr[idx] = end_hr
  if ((final_ps_abs != NONE && final_ps_abs < 0) || (final_pe_abs != NONE && final_pe_abs < 0)) {
    actual_is_prev[idx] = 1
  }
  advance_main(end_abs)
  pending_open_idx = 0
  return 1
}
function emit_single_point_end(hr, e_abs, line_base_abs, day_offset, p, pair, had_pint,   blocked_by_pending, has_reliable, s_abs, dur, mk_link, l_ps_min, l_pe_min, l_ps_abs, l_pe_abs, cf, resolved_title, raw_ps_abs, cross_day, can_calc_ps, can_claim_ps, final_ps_abs, final_pe_abs, start_hr, is_close_only, is_prev) {
  blocked_by_pending = (had_pint || (pending_open_idx > 0 && (!has_last_end || actual_start_min[pending_open_idx] >= last_end_min)))
  has_reliable = (has_last_end && !blocked_by_pending)
  s_abs = (has_reliable ? last_end_min : e_abs)
  dur = e_abs - s_abs
  if (dur < 0 || dur > 1440) {
    release_plan_pair(pair["p1"], pair["p2"])
    return 0
  }
  if (pending_open_idx > 0) void_pending_open()

  resolved_title = (pair["hit"] ? pair["title"] : p["title"])
  if (pair["hit"]) {
    l_ps_min = pair["ps_min"]; l_pe_min = pair["pe_min"]
    l_ps_abs = pair["ps_abs"]; l_pe_abs = pair["pe_abs"]
  } else if (claim_marked_plan(resolved_title, p["marker"], s_abs, e_abs, 0, mk_link)) {
    l_ps_min = mk_link["ps_min"]; l_pe_min = mk_link["pe_min"]
    l_ps_abs = mk_link["ps_abs"]; l_pe_abs = mk_link["pe_abs"]
  } else {
    l_ps_min = NONE; l_pe_min = NONE; l_ps_abs = NONE; l_pe_abs = NONE
  }
  resolve_plan_fields(p, l_ps_min, l_pe_min, l_ps_abs, l_pe_abs, line_base_abs, cf)

  raw_ps_abs = (p["pstart_min"] != NONE ? line_base_abs + p["pstart_min"] : cf["l_ps_abs"])
  cross_day = (s_abs < day_offset)
  can_calc_ps = (has_reliable && raw_ps_abs != NONE && (!cross_day || l_ps_abs != NONE))
  can_claim_ps = (pair["hit"] || p["pstart_min"] != NONE || can_calc_ps)
  final_ps_abs = (can_claim_ps ? raw_ps_abs : NONE)
  final_pe_abs = resolve_plan_end_abs(e_abs, cf["pe_min"], cf["l_pe_abs"], (p["pstart_min"] != NONE ? line_base_abs : NONE))

  start_hr = (s_abs < 0 ? 0 : int(s_abs / 60))
  is_close_only = (has_reliable ? 0 : 1)
  is_prev = (day_offset == 0 && cross_day && p["marker"] != "") ? 1 : 0
  add_actual_event(start_hr, hr, s_abs, e_abs, resolved_title, p["marker"], 1, final_ps_abs, final_pe_abs, is_close_only, pair["p1"], pair["p2"], is_prev, cf["ps_min"], cf["pe_min"], cf["l_ps_abs"], cf["l_pe_abs"])
  advance_main(e_abs)
  return 1
}
function collect_row_plans(hr, rest, cur_row, day_offset,   n, i, tok, toks, p, row_base, key, s, rtitle) {
  row_base = day_offset + hr * 60
  n = split(rest, toks, /[ \t]+/)
  for (i = 1; i <= n; i++) {
    tok = toks[i]
    if (tok == "") continue
    if (tok ~ /^[0-9.]/ || tok ~ /^int/ || index(tok, "+") || index(tok, "↑") > 0 || index(tok, "↓") > 0) continue
    parse_inline_plan_suffix(tok, p)
    if (!p["invalid"] && !p["is_up"] && !p["is_down"] && p["title"] != "" && (p["pstart_min"] != NONE || p["pend_min"] != NONE)) {
      rtitle = ((cur_row SUBSEP i) in tok_main_title ? tok_main_title[cur_row, i] : p["title"])
      if (p["marker"] == "") {
        plan_cnt++
        plan_hr[plan_cnt] = hr
        plan_title[plan_cnt] = rtitle
        plan_ps_min[plan_cnt] = p["pstart_min"]
        plan_pe_min[plan_cnt] = p["pend_min"]
        plan_ps_abs[plan_cnt] = (p["pstart_min"] != NONE ? row_base + p["pstart_min"] : NONE)
        plan_pe_abs[plan_cnt] = (p["pend_min"] != NONE ? row_base + p["pend_min"] : NONE)
        plan_used[plan_cnt] = 0
        plan_row[plan_cnt] = cur_row
        plan_tok[plan_cnt] = i
      } else {
        key = rtitle "\034" p["marker"]
        if (!(key in cur_day_mk_slot)) {
          mk_cnt++
          mk_key[mk_cnt] = key
          mk_ps_min[mk_cnt] = NONE
          mk_pe_min[mk_cnt] = NONE
          mk_ps_abs[mk_cnt] = NONE
          mk_pe_abs[mk_cnt] = NONE
          mk_used[mk_cnt] = 0
          mk_from_prev[mk_cnt] = 0
          cur_day_mk_slot[key] = mk_cnt
        }
        s = cur_day_mk_slot[key]
        if (p["pstart_min"] != NONE && mk_ps_abs[s] == NONE) {
          mk_ps_min[s] = p["pstart_min"]
          mk_ps_abs[s] = row_base + p["pstart_min"]
        }
        if (p["pend_min"] != NONE && mk_pe_abs[s] == NONE) {
          mk_pe_min[s] = p["pend_min"]
          mk_pe_abs[s] = row_base + p["pend_min"]
        }
      }
    }
  }
}
function resolve_part_title_for_vars(raw_t, vmap) {
  if (substr(raw_t, 1, 1) == "{") return resolve_minute_group_vars(raw_t, vmap)
  return apply_title_vars(raw_t, vmap, 1)
}
function resolve_day_vars(vmap,   ri, n, i, tok, toks, p, body, cparts, cn, ci, cp) {
  delete tok_main_title
  delete tok_comp_title
  for (ri = 1; ri <= row_cnt; ri++) {
    n = split(row_rest[ri], toks, /[ \t]+/)
    for (i = 1; i <= n; i++) {
      tok = toks[i]
      if (tok == "" || tok == "int") continue
      if (tok ~ /^(\.[0-5][0-9]|[0-5][0-9]\.)[+]$/) continue
      if (tok ~ /^[0-5][0-9]\.[0-5][0-9]$/ || tok ~ /^[0-5][0-9]$/ || tok ~ /^\.[0-5][0-9]$/ || tok ~ /^[0-5][0-9]\.$/) continue
      if (!(tok ~ /^[0-9.]/ || tok ~ /^int/ || index(tok, "+") || index(tok, "↑") > 0 || index(tok, "↓") > 0)) {
        parse_inline_plan_suffix(tok, p)
        if (!p["invalid"] && !p["is_up"] && !p["is_down"] && p["title"] != "" && (p["pstart_min"] != NONE || p["pend_min"] != NONE)) {
          tok_main_title[ri, i] = resolve_part_title_for_vars(p["raw_title"], vmap)
          continue
        }
        if (substr(tok, 1, 1) != "{") continue
      }
      body = ""
      if (match(tok, /^[0-5][0-9]\.[0-5][0-9].+$/)) body = substr(tok, 6)
      else if (match(tok, /^\.[0-5][0-9].+$/) || match(tok, /^[0-5][0-9]\.[^0-9.].*$/)) body = substr(tok, 4)
      else if (match(tok, /^[0-5][0-9].+$/)) {
        body = substr(tok, 3)
        if (body ~ /^\./) body = ""
      } else if (match(tok, /^int.+$/)) body = substr(tok, 4)
      else if (substr(tok, 1, 1) == "{") body = tok
      if (body == "" || !split_actual(body, p)) continue
      if (p["main"] && p["raw_title"] != "") {
        tok_main_title[ri, i] = resolve_part_title_for_vars(p["raw_title"], vmap)
      }
      if (p["comps"] != "") {
        cn = split(p["comps"], cparts, /[+]/)
        for (ci = 1; ci <= cn; ci++) {
          parse_inline_plan_suffix(cparts[ci], cp)
          if (!cp["invalid"] && cp["raw_title"] != "") {
            tok_comp_title[ri, i, ci] = resolve_part_title_for_vars(cp["raw_title"], vmap)
          }
        }
      }
    }
  }
}
function has_immediate_named_close(cur_row, cur_tok_idx, day_offset, s_abs,   r, rn, rt, st, t, tk, tp, em, eabs) {
  for (r = cur_row; r <= row_cnt; r++) {
    rn = split(row_rest[r], rt, /[ \t]+/)
    st = (r == cur_row ? cur_tok_idx + 1 : 1)
    for (t = st; t <= rn; t++) {
      tk = rt[t]
      if (tk == "") continue
      if (!(tk ~ /^[0-9.]/ || tk ~ /^int/ || index(tk, "↑") > 0 || index(tk, "↓") > 0)) {
        parse_inline_plan_suffix(tk, tp)
        if (!tp["invalid"] && !tp["is_up"] && !tp["is_down"] && tp["title"] != "" && (tp["pstart_min"] != NONE || tp["pend_min"] != NONE)) {
          continue
        }
      }
      if (match(tk, /^\.[0-5][0-9].+$/) || match(tk, /^[0-5][0-9]\.[^0-9.].*$/)) {
        em = (substr(tk, 1, 1) == "." ? int(substr(tk, 2, 2) + 0) : int(substr(tk, 1, 2) + 0))
        if (split_actual(substr(tk, 4), tp) && tp["main"] && tp["title"] != "") {
          eabs = day_offset + row_hr[r] * 60 + em
          if (eabs >= s_abs && eabs - s_abs <= 1440) return 1
        }
      }
      return 0
    }
  }
  return 0
}
# Only check hints after ruling out actual events, including minute groups.
function valid_hint_operand(text,   vm) {
  if (text == "" || text ~ /^[-=]|^[0-9]+m$|(^|[^0-9])0m$|-[0-9]+m$|[[:space:]#{}\/+]|↑|↓/) return 0
  strip_var_marker(text, vm)
  return vm["vdef"] == ""
}
function valid_placeholder(body,   inner, zones, z, nz, parts, i, n, part, sides, count_sides) {
  if (body !~ /^\{[^{}]*\}$/) return 0
  inner = substr(body, 2, length(body) - 2)
  nz = split(inner, zones, /;|；/)
  if (nz > 2) return 0
  for (z = 1; z <= nz; z++) {
    if (zones[z] == "") continue
    n = split(zones[z], parts, /,|，/)
    for (i = 1; i <= n; i++) {
      part = parts[i]
      count_sides = split(part, sides, />|→/)
      if (count_sides == 2) {
        if (!valid_hint_operand(sides[1]) || (sides[2] != "+" && !valid_hint_operand(sides[2]))) return 0
      } else if (count_sides > 2) {
        return 0
      } else if (part ~ /^[-=]/) {
        if (!valid_hint_operand(substr(part, 2))) return 0
        if (part ~ /^=/ && part !~ /:|：/) return 0
      } else if (z == 2 || !valid_hint_operand(part)) return 0
    }
  }
  return 1
}
# Validate every part before consuming a plan or advancing either anchor.
function split_actual(body, out,   parts, n, i, comp, pos) {
  if (body == "" || body ~ /[+]$/ || index(body, "++")) return 0
  n = split(body, parts, /[+]/)
  out["main"] = (parts[1] != "")
  pos = index(body, "+")
  out["comps"] = (pos ? substr(body, pos + 1) : "")
  if (out["main"]) {
    parse_inline_plan_suffix(parts[1], out)
    if (out["invalid"]) return 0
  }
  for (i = 2; i <= n; i++) {
    parse_inline_plan_suffix(parts[i], comp)
    if (comp["invalid"]) return 0
  }
  return 1
}
function advance_main(e) {
  pending_placeholder_start = NONE; pending_placeholder_open = 0
  main_end = e
  if (!has_last_end || e >= last_end_min) last_end_min = e
  has_last_end = 1
}
function resolve_companion_refs(p, hr, cur_row, cur_tok, is_today, ref_start, ref_end, closing_only, line_base, out,   pair, mk_link, cf, resolved_title, l_ps_min, l_pe_min, l_ps_abs, l_pe_abs) {
  init_pair_out(pair)
  if (p["is_up"]) resolve_up_ref(hr, p["title"], is_today, pair)
  else if (p["is_down"]) resolve_down_ref(hr, cur_row, cur_tok, p["title"], pair)
  resolved_title = (pair["hit"] ? pair["title"] : p["title"])
  out["title"] = resolved_title
  out["marker"] = p["marker"]
  if (resolved_title == "") {
    out["ps_min"] = NONE; out["pe_min"] = NONE
    out["l_ps_abs"] = NONE; out["l_pe_abs"] = NONE
    out["ps_abs"] = NONE
    return 0
  }
  if (pair["hit"]) {
    l_ps_min = pair["ps_min"]; l_pe_min = pair["pe_min"]
    l_ps_abs = pair["ps_abs"]; l_pe_abs = pair["pe_abs"]
  } else if (claim_marked_plan(resolved_title, p["marker"], ref_start, ref_end, closing_only, mk_link)) {
    l_ps_min = mk_link["ps_min"]; l_pe_min = mk_link["pe_min"]
    l_ps_abs = mk_link["ps_abs"]; l_pe_abs = mk_link["pe_abs"]
  } else {
    l_ps_min = NONE; l_pe_min = NONE; l_ps_abs = NONE; l_pe_abs = NONE
  }
  resolve_plan_fields(p, l_ps_min, l_pe_min, l_ps_abs, l_pe_abs, line_base, cf)
  out["ps_min"] = cf["ps_min"]
  out["pe_min"] = cf["pe_min"]
  out["l_ps_abs"] = cf["l_ps_abs"]
  out["l_pe_abs"] = cf["l_pe_abs"]
  out["ps_abs"] = (p["pstart_min"] != NONE ? line_base + p["pstart_min"] : cf["l_ps_abs"])
  return 1
}
function emit_companion(title, marker, s, e, ps_abs, pe_abs, is_close_only, force_prev,   s_hr, e_hr, idx) {
  if (e < s || e - s > 1440 || title == "") return
  s_hr = (s < 0 ? 0 : int(s / 60))
  e_hr = (e < 0 ? 0 : int(e / 60))
  idx = add_actual_event(s_hr, e_hr, s, e, title, marker, 1, ps_abs, pe_abs, is_close_only, 0, 0, force_prev, NONE, NONE, NONE, NONE)
  if (idx > 0) actual_is_comp[idx] = 1
}
function close_companion(idx, e, closing, hr, cur_row, cur_tok, is_today, line_base, comp_idx,   cp, cr, title, marker, open_base, has_open_ps, final_ps_abs, merged_pe_min, final_l_pe_abs, same_hr, final_pe_abs) {
  if (idx <= 0 || !(idx in comp_title) || e < comp_start[idx] || e - comp_start[idx] > 1440) return
  title = comp_title[idx]
  marker = comp_marker[idx]
  open_base = floor_div60(comp_start[idx]) * 60
  if (closing != "") {
    parse_inline_plan_suffix(closing, cp)
    if (comp_idx > 0 && ((cur_row SUBSEP cur_tok SUBSEP comp_idx) in tok_comp_title)) {
      cp["title"] = tok_comp_title[cur_row, cur_tok, comp_idx]
    }
    has_open_ps = (comp_ps_min[idx] != NONE || comp_l_ps_abs[idx] != NONE)
    if (resolve_companion_refs(cp, hr, cur_row, cur_tok, is_today, comp_start[idx], e, has_open_ps, line_base, cr)) {
      if (cr["title"] != "") title = cr["title"]
    }
    if (cp["marker"] != "") marker = cp["marker"]
    if (cr["l_ps_abs"] != NONE) final_ps_abs = cr["l_ps_abs"]
    else if (cp["pstart_min"] != NONE) final_ps_abs = open_base + cp["pstart_min"]
    else if (comp_l_ps_abs[idx] != NONE) final_ps_abs = comp_l_ps_abs[idx]
    else if (comp_ps_min[idx] != NONE) final_ps_abs = open_base + comp_ps_min[idx]
    else final_ps_abs = NONE

    merged_pe_min = (cr["pe_min"] != NONE ? cr["pe_min"] : comp_pe_min[idx])
    if (cr["l_pe_abs"] != NONE) final_l_pe_abs = cr["l_pe_abs"]
    else if (cp["pend_min"] != NONE) final_l_pe_abs = NONE
    else final_l_pe_abs = comp_l_pe_abs[idx]
    same_hr = (cp["pend_min"] == NONE && comp_ps_min[idx] != NONE && comp_pe_min[idx] != NONE && comp_l_pe_abs[idx] == NONE)
    final_pe_abs = resolve_plan_end_abs(e, merged_pe_min, final_l_pe_abs, (same_hr ? open_base : NONE))
  } else {
    if (comp_l_ps_abs[idx] != NONE) final_ps_abs = comp_l_ps_abs[idx]
    else if (comp_ps_min[idx] != NONE) final_ps_abs = open_base + comp_ps_min[idx]
    else final_ps_abs = NONE
    same_hr = (comp_ps_min[idx] != NONE && comp_pe_min[idx] != NONE && comp_l_pe_abs[idx] == NONE)
    final_pe_abs = resolve_plan_end_abs(e, comp_pe_min[idx], comp_l_pe_abs[idx], (same_hr ? open_base : NONE))
  }
  emit_companion(title, marker, comp_start[idx], e, final_ps_abs, final_pe_abs, 0, comp_from_prev[idx])
  delete comp_title[idx]
  delete comp_attached_open[idx]
  while (comp_top > 0 && !(comp_top in comp_title)) comp_top--
}
function matching_companion(p,   j, pass) {
  for (pass = 1; pass <= 2; pass++) {
    if (pass == 2 && (index(p["title"], ":") > 0 || index(p["title"], "：") > 0)) break
    for (j = comp_top; j > 0; j--) {
      if (!(j in comp_title)) continue
      if (p["marker"] != "" && comp_marker[j] != "" && p["marker"] != comp_marker[j]) continue
      if (pass == 1 ? same_resolved_title(comp_title[j], p["title"]) : (extract_main_title(comp_title[j]) == p["title"])) return j
    }
  }
  return 0
}
function process_companions(raw, s, e, base, hr, cur_row, cur_tok, is_today, named, reliable_start, attached_open_idx,   parts, n, i, p, cr, idx, pe_abs) {
  if (raw == "") return
  n = split(raw, parts, /[+]/)
  for (i = 1; i <= n; i++) {
    parse_inline_plan_suffix(parts[i], p)
    if ((cur_row SUBSEP cur_tok SUBSEP i) in tok_comp_title) {
      p["title"] = tok_comp_title[cur_row, cur_tok, i]
    }
    if (e == NONE) {
      if (!resolve_companion_refs(p, hr, cur_row, cur_tok, is_today, s, NONE, 0, base, cr)) continue
      comp_top++
      comp_title[comp_top] = cr["title"]
      comp_marker[comp_top] = cr["marker"]
      comp_start[comp_top] = s
      comp_base[comp_top] = base
      comp_ps_min[comp_top] = cr["ps_min"]
      comp_pe_min[comp_top] = cr["pe_min"]
      comp_l_ps_abs[comp_top] = cr["l_ps_abs"]
      comp_l_pe_abs[comp_top] = cr["l_pe_abs"]
      comp_from_prev[comp_top] = 0
      comp_attached_open[comp_top] = attached_open_idx + 0
      continue
    }
    idx = (named ? matching_companion(p) : 0)
    if (idx) {
      close_companion(idx, e, parts[i], hr, cur_row, cur_tok, is_today, base, i)
      continue
    }
    if (s == NONE) {
      # Standalone `.mm+title` never inherits main-axis `last_end_min` when unmatched.
      continue
    }
    if (!resolve_companion_refs(p, hr, cur_row, cur_tok, is_today, s, e, 0, base, cr)) continue
    pe_abs = resolve_plan_end_abs(e, cr["pe_min"], cr["l_pe_abs"], (p["pstart_min"] != NONE ? base : NONE))
    emit_companion(cr["title"], cr["marker"], s, e, cr["ps_abs"], pe_abs, !reliable_start, 0)
  }
}
function process_hour_row(hr, rest, cur_row, is_today, day_offset,   n, i, tok, toks, p, pair, mk_link, cf, line_base_abs, start_m, end_m, s_abs, e_abs, body, idx, hit_ok, mk_compat, closes_open, saved_p1, saved_p2, had_pint, resolved_title, l_ps_min, l_pe_min, l_ps_abs, l_pe_abs, ps_abs, pe_abs, open_ps_abs, open_pe_abs) {
  line_base_abs = day_offset + hr * 60
  n = split(rest, toks, /[ \t]+/)
  for (i = 1; i <= n; i++) {
    tok = toks[i]
    if (tok == "") continue

    if (tok ~ /^(\.[0-5][0-9]|[0-5][0-9]\.)[+]$/) {
      end_m = substr(tok, (substr(tok, 1, 1) == "." ? 2 : 1), 2) + 0
      close_companion(comp_top, line_base_abs + end_m, "", hr, cur_row, i, is_today, line_base_abs, 0)
      continue
    }

    # Standalone bare range `mm.mm` (pairs sequentially with same-hour/later unexecuted plan)
    if (match(tok, /^[0-5][0-9]\.[0-5][0-9]$/)) {
      start_m = int(substr(tok, 1, 2) + 0)
      end_m = int(substr(tok, 4, 2) + 0)
      s_abs = line_base_abs + start_m
      e_abs = line_base_abs + end_m
      if (end_m < start_m || !can_start_main(s_abs)) continue
      if (pending_open_idx > 0 && s_abs < actual_start_min[pending_open_idx]) continue
      if (resolve_down_ref(hr, cur_row, i, "", pair)) {
        if (pending_int_active) resolve_pending_int(s_abs, day_offset)
        close_pending_open_by_next_start(s_abs, hr, cur_row, i, is_today, line_base_abs)
        add_actual_event(hr, hr, s_abs, e_abs, pair["title"], "", 1, pair["ps_abs"], pair["pe_abs"], 0, pair["p1"], pair["p2"], 0, pair["ps_min"], pair["pe_min"], pair["ps_abs"], pair["pe_abs"])
        advance_main(e_abs)
      }
      continue
    }

    # Standalone bare start `mm` (pairs with immediate named `.mmTitle` first, else downward plan)
    if (match(tok, /^[0-5][0-9]$/)) {
      start_m = int(tok + 0)
      s_abs = line_base_abs + start_m
      if (!can_start_main(s_abs)) continue
      if (pending_open_idx > 0 && s_abs < actual_start_min[pending_open_idx]) continue
      if (has_immediate_named_close(cur_row, i, day_offset, s_abs)) {
        if (pending_int_active) resolve_pending_int(s_abs, day_offset)
        close_pending_open_by_next_start(s_abs, hr, cur_row, i, is_today, line_base_abs)
        idx = add_actual_event(hr, hr, s_abs, NONE, "", "", 0, NONE, NONE, 0, 0, 0, 0, NONE, NONE, NONE, NONE)
        if (idx > 0) {
          actual_is_bare[idx] = 1
          pending_open_idx = idx
        }
      } else if (resolve_down_ref(hr, cur_row, i, "", pair)) {
        if (pending_int_active) resolve_pending_int(s_abs, day_offset)
        close_pending_open_by_next_start(s_abs, hr, cur_row, i, is_today, line_base_abs)
        idx = add_actual_event(hr, hr, s_abs, NONE, pair["title"], "", 0, pair["ps_abs"], pair["pe_abs"], 0, pair["p1"], pair["p2"], 0, pair["ps_min"], pair["pe_min"], pair["ps_abs"], pair["pe_abs"])
        if (idx > 0) pending_open_idx = idx
      }
      continue
    }

    # Standalone close timestamp (`.20` or `20.`): closes pending open first, then open placeholder `mm{...}`, else pairs downward
    if (match(tok, /^\.[0-5][0-9]$/) || match(tok, /^[0-5][0-9]\.$/)) {
      end_m = (substr(tok, 1, 1) == "." ? int(substr(tok, 2, 2) + 0) : int(substr(tok, 1, 2) + 0))
      e_abs = line_base_abs + end_m
      if (pending_open_idx > 0) {
        fail_pending_int()
        finalize_pending_open_bare(e_abs, hr, cur_row, i, is_today, line_base_abs)
        continue
      }
      if (pending_placeholder_start != NONE) {
        if (e_abs < pending_placeholder_start) continue
        if (pending_placeholder_open) {
          advance_main(e_abs)
          continue
        }
        # A bare int releases the close for downward plan matching.
        pending_placeholder_start = NONE
      }
      if (!has_last_end || e_abs >= last_end_min) {
        had_pint = pending_int_active
        if (pending_int_active) {
          release_plan_pair(pint_p1, pint_p2)
          pint_p1 = 0; pint_p2 = 0
        }
        hit_ok = resolve_down_ref(hr, cur_row, i, "", pair)
        fail_pending_int()
        if (hit_ok) {
          p["pstart_min"] = NONE; p["pend_min"] = NONE; p["is_up"] = 0; p["is_down"] = 0
          p["title"] = ""; p["marker"] = ""; p["invalid"] = 0
          emit_single_point_end(hr, e_abs, line_base_abs, day_offset, p, pair, had_pint)
        }
      }
      continue
    }

    # Explicit range `mm.mmBody` (supports ↑ and ↓)
    if (match(tok, /^[0-5][0-9]\.[0-5][0-9].+$/)) {
      start_m = int(substr(tok, 1, 2) + 0)
      end_m = int(substr(tok, 4, 2) + 0)
      s_abs = line_base_abs + start_m
      e_abs = line_base_abs + end_m
      body = substr(tok, 6)
      if (!split_actual(body, p)) {
        if (valid_placeholder(body) && end_m > start_m && can_start_main(s_abs) && (pending_open_idx <= 0 || s_abs >= actual_start_min[pending_open_idx])) {
          if (pending_int_active) resolve_pending_int(s_abs, day_offset)
          close_pending_open_by_next_start(s_abs, hr, cur_row, i, is_today, line_base_abs)
          advance_main(e_abs)
        }
        continue
      }
      if (end_m < start_m) continue
      if (p["main"] && ((cur_row SUBSEP i) in tok_main_title)) p["title"] = tok_main_title[cur_row, i]
      if (!p["main"]) {
        process_companions(p["comps"], s_abs, e_abs, line_base_abs, hr, cur_row, i, is_today, 0, 1, 0)
        continue
      }
      if (!can_start_main(s_abs)) continue
      if ((p["is_up"] || p["is_down"]) && pending_open_idx > 0 && s_abs < actual_start_min[pending_open_idx]) continue
      init_pair_out(pair)
      hit_ok = 1
      if (p["is_up"]) hit_ok = resolve_up_ref(hr, p["title"], is_today, pair)
      else if (p["is_down"]) hit_ok = resolve_down_ref(hr, cur_row, i, p["title"], pair)
      if (!hit_ok && p["title"] == "") continue
      if (pending_int_active) resolve_pending_int(s_abs, day_offset)
      close_pending_open_by_next_start(s_abs, hr, cur_row, i, is_today, line_base_abs)
      resolved_title = (pair["hit"] ? pair["title"] : p["title"])
      if (pair["hit"]) {
        l_ps_min = pair["ps_min"]; l_pe_min = pair["pe_min"]
        l_ps_abs = pair["ps_abs"]; l_pe_abs = pair["pe_abs"]
      } else if (claim_marked_plan(resolved_title, p["marker"], s_abs, e_abs, 0, mk_link)) {
        l_ps_min = mk_link["ps_min"]; l_pe_min = mk_link["pe_min"]
        l_ps_abs = mk_link["ps_abs"]; l_pe_abs = mk_link["pe_abs"]
      } else {
        l_ps_min = NONE; l_pe_min = NONE; l_ps_abs = NONE; l_pe_abs = NONE
      }
      resolve_plan_fields(p, l_ps_min, l_pe_min, l_ps_abs, l_pe_abs, line_base_abs, cf)
      ps_abs = (p["pstart_min"] != NONE ? line_base_abs + p["pstart_min"] : cf["l_ps_abs"])
      pe_abs = resolve_plan_end_abs(e_abs, cf["pe_min"], cf["l_pe_abs"], (p["pstart_min"] != NONE ? line_base_abs : NONE))
      add_actual_event(hr, hr, s_abs, e_abs, resolved_title, p["marker"], 1, ps_abs, pe_abs, 0, pair["p1"], pair["p2"], 0, cf["ps_min"], cf["pe_min"], cf["l_ps_abs"], cf["l_pe_abs"])
      advance_main(e_abs)
      process_companions(p["comps"], s_abs, e_abs, line_base_abs, hr, cur_row, i, is_today, 0, 1, 0)
      continue
    }

    # Named close `.mmBody` or `mm.Body` (supports ↑ and ↓; reject invalid minute range like `12.65吃饭`)
    if (match(tok, /^\.[0-5][0-9].+$/) || match(tok, /^[0-5][0-9]\.[^0-9.].*$/)) {
      end_m = (substr(tok, 1, 1) == "." ? int(substr(tok, 2, 2) + 0) : int(substr(tok, 1, 2) + 0))
      e_abs = line_base_abs + end_m
      body = substr(tok, 4)
      if (!split_actual(body, p)) {
        if (substr(tok, 1, 1) == "." && valid_placeholder(body) && pending_open_idx <= 0 && !pending_int_active && pending_placeholder_start == NONE) {
          if (e_abs > hint_start(day_offset, hr, line_base_abs)) advance_main(e_abs)
        }
        continue
      }
      if (p["main"] && ((cur_row SUBSEP i) in tok_main_title)) p["title"] = tok_main_title[cur_row, i]
      if (!p["main"]) {
        process_companions(p["comps"], NONE, e_abs, line_base_abs, hr, cur_row, i, is_today, 1, 1, 0)
        continue
      }
      # An implicit start cannot borrow the anchor preceding an open placeholder.
      if (pending_placeholder_start != NONE) continue
      if (e_abs < (pending_open_idx ? main_end : last_end_min)) continue
      if (pending_open_idx > 0 && e_abs < actual_start_min[pending_open_idx]) continue
      init_pair_out(pair)
      hit_ok = 1
      if (p["is_up"]) hit_ok = resolve_up_ref(hr, p["title"], is_today, pair)
      else if (p["is_down"]) hit_ok = resolve_down_ref(hr, cur_row, i, p["title"], pair)
      if (pending_int_active && (p["is_up"] || p["is_down"])) {
        saved_p1 = pint_p1; saved_p2 = pint_p2
        release_plan_pair(pair["p1"], pair["p2"])
        release_plan_pair(saved_p1, saved_p2)
        init_pair_out(pair)
        if (p["is_up"]) hit_ok = resolve_up_ref(hr, p["title"], is_today, pair)
        else if (p["is_down"]) hit_ok = resolve_down_ref(hr, cur_row, i, p["title"], pair)
        if (p["title"] != "" || hit_ok) {
          pint_p1 = 0; pint_p2 = 0
        } else {
          mark_plan_used(saved_p1, 1)
          mark_plan_used(saved_p2, 1)
        }
      }
      if (!hit_ok && p["title"] == "") continue
      resolved_title = (pair["hit"] ? pair["title"] : p["title"])
      mk_compat = (pending_open_idx > 0 && (actual_marker[pending_open_idx] == "" || p["marker"] == "" || actual_marker[pending_open_idx] == p["marker"]))
      closes_open = (pending_open_idx > 0 && (actual_is_bare[pending_open_idx] || (is_sleep_title(actual_title[pending_open_idx]) && is_sleep_title(resolved_title)) || (mk_compat && same_resolved_title(actual_title[pending_open_idx], resolved_title))))
      if (closes_open) {
        idx = pending_open_idx
        if (!finalize_pending_open_named(e_abs, hr, line_base_abs, p, pair)) continue
        process_companions(p["comps"], actual_start_min[idx], e_abs, line_base_abs, hr, cur_row, i, is_today, 1, !actual_close_only[idx], 0)
        close_attached_companions(idx, e_abs, hr, cur_row, i, is_today, line_base_abs)
      } else {
        had_pint = pending_int_active
        fail_pending_int()
        if (!emit_single_point_end(hr, e_abs, line_base_abs, day_offset, p, pair, had_pint)) continue
        idx = actual_cnt
        process_companions(p["comps"], actual_start_min[idx], e_abs, line_base_abs, hr, cur_row, i, is_today, 1, !actual_close_only[idx], 0)
      }
      continue
    }

    # Open start `mmBody` (supports ↑ and ↓)
    if (match(tok, /^[0-5][0-9].+$/)) {
      start_m = int(substr(tok, 1, 2) + 0)
      s_abs = line_base_abs + start_m
      body = substr(tok, 3)
      if (body ~ /^\./) continue
      if (!split_actual(body, p)) {
        if (body ~ /^\{[^{}]*\}$/ && can_start_main(s_abs) && (pending_open_idx <= 0 || s_abs >= actual_start_min[pending_open_idx])) {
          if (pending_int_active) resolve_pending_int(s_abs, day_offset)
          close_pending_open_by_next_start(s_abs, hr, cur_row, i, is_today, line_base_abs)
          pending_placeholder_start = s_abs
          pending_placeholder_open = 1
        }
        continue
      }
      if (p["main"] && ((cur_row SUBSEP i) in tok_main_title)) p["title"] = tok_main_title[cur_row, i]
      if (!p["main"]) {
        process_companions(p["comps"], s_abs, NONE, line_base_abs, hr, cur_row, i, is_today, 0, 1, 0)
        continue
      }
      if (!can_start_main(s_abs)) continue
      if ((p["is_up"] || p["is_down"]) && pending_open_idx > 0 && s_abs < actual_start_min[pending_open_idx]) continue
      init_pair_out(pair)
      hit_ok = 1
      if (p["is_up"]) hit_ok = resolve_up_ref(hr, p["title"], is_today, pair)
      else if (p["is_down"]) hit_ok = resolve_down_ref(hr, cur_row, i, p["title"], pair)
      if (!hit_ok && p["title"] == "") continue
      if (pending_int_active) resolve_pending_int(s_abs, day_offset)
      close_pending_open_by_next_start(s_abs, hr, cur_row, i, is_today, line_base_abs)
      resolved_title = (pair["hit"] ? pair["title"] : p["title"])
      mk_link["idx"] = 0
      if (pair["hit"]) {
        l_ps_min = pair["ps_min"]; l_pe_min = pair["pe_min"]
        l_ps_abs = pair["ps_abs"]; l_pe_abs = pair["pe_abs"]
      } else if (claim_marked_plan(resolved_title, p["marker"], s_abs, NONE, 0, mk_link)) {
        l_ps_min = mk_link["ps_min"]; l_pe_min = mk_link["pe_min"]
        l_ps_abs = mk_link["ps_abs"]; l_pe_abs = mk_link["pe_abs"]
      } else {
        l_ps_min = NONE; l_pe_min = NONE; l_ps_abs = NONE; l_pe_abs = NONE
      }
      resolve_plan_fields(p, l_ps_min, l_pe_min, l_ps_abs, l_pe_abs, line_base_abs, cf)
      open_ps_abs = (cf["l_ps_abs"] != NONE ? cf["l_ps_abs"] : (cf["ps_min"] != NONE ? line_base_abs + cf["ps_min"] : NONE))
      open_pe_abs = (cf["l_pe_abs"] != NONE ? cf["l_pe_abs"] : (cf["ps_min"] != NONE && cf["pe_min"] != NONE ? line_base_abs + cf["pe_min"] : NONE))
      idx = add_actual_event(hr, hr, s_abs, NONE, resolved_title, p["marker"], 0, open_ps_abs, open_pe_abs, 0, pair["p1"], pair["p2"], 0, cf["ps_min"], cf["pe_min"], cf["l_ps_abs"], cf["l_pe_abs"])
      if (idx > 0) {
        actual_mk_idx[idx] = mk_link["idx"] + 0
        pending_open_idx = idx
        process_companions(p["comps"], s_abs, NONE, line_base_abs, hr, cur_row, i, is_today, 0, 1, idx)
      }
      continue
    }

    # Try real interpolated events before treating int or int{...} as a placeholder.
    if (tok ~ /^int/) {
      if (pending_placeholder_start != NONE) continue
      body = substr(tok, 4)
      if (!split_actual(body, p)) {
        if (pending_open_idx <= 0 && !pending_int_active && (body == "" || valid_placeholder(body))) {
          pending_placeholder_start = hint_start(day_offset, hr, line_base_abs)
          pending_placeholder_open = 0
        }
        continue
      }
      if (!p["main"]) continue
      if ((cur_row SUBSEP i) in tok_main_title) p["title"] = tok_main_title[cur_row, i]
      init_pair_out(pair)
      hit_ok = 1
      if (p["is_up"]) hit_ok = resolve_up_ref(hr, p["title"], is_today, pair)
      else if (p["is_down"]) hit_ok = resolve_down_ref(hr, cur_row, i, p["title"], pair)
      if (!hit_ok && p["title"] == "") continue
      if (pending_int_active) {
        release_plan_pair(pair["p1"], pair["p2"])
        fail_pending_int()
        continue
      }
      if (pending_open_idx > 0 || !has_last_end) {
        release_plan_pair(pair["p1"], pair["p2"])
        if (pending_open_idx > 0 && !p["is_up"] && !p["is_down"]) void_pending_open()
        continue
      }
      resolved_title = (pair["hit"] ? pair["title"] : p["title"])
      mk_link["idx"] = 0
      if (pair["hit"]) {
        l_ps_min = pair["ps_min"]; l_pe_min = pair["pe_min"]
        l_ps_abs = pair["ps_abs"]; l_pe_abs = pair["pe_abs"]
      } else if (claim_marked_plan(resolved_title, p["marker"], last_end_min, NONE, 0, mk_link)) {
        l_ps_min = mk_link["ps_min"]; l_pe_min = mk_link["pe_min"]
        l_ps_abs = mk_link["ps_abs"]; l_pe_abs = mk_link["pe_abs"]
      } else {
        l_ps_min = NONE; l_pe_min = NONE; l_ps_abs = NONE; l_pe_abs = NONE
      }
      resolve_plan_fields(p, l_ps_min, l_pe_min, l_ps_abs, l_pe_abs, line_base_abs, cf)
      pending_int_active = 1
      pint_hr = hr
      pint_row = cur_row
      pint_tok = i
      pint_is_today = is_today
      pint_start_min = last_end_min
      pint_comps = p["comps"]
      pint_title = resolved_title
      pint_marker = p["marker"]
      pint_ps_min = cf["ps_min"]
      pint_pe_min = cf["pe_min"]
      pint_l_ps_abs = cf["l_ps_abs"]
      pint_l_pe_abs = cf["l_pe_abs"]
      pint_p1 = pair["p1"]
      pint_p2 = pair["p2"]
      pint_mk_idx = mk_link["idx"] + 0
      continue
    }

    # Omitted-start minute group `{A10m/B5m}` (inherits previous closed end time; opens pending_open)
    if (substr(tok, 1, 1) == "{") {
      if (pending_placeholder_start != NONE) continue
      if (!split_actual(tok, p) || !p["main"] || substr(p["title"], 1, 1) != "{") continue
      if (index(tok, "+") == 0 && index(tok, "↑") == 0 && index(tok, "↓") == 0 && (p["pstart_min"] != NONE || p["pend_min"] != NONE)) continue
      if ((cur_row SUBSEP i) in tok_main_title) p["title"] = tok_main_title[cur_row, i]
      init_pair_out(pair)
      hit_ok = 1
      if (p["is_up"]) hit_ok = resolve_up_ref(hr, p["title"], is_today, pair)
      else if (p["is_down"]) hit_ok = resolve_down_ref(hr, cur_row, i, p["title"], pair)
      if (!hit_ok && p["title"] == "") continue
      if (pending_int_active) {
        release_plan_pair(pair["p1"], pair["p2"])
        fail_pending_int()
        continue
      }
      if (pending_open_idx > 0 || !has_last_end) {
        release_plan_pair(pair["p1"], pair["p2"])
        if (pending_open_idx > 0 && !p["is_up"] && !p["is_down"]) void_pending_open()
        continue
      }
      s_abs = last_end_min
      resolved_title = (pair["hit"] ? pair["title"] : p["title"])
      mk_link["idx"] = 0
      if (pair["hit"]) {
        l_ps_min = pair["ps_min"]; l_pe_min = pair["pe_min"]
        l_ps_abs = pair["ps_abs"]; l_pe_abs = pair["pe_abs"]
      } else if (claim_marked_plan(resolved_title, p["marker"], s_abs, NONE, 0, mk_link)) {
        l_ps_min = mk_link["ps_min"]; l_pe_min = mk_link["pe_min"]
        l_ps_abs = mk_link["ps_abs"]; l_pe_abs = mk_link["pe_abs"]
      } else {
        l_ps_min = NONE; l_pe_min = NONE; l_ps_abs = NONE; l_pe_abs = NONE
      }
      resolve_plan_fields(p, l_ps_min, l_pe_min, l_ps_abs, l_pe_abs, line_base_abs, cf)
      open_ps_abs = (cf["l_ps_abs"] != NONE ? cf["l_ps_abs"] : (cf["ps_min"] != NONE ? line_base_abs + cf["ps_min"] : NONE))
      open_pe_abs = (cf["l_pe_abs"] != NONE ? cf["l_pe_abs"] : (cf["ps_min"] != NONE && cf["pe_min"] != NONE ? line_base_abs + cf["pe_min"] : NONE))
      idx = add_actual_event(hr, hr, s_abs, NONE, resolved_title, p["marker"], 0, open_ps_abs, open_pe_abs, 0, pair["p1"], pair["p2"], (day_offset == 0 && s_abs < day_offset && p["marker"] != "" ? 1 : 0), cf["ps_min"], cf["pe_min"], cf["l_ps_abs"], cf["l_pe_abs"])
      if (idx > 0) {
        actual_mk_idx[idx] = mk_link["idx"] + 0
        pending_open_idx = idx
        process_companions(p["comps"], s_abs, NONE, line_base_abs, hr, cur_row, i, is_today, 0, 1, idx)
      }
      continue
    }
  }
}
function run_day_timeline(is_today, vmap,   day_offset, ri, k) {
  day_offset = (is_today ? 0 : -1440)
  for (k in cur_day_mk_slot) delete cur_day_mk_slot[k]
  resolve_day_vars(vmap)
  for (ri = 1; ri <= row_cnt; ri++) {
    collect_row_plans(row_hr[ri], row_rest[ri], ri, day_offset)
  }
  sort_plan_slots()
  for (ri = 1; ri <= row_cnt; ri++) {
    process_hour_row(row_hr[ri], row_rest[ri], ri, is_today, day_offset)
  }
  if (pending_int_active) fail_pending_int()
}
function register_task_line_vars(raw_line, vmap,   raw_body, body, tag, tag_raw_len, close_idx, after_tag, ws_len, fr, fr_rem, fr_per, cd_num, rem_cand, rem_raw, lval, clean_body, eq_pos, left, cur, mk, mcnt, base_title, plan_s, plan_e, before, ps, pspec) {
  raw_body = raw_line
  sub(/^[ \t]*- \[([ xX-])\][ \t]+/, "", raw_body)
  if (trim(raw_body) == "") return ""
  body = raw_body
  tag = ""; tag_raw_len = 0
  if (match(raw_body, /^\[[^\]]+\][ \t]*/)) {
    tag_raw_len = RLENGTH
    tag = substr(raw_body, 2, RLENGTH - 1)
    sub(/\][ \t]*$/, "", tag)
  } else if (substr(raw_body, 1, length("【")) == "【") {
    close_idx = index(raw_body, "】")
    if (close_idx > length("【")) {
      tag = (close_idx > length("【") + 1 ? substr(raw_body, length("【") + 1, close_idx - length("【") - 1) : "")
      after_tag = (close_idx + length("】") <= length(raw_body) ? substr(raw_body, close_idx + length("】")) : "")
      ws_len = (match(after_tag, /^[ \t]+/) ? RLENGTH : 0)
      tag_raw_len = close_idx + length("】") - 1 + ws_len
    }
  }
  tag = trim(tag)
  if (tag_raw_len > 0 && tag != "") {
    if (tag == "每日" || tag == "日") {
      body = (tag_raw_len < length(raw_body) ? substr(raw_body, tag_raw_len + 1) : "")
    } else if (match(tag, /^([0-9]+)[ \t]*\/[ \t]*([0-9]+)$/)) {
      split(tag, fr, /\//)
      fr_rem = int(trim(fr[1]) + 0); fr_per = int(trim(fr[2]) + 0)
      if (fr_per >= 2 && fr_rem >= 1 && fr_rem <= fr_per) {
        body = (tag_raw_len < length(raw_body) ? substr(raw_body, tag_raw_len + 1) : "")
      }
    } else if (tag ~ /^[0-9]+$/) {
      cd_num = int(tag + 0)
      if (cd_num >= 1) body = (tag_raw_len < length(raw_body) ? substr(raw_body, tag_raw_len + 1) : "")
    } else if (is_valid_ymd(tag) || (tag ~ /^[0-9][0-9]-[0-9][0-9]$/ && is_valid_ymd("2000-" tag))) {
      body = (tag_raw_len < length(raw_body) ? substr(raw_body, tag_raw_len + 1) : "")
    }
  }
  body = rtrim(body)
  clean_body = body
  if (match(body, /[ \t]*(\(|（)[Tt]((=|＝)[0-9]+)?$/)) {
    rem_raw = substr(body, RSTART, RLENGTH)
    rem_cand = (RSTART > 1 ? substr(body, 1, RSTART - 1) : "")
    if (trim(rem_cand) != "") {
      lval = 1
      if (match(rem_raw, /[0-9]+$/)) lval = int(substr(rem_raw, RSTART, RLENGTH) + 0)
      if (lval >= 0 && lval <= 720) clean_body = rem_cand
    }
  }
  eq_pos = find_last_eq(clean_body)
  if (eq_pos > 0) {
    left = (eq_pos > 1 ? rtrim(substr(clean_body, 1, eq_pos - 1)) : "")
    mcnt = 0; cur = left
    while (1) {
      strip_marker(cur, mk)
      if (mk["marker"] == "") break
      mcnt++; cur = mk["clean"]
    }
    base_title = trim(cur)
    if (mcnt > 0 && base_title != "") return apply_title_vars(base_title, vmap, 1)
  }
  plan_s = -1; plan_e = -1; before = ""
  if (match(clean_body, /([01][0-9]|2[0-3]):?[0-5][0-9][ \t]*[-.][ \t]*([01][0-9]|2[0-3]):?[0-5][0-9]$/)) {
    ps = substr(clean_body, RSTART, RLENGTH)
    before = (RSTART > 1 ? rtrim(substr(clean_body, 1, RSTART - 1)) : "")
    if (parse_plan_spec(ps, pspec)) { plan_s = pspec["start"]; plan_e = pspec["end"] }
  } else if (match(clean_body, /\.([01][0-9]|2[0-3]):?[0-5][0-9]$/)) {
    ps = substr(clean_body, RSTART, RLENGTH)
    before = (RSTART > 1 ? rtrim(substr(clean_body, 1, RSTART - 1)) : "")
    if (parse_plan_spec(ps, pspec)) { plan_s = pspec["start"]; plan_e = pspec["end"] }
  } else if (match(clean_body, /([01][0-9]|2[0-3]):?[0-5][0-9]$/)) {
    ps = substr(clean_body, RSTART, RLENGTH)
    before = (RSTART > 1 ? rtrim(substr(clean_body, 1, RSTART - 1)) : "")
    if (parse_plan_spec(ps, pspec)) { plan_s = pspec["start"]; plan_e = pspec["end"] }
  }
  if ((plan_s >= 0 || plan_e >= 0) && before != "") {
    strip_marker(before, mk)
    base_title = trim(mk["clean"])
    if (base_title != "" && (mk["marker"] != "" || (base_title !~ /[0-9Vv.:\/\\-]$/ && base_title !~ /：$/))) {
      return apply_title_vars(base_title, vmap, 1)
    }
  }
  strip_marker(clean_body, mk)
  base_title = trim(mk["clean"])
  if (base_title == "") return ""
  return apply_title_vars(base_title, vmap, 1)
}
function collect_prev_state(filepath,   raw_line, hline, tline, p_in_fm, p_in_sec, p_line_no, p_task_indent, cur_ind, hr, rest, h, k, s) {
  if (filepath == "") return
  p_in_fm = 0; p_in_sec = 0; p_line_no = 0; p_task_indent = -1
  row_cnt = 0; plan_cnt = 0; actual_cnt = 0; mk_cnt = 0
  pending_open_idx = 0; has_last_end = 0; last_end_min = NONE; pending_int_active = 0; pending_placeholder_start = NONE; pending_placeholder_open = 0
  delete prev_vmap

  while ((getline raw_line < filepath) > 0) {
    sub(/\r$/, "", raw_line)
    p_line_no++
    if (p_line_no == 1) raw_line = strip_bom(raw_line)
    hline = raw_line
    if (FWSP != "") gsub(FWSP, " ", hline)
    tline = trim(hline)
    if (p_line_no == 1 && tline == "---") { p_in_fm = 1; continue }
    if (p_in_fm) {
      if (tline == "---" || tline == "...") p_in_fm = 0
      continue
    }
    if (!p_in_sec) {
      if (tline == "") continue
      if (is_timeline_heading(tline)) { p_in_sec = 1; continue }
      break
    }
    if (is_section_end(tline)) break
    if (match(raw_line, /^[ \t]*- \[([ xX-])\][ \t]+/)) {
      cur_ind = (match(raw_line, /^[ \t]+/) ? RLENGTH : 0)
      if (p_task_indent < 0 || cur_ind < p_task_indent) p_task_indent = cur_ind
      register_task_line_vars(raw_line, prev_vmap)
      continue
    }
    if (p_task_indent >= 0 && (tline == "" || leading_ws_len(raw_line) > p_task_indent)) continue
    p_task_indent = -1
    if (is_body_stamp(tline)) break
    if (match(hline, /^[ \t]*([01][0-9]|2[0-3])(:|：|[ \t])+(.*)$/)) {
      hr = int(substr(trim(hline), 1, 2) + 0)
      rest = hline
      sub(/^[ \t]*([01][0-9]|2[0-3])(:|：|[ \t])+/, "", rest)
      row_cnt++
      row_hr[row_cnt] = hr
      row_rest[row_cnt] = rest
    }
  }
  close(filepath)
  if (!p_in_sec) return

  run_day_timeline(0, prev_vmap)

  # Export yesterday carry-over (coordinates already shifted by -1440)
  carry_has_end = has_last_end
  carry_end_min = last_end_min
  if (pending_open_idx > 0 && !actual_void[pending_open_idx] && !actual_closed[pending_open_idx]) {
    carry_po_active = 1
    carry_po_start = actual_start_min[pending_open_idx]
    carry_po_title = actual_title[pending_open_idx]
    carry_po_marker = actual_marker[pending_open_idx]
    carry_po_pstart = actual_pstart[pending_open_idx]
    carry_po_ps_min = actual_ps_min[pending_open_idx]
    carry_po_pe_min = actual_pe_min[pending_open_idx]
    carry_po_l_ps_abs = actual_l_ps_abs[pending_open_idx]
    carry_po_l_pe_abs = actual_l_pe_abs[pending_open_idx]
    if (actual_mk_idx[pending_open_idx] > 0) {
      s = actual_mk_idx[pending_open_idx]
      carry_po_has_mk = 1
      carry_po_mk_key = mk_key[s]
      carry_po_mk_ps_min = mk_ps_min[s]
      carry_po_mk_pe_min = mk_pe_min[s]
      carry_po_mk_ps_abs = mk_ps_abs[s]
      carry_po_mk_pe_abs = mk_pe_abs[s]
    }
  }
  # Export unconsumed >= 18:00 unmarked plans ordered hr DESC, left-to-right (matches up.remainingNight())
  for (h = 23; h >= 18; h--) {
    for (k = 1; k <= plan_cnt; k++) {
      if (!plan_used[k] && plan_hr[k] == h) {
        np_cnt++
        np_hr[np_cnt] = plan_hr[k]
        np_title[np_cnt] = plan_title[k]
        np_ps_min[np_cnt] = plan_ps_min[k]
        np_pe_min[np_cnt] = plan_pe_min[k]
        np_ps_abs[np_cnt] = plan_ps_abs[k]
        np_pe_abs[np_cnt] = plan_pe_abs[k]
        np_used[np_cnt] = 0
      }
    }
  }
  # Export unconsumed marked plans for today claimMarkedPlan nearest-distance lookup
  for (s = 1; s <= mk_cnt; s++) {
    if (!mk_used[s]) {
      prev_mk_cnt++
      prev_mk_key[prev_mk_cnt] = mk_key[s]
      prev_mk_ps_min[prev_mk_cnt] = mk_ps_min[s]
      prev_mk_pe_min[prev_mk_cnt] = mk_pe_min[s]
      prev_mk_ps_abs[prev_mk_cnt] = mk_ps_abs[s]
      prev_mk_pe_abs[prev_mk_cnt] = mk_pe_abs[s]
    }
  }

  # Mark unclosed companions carried over from yesterday (preserve attachment to carried open)
  for (k in comp_title) {
    comp_from_prev[k] = 1
    if (carry_po_active && comp_attached_open[k] == pending_open_idx) comp_attached_open[k] = -1
    else comp_attached_open[k] = 0
  }

  # Reset per-day runtime state before reading today
  row_cnt = 0; plan_cnt = 0; actual_cnt = 0; mk_cnt = 0
  pending_open_idx = 0; has_last_end = 0; last_end_min = NONE; pending_placeholder_start = NONE; pending_placeholder_open = 0
  pending_int_active = 0; pint_p1 = 0; pint_p2 = 0; pint_mk_idx = 0
  pint_row = 0; pint_tok = 0; pint_is_today = 0
}
function record_task_segments(is_checked, lead, clean_body, resolved_title_override,   eq_pos, eq_char_len, left, right, mcnt, cur, mk, base_title, pcnt, pi, has_dup, invalid_multi, mk_val, plan_s, plan_e, before, ps, btitle, mode, targ, marr, pparts, pstart, pend, pspec, seen_mk) {
  # Multi-bound plan: title1)2)=0900)1800)
  eq_pos = find_last_eq(clean_body)
  if (eq_pos > 0) {
    eq_char_len = (substr(clean_body, eq_pos, 1) == "=" ? 1 : length("＝"))
    left = (eq_pos > 1 ? rtrim(substr(clean_body, 1, eq_pos - 1)) : "")
    right = (eq_pos + eq_char_len <= length(clean_body) ? trim(substr(clean_body, eq_pos + eq_char_len)) : "")
    mcnt = 0
    cur = left
    while (1) {
      strip_marker(cur, mk)
      if (mk["marker"] == "") break
      mcnt++
      marr[mcnt] = mk["marker"]
      cur = mk["clean"]
    }
    base_title = (resolved_title_override != "" ? resolved_title_override : trim(cur))
    if (mcnt > 0 && base_title != "") {
      # Matched multi-bound syntax signature: validate strictly and never fall back to single-plan
      has_dup = 0
      for (pi = 1; pi <= mcnt; pi++) {
        if (marr[pi] in seen_mk) { has_dup = 1; break }
        seen_mk[marr[pi]] = 1
      }
      invalid_multi = 0
      if (has_dup || right == "" || right !~ /(\)|）)$/) invalid_multi = 1
      if (!invalid_multi) {
        sub(/(\)|）)$/, "", right)
        gsub(/）/, ")", right)
        pcnt = split(right, pparts, /\)/)
        if (pcnt != mcnt) invalid_multi = 1
      }
      if (!invalid_multi) {
        for (pi = 1; pi <= pcnt; pi++) {
          if (!parse_plan_spec(pparts[pi], pspec)) { invalid_multi = 1; break }
          pstart[pi] = pspec["start"]
          pend[pi] = pspec["end"]
        }
      }
      if (invalid_multi) {
        unmatched_title_cnt[base_title]++
        if (is_checked) {
          unplanned_cnt++
          unplanned_title[unplanned_cnt] = base_title
          unplanned_marker[unplanned_cnt] = ""
        }
        return
      }
      for (pi = 1; pi <= pcnt; pi++) {
        mk_val = marr[mcnt - pi + 1]
        mode = (pstart[pi] >= 0 ? "start" : "end")
        targ = (pstart[pi] >= 0 ? pstart[pi] : pend[pi])
        if (is_checked) {
          chk_cnt++
          chk_title[chk_cnt] = base_title; chk_marker[chk_cnt] = mk_val
          chk_mode[chk_cnt] = mode; chk_target[chk_cnt] = targ; chk_done[chk_cnt] = 0
          chk_start[chk_cnt] = (pstart[pi] >= 0 ? pstart[pi] : NONE)
          chk_end[chk_cnt] = (pend[pi] >= 0 ? pend[pi] : NONE)
        } else {
          cand_cnt++
          c_title[cand_cnt] = base_title; c_marker[cand_cnt] = mk_val
          c_mode[cand_cnt] = mode; c_target[cand_cnt] = targ; c_lead[cand_cnt] = lead; c_done[cand_cnt] = 0
          c_start[cand_cnt] = (pstart[pi] >= 0 ? pstart[pi] : NONE)
          c_end[cand_cnt] = (pend[pi] >= 0 ? pend[pi] : NONE)
        }
      }
      return
    }
  }

  # Single plan: range -> dot-end -> start-point
  plan_s = -1; plan_e = -1; before = ""
  if (match(clean_body, /([01][0-9]|2[0-3]):?[0-5][0-9][ \t]*[-.][ \t]*([01][0-9]|2[0-3]):?[0-5][0-9]$/)) {
    ps = substr(clean_body, RSTART, RLENGTH)
    before = (RSTART > 1 ? rtrim(substr(clean_body, 1, RSTART - 1)) : "")
    if (parse_plan_spec(ps, pspec)) { plan_s = pspec["start"]; plan_e = pspec["end"] }
  } else if (match(clean_body, /\.([01][0-9]|2[0-3]):?[0-5][0-9]$/)) {
    ps = substr(clean_body, RSTART, RLENGTH)
    before = (RSTART > 1 ? rtrim(substr(clean_body, 1, RSTART - 1)) : "")
    if (parse_plan_spec(ps, pspec)) { plan_s = pspec["start"]; plan_e = pspec["end"] }
  } else if (match(clean_body, /([01][0-9]|2[0-3]):?[0-5][0-9]$/)) {
    ps = substr(clean_body, RSTART, RLENGTH)
    before = (RSTART > 1 ? rtrim(substr(clean_body, 1, RSTART - 1)) : "")
    if (parse_plan_spec(ps, pspec)) { plan_s = pspec["start"]; plan_e = pspec["end"] }
  }
  if ((plan_s >= 0 || plan_e >= 0) && before != "") {
    strip_marker(before, mk)
    btitle = trim(mk["clean"])
    if (btitle != "" && (mk["marker"] != "" || (btitle !~ /[0-9Vv.:\/\\-]$/ && btitle !~ /：$/))) {
      if (resolved_title_override != "") btitle = resolved_title_override
      mode = (plan_s >= 0 ? "start" : "end")
      targ = (plan_s >= 0 ? plan_s : plan_e)
      if (is_checked) {
        chk_cnt++
        chk_title[chk_cnt] = btitle; chk_marker[chk_cnt] = mk["marker"]
        chk_mode[chk_cnt] = mode; chk_target[chk_cnt] = targ; chk_done[chk_cnt] = 0
        chk_start[chk_cnt] = (plan_s >= 0 ? plan_s : NONE)
        chk_end[chk_cnt] = (plan_e >= 0 ? plan_e : NONE)
      } else {
        cand_cnt++
        c_title[cand_cnt] = btitle; c_marker[cand_cnt] = mk["marker"]
        c_mode[cand_cnt] = mode; c_target[cand_cnt] = targ; c_lead[cand_cnt] = lead; c_done[cand_cnt] = 0
        c_start[cand_cnt] = (plan_s >= 0 ? plan_s : NONE)
        c_end[cand_cnt] = (plan_e >= 0 ? plan_e : NONE)
      }
      return
    }
  }

  # Unplanned tasks make a cross-hour guess ambiguous, even if checked.
  strip_marker(clean_body, mk)
  btitle = (resolved_title_override != "" ? resolved_title_override : trim(mk["clean"]))
  if (btitle == "") return
  if (mk["marker"] == "") unmatched_title_cnt[btitle]++
  if (is_checked) {
    unplanned_cnt++
    unplanned_title[unplanned_cnt] = btitle
    unplanned_marker[unplanned_cnt] = mk["marker"]
  }
}
function sort_actual_events(   ai, aj, ks, kc, ke, js, jc, je, t_hr, t_ehr, t_s, t_e, t_t, t_m, t_cl, t_ps, t_pe, t_co, t_u, t_v, t_pr, t_ic, t_im) {
  for (ai = 2; ai <= actual_cnt; ai++) {
    t_hr = actual_hr[ai]; t_ehr = actual_end_hr[ai]
    t_s = actual_start_min[ai]; t_e = actual_end_min[ai]
    t_t = actual_title[ai]; t_m = actual_marker[ai]
    t_cl = actual_closed[ai]; t_ps = actual_pstart[ai]; t_pe = actual_pend[ai]
    t_co = actual_close_only[ai]; t_u = actual_used[ai]; t_v = actual_void[ai]
    t_pr = actual_is_prev[ai]; t_ic = actual_is_comp[ai] + 0; t_im = actual_is_minute_part[ai] + 0
    ks = (t_cl ? t_s : 999999999)
    kc = t_ic
    ke = (t_cl ? t_e : 999999999)
    aj = ai - 1
    while (aj >= 1) {
      js = (actual_closed[aj] ? actual_start_min[aj] : 999999999)
      jc = actual_is_comp[aj] + 0
      je = (actual_closed[aj] ? actual_end_min[aj] : 999999999)
      if (!(js > ks || (js == ks && (jc > kc || (jc == kc && je > ke))))) break
      actual_hr[aj + 1] = actual_hr[aj]; actual_end_hr[aj + 1] = actual_end_hr[aj]
      actual_start_min[aj + 1] = actual_start_min[aj]; actual_end_min[aj + 1] = actual_end_min[aj]
      actual_title[aj + 1] = actual_title[aj]; actual_marker[aj + 1] = actual_marker[aj]
      actual_closed[aj + 1] = actual_closed[aj]; actual_pstart[aj + 1] = actual_pstart[aj]; actual_pend[aj + 1] = actual_pend[aj]
      actual_close_only[aj + 1] = actual_close_only[aj]; actual_used[aj + 1] = actual_used[aj]; actual_void[aj + 1] = actual_void[aj]
      actual_is_prev[aj + 1] = actual_is_prev[aj]; actual_is_comp[aj + 1] = actual_is_comp[aj]; actual_is_minute_part[aj + 1] = actual_is_minute_part[aj]
      aj--
    }
    actual_hr[aj + 1] = t_hr; actual_end_hr[aj + 1] = t_ehr
    actual_start_min[aj + 1] = t_s; actual_end_min[aj + 1] = t_e
    actual_title[aj + 1] = t_t; actual_marker[aj + 1] = t_m
    actual_closed[aj + 1] = t_cl; actual_pstart[aj + 1] = t_ps; actual_pend[aj + 1] = t_pe
    actual_close_only[aj + 1] = t_co; actual_used[aj + 1] = t_u; actual_void[aj + 1] = t_v
    actual_is_prev[aj + 1] = t_pr; actual_is_comp[aj + 1] = t_ic; actual_is_minute_part[aj + 1] = t_im
  }
}
# Work on the resolved intervals only, without changing timeline anchors.
function expand_minute_groups(   count0, j, n, names, mins, raw_names, i, s, e, s_hr, e_hr, ps, pe, new_idx, mg_id) {
  count0 = actual_cnt
  for (j = 1; j <= count0; j++) {
    if (actual_void[j] || actual_is_prev[j] || substr(actual_title[j], 1, 1) != "{") continue
    actual_void[j] = 1
    if (!actual_closed[j]) continue
    if (substr(actual_title[j], 1, 5) == "{@MG:") {
      mg_id = substr(actual_title[j], 6, length(actual_title[j]) - 6) + 0
      n = mgroup_cnt[mg_id] + 0
      for (i = 1; i <= n; i++) {
        names[i] = mgroup_name[mg_id, i]
        mins[i] = mgroup_min[mg_id, i]
      }
    } else {
      n = minute_parts(actual_title[j], names, mins, raw_names)
    }
    s = actual_start_min[j]
    for (i = 1; i <= n && s < actual_end_min[j]; i++) {
      e = s + mins[i]
      if (e > actual_end_min[j]) e = actual_end_min[j]
      ps = (i == 1 ? actual_pstart[j] : NONE)
      pe = ((i == n || e == actual_end_min[j]) ? actual_pend[j] : NONE)
      s_hr = (s < 0 ? 0 : int(s / 60))
      e_hr = (e < 0 ? 0 : int(e / 60))
      new_idx = add_actual_event(s_hr, e_hr, s, e, names[i], actual_marker[j], 1, ps, pe, 0, 0, 0, 0, NONE, NONE, NONE, NONE)
      if (new_idx > 0) {
        actual_is_comp[new_idx] = actual_is_comp[j] + 0
        actual_is_minute_part[new_idx] = 1
      }
      s = e
    }
  }
  sort_actual_events()
}
function match_exact(t, m, mode, targ, s_targ, e_targ,   pass, req_both, j, s_hit, e_hit) {
  for (pass = (s_targ != NONE && e_targ != NONE ? 1 : 2); pass <= 2; pass++) {
    req_both = (pass == 1)
    for (j = 1; j <= actual_cnt; j++) {
      if (!actual_closed[j] || actual_void[j] || actual_used[j] || actual_is_prev[j]) continue
      if (actual_title[j] != t || actual_marker[j] != m) continue
      if (s_targ != NONE && e_targ != NONE) {
        if (req_both) {
          if (actual_pstart[j] == s_targ && actual_pend[j] == e_targ) { actual_used[j] = 1; return 1 }
        } else {
          s_hit = (actual_pstart[j] == s_targ && (actual_pend[j] == NONE || actual_pend[j] == e_targ))
          e_hit = (actual_pend[j] == e_targ && (actual_pstart[j] == NONE || actual_pstart[j] == s_targ))
          if (s_hit || e_hit) { actual_used[j] = 1; return 1 }
        }
      } else if (s_targ != NONE) {
        if (actual_pstart[j] == s_targ) { actual_used[j] = 1; return 1 }
      } else if (e_targ != NONE) {
        if (actual_pend[j] == e_targ) { actual_used[j] = 1; return 1 }
      }
    }
  }
  if (mode == "start") {
    for (j = 1; j <= actual_cnt; j++) {
      if (actual_closed[j] || actual_void[j] || actual_used[j] || actual_is_prev[j]) continue
      if (actual_title[j] != t || actual_marker[j] != m) continue
      if (actual_pstart[j] == targ && (e_targ == NONE || actual_pend[j] == NONE || actual_pend[j] == e_targ)) {
        actual_used[j] = 1
        return 1
      }
    }
  }
  return 0
}
function match_fallback(t, m, mode, targ, s_targ, e_targ, allow_cross_hour,   j, targ_hr, s_hr, e_hr, start_ok, end_ok, same_hr, pass, req_same) {
  targ_hr = int(targ / 60)
  s_hr = (s_targ != NONE ? int(s_targ / 60) : NONE)
  e_hr = (e_targ != NONE ? int(e_targ / 60) : NONE)
  for (pass = 1; pass <= (m != "" ? 1 : (allow_cross_hour ? 2 : 1)); pass++) {
    req_same = (m == "" && pass == 1)
    for (j = 1; j <= actual_cnt; j++) {
      if (actual_void[j] || actual_used[j] || actual_is_prev[j]) continue
      if (actual_title[j] != t || actual_marker[j] != m) continue
      if (mode == "end" && !actual_closed[j]) continue
      if (s_targ != NONE && actual_pstart[j] != NONE && actual_pstart[j] != s_targ) continue
      if (e_targ != NONE && actual_pend[j] != NONE && actual_pend[j] != e_targ) continue
      if (!actual_is_minute_part[j]) {
        if (s_targ == NONE && actual_pstart[j] != NONE && actual_pend[j] == NONE) continue
        if (e_targ == NONE && actual_pend[j] != NONE && actual_pstart[j] == NONE) continue
      }
      if (actual_closed[j]) {
        start_ok = (s_hr != NONE && ((actual_close_only[j] == 1 && actual_pstart[j] == NONE) ? (actual_end_hr[j] == s_hr) : (actual_hr[j] == s_hr)))
        end_ok = (e_hr != NONE && actual_end_hr[j] == e_hr)
        same_hr = (start_ok || end_ok)
        if (actual_close_only[j] == 1 && actual_pstart[j] == NONE && actual_pend[j] == NONE && !same_hr) continue
        if (req_same && !same_hr) continue
      } else {
        if (req_same && actual_hr[j] != targ_hr) continue
      }
      actual_used[j] = 1
      return 1
    }
  }
  return 0
}
BEGIN {
  NONE = -999999
  in_fm = 0; in_sec = 0; task_indent = -1
  cand_cnt = 0; chk_cnt = 0; actual_cnt = 0; plan_cnt = 0; row_cnt = 0; mk_cnt = 0
  np_cnt = 0; prev_mk_cnt = 0
  pending_open_idx = 0; has_last_end = 0; last_end_min = NONE; pending_placeholder_start = NONE; pending_placeholder_open = 0
  pending_int_active = 0; pint_hr = 0; pint_row = 0; pint_tok = 0; pint_is_today = 0; pint_start_min = NONE; pint_title = ""; pint_marker = ""
  pint_ps_min = NONE; pint_pe_min = NONE; pint_l_ps_abs = NONE; pint_l_pe_abs = NONE; pint_p1 = 0; pint_p2 = 0; pint_mk_idx = 0
  carry_has_end = 0; carry_end_min = NONE
  main_end = NONE; comp_top = 0; unplanned_cnt = 0; mgroup_seq = 0
  delete today_vmap; delete prev_vmap
  carry_po_active = 0; carry_po_start = NONE; carry_po_title = ""; carry_po_marker = ""; carry_po_pstart = NONE
  carry_po_ps_min = NONE; carry_po_pe_min = NONE; carry_po_l_ps_abs = NONE; carry_po_l_pe_abs = NONE
  carry_po_has_mk = 0; carry_po_mk_key = ""; carry_po_mk_ps_min = NONE; carry_po_mk_pe_min = NONE; carry_po_mk_ps_abs = NONE; carry_po_mk_pe_abs = NONE
  collect_prev_state(PREV_FILE)
}
{
  g_raw_line = $0
  sub(/\r$/, "", g_raw_line)
  if (NR == 1) g_raw_line = strip_bom(g_raw_line)
  g_hline = g_raw_line
  if (FWSP != "") gsub(FWSP, " ", g_hline)
  g_tline = trim(g_hline)

  if (NR == 1 && g_tline == "---") { in_fm = 1; next }
  if (in_fm) {
    if (g_tline == "---" || g_tline == "...") in_fm = 0
    next
  }
  if (!in_sec) {
    if (g_tline == "") next
    if (is_timeline_heading(g_tline)) { in_sec = 1; next }
    exit
  }
  if (is_section_end(g_tline)) exit

  # 1. Task lines (`[ ]`, `[x]`, `[X]`, `[-]`) also arm taskIndent protection & register day variables
  if (match(g_raw_line, /^[ \t]*- \[([ xX-])\][ \t]+/)) {
    g_cur_ind = (match(g_raw_line, /^[ \t]+/) ? RLENGTH : 0)
    if (task_indent < 0 || g_cur_ind < task_indent) task_indent = g_cur_ind
    g_task_resolved_title = register_task_line_vars(g_raw_line, today_vmap)
    g_status_ch = substr(g_raw_line, index(g_raw_line, "[") + 1, 1)
    if (g_status_ch == "-") next
    g_is_checked = (g_status_ch != " ")
    g_raw_body = g_raw_line
    sub(/^[ \t]*- \[[ xX]\][ \t]+/, "", g_raw_body)
    if (trim(g_raw_body) == "") next

    g_body = g_raw_body
    g_tag = ""
    g_tag_raw_len = 0
    if (match(g_raw_body, /^\[[^\]]+\][ \t]*/)) {
      g_tag_raw_len = RLENGTH
      g_tag = substr(g_raw_body, 2, RLENGTH - 1)
      sub(/\][ \t]*$/, "", g_tag)
    } else if (substr(g_raw_body, 1, length("【")) == "【") {
      g_close_idx = index(g_raw_body, "】")
      if (g_close_idx > length("【")) {
        g_tag = (g_close_idx > length("【") + 1 ? substr(g_raw_body, length("【") + 1, g_close_idx - length("【") - 1) : "")
        g_after_tag = (g_close_idx + length("】") <= length(g_raw_body) ? substr(g_raw_body, g_close_idx + length("】")) : "")
        g_ws_len = (match(g_after_tag, /^[ \t]+/) ? RLENGTH : 0)
        g_tag_raw_len = g_close_idx + length("】") - 1 + g_ws_len
      }
    }
    g_tag = trim(g_tag)
    if (g_tag_raw_len > 0 && g_tag != "") {
      if (g_tag == "每日" || g_tag == "日") {
        g_body = (g_tag_raw_len < length(g_raw_body) ? substr(g_raw_body, g_tag_raw_len + 1) : "")
      } else if (match(g_tag, /^([0-9]+)[ \t]*\/[ \t]*([0-9]+)$/)) {
        split(g_tag, g_fr, /\//)
        g_fr_rem = int(trim(g_fr[1]) + 0)
        g_fr_per = int(trim(g_fr[2]) + 0)
        if (g_fr_per >= 2 && g_fr_rem >= 1 && g_fr_rem <= g_fr_per) {
          if (g_fr_rem > 1) next
          g_body = (g_tag_raw_len < length(g_raw_body) ? substr(g_raw_body, g_tag_raw_len + 1) : "")
        }
      } else if (g_tag ~ /^[0-9]+$/) {
        g_cd_num = int(g_tag + 0)
        if (g_cd_num >= 1) next
      } else {
        g_targ_date = lock_target_date(g_tag, TODAY)
        if (g_targ_date != "") {
          if (g_targ_date != TODAY) next
          g_body = (g_tag_raw_len < length(g_raw_body) ? substr(g_raw_body, g_tag_raw_len + 1) : "")
        }
      }
    }

    g_body = rtrim(g_body)
    g_lead = NONE; g_clean_body = g_body
    if (match(g_body, /[ \t]*(\(|（)[Tt]((=|＝)[0-9]+)?$/)) {
      g_rem_raw = substr(g_body, RSTART, RLENGTH)
      g_cand_clean = (RSTART > 1 ? substr(g_body, 1, RSTART - 1) : "")
      if (trim(g_cand_clean) != "") {
        g_lval = 1
        if (match(g_rem_raw, /[0-9]+$/)) {
          g_lval = int(substr(g_rem_raw, RSTART, RLENGTH) + 0)
        }
        if (g_lval >= 0 && g_lval <= 720) {
          g_lead = g_lval; g_clean_body = g_cand_clean
        }
      }
    }
    record_task_segments(g_is_checked, g_lead, g_clean_body, g_task_resolved_title)
    next
  }

  # Skip indented task continuation lines and blank lines right after tasks
  if (task_indent >= 0 && (g_tline == "" || leading_ws_len(g_raw_line) > task_indent)) next
  task_indent = -1

  if (is_body_stamp(g_tline)) exit

  # 2. Hour lines (buffered so pass 1 collects all plans before pass 2 runs unified ↑/↓/bare pairing)
  if (match(g_hline, /^[ \t]*([01][0-9]|2[0-3])(:|：|[ \t])+(.*)$/)) {
    g_hr = int(substr(trim(g_hline), 1, 2) + 0)
    g_rest = g_hline
    sub(/^[ \t]*([01][0-9]|2[0-3])(:|：|[ \t])+/, "", g_rest)
    row_cnt++
    row_hr[row_cnt] = g_hr
    row_rest[row_cnt] = g_rest
  }
}
END {
  if (!in_sec) exit 0
  for (g_i = 1; g_i <= cand_cnt; g_i++) if (c_lead[g_i] != NONE) break
  if (g_i > cand_cnt) exit 0

  # Seed yesterday carry-over: last closed anchor, unclosed overnight start, and unconsumed marked plans
  has_last_end = carry_has_end
  last_end_min = carry_end_min
  if (main_end == NONE) main_end = carry_end_min
  if (carry_po_active) {
    pending_open_idx = add_actual_event(-1, -1, carry_po_start, NONE, carry_po_title, carry_po_marker, 0, carry_po_pstart, NONE, 0, 0, 0, 1, carry_po_ps_min, carry_po_pe_min, carry_po_l_ps_abs, carry_po_l_pe_abs)
    for (g_k in comp_title) {
      if (comp_attached_open[g_k] == -1) comp_attached_open[g_k] = pending_open_idx
    }
    if (carry_po_has_mk && pending_open_idx > 0) {
      mk_cnt++
      mk_key[mk_cnt] = carry_po_mk_key
      mk_ps_min[mk_cnt] = carry_po_mk_ps_min
      mk_pe_min[mk_cnt] = carry_po_mk_pe_min
      mk_ps_abs[mk_cnt] = carry_po_mk_ps_abs
      mk_pe_abs[mk_cnt] = carry_po_mk_pe_abs
      mk_used[mk_cnt] = 1
      mk_from_prev[mk_cnt] = 1
      actual_mk_idx[pending_open_idx] = mk_cnt
    }
  }
  for (g_s = 1; g_s <= prev_mk_cnt; g_s++) {
    mk_cnt++
    mk_key[mk_cnt] = prev_mk_key[g_s]
    mk_ps_min[mk_cnt] = prev_mk_ps_min[g_s]
    mk_pe_min[mk_cnt] = prev_mk_pe_min[g_s]
    mk_ps_abs[mk_cnt] = prev_mk_ps_abs[g_s]
    mk_pe_abs[mk_cnt] = prev_mk_pe_abs[g_s]
    mk_used[mk_cnt] = 0
    mk_from_prev[mk_cnt] = 1
  }

  run_day_timeline(1, today_vmap)
  expand_minute_groups()

  # Pass 1: Reserve exact claimed plan timestamps (checked [x] first, then open candidates)
  for (g_i = 1; g_i <= chk_cnt; g_i++) {
    if (match_exact(chk_title[g_i], chk_marker[g_i], chk_mode[g_i], chk_target[g_i], chk_start[g_i], chk_end[g_i])) chk_done[g_i] = 1
  }
  for (g_i = 1; g_i <= cand_cnt; g_i++) {
    if (match_exact(c_title[g_i], c_marker[g_i], c_mode[g_i], c_target[g_i], c_start[g_i], c_end[g_i])) c_done[g_i] = 1
  }

  # Checked unplanned tasks own one closed occurrence after exact claims (in start-time clock order).
  for (g_i = 1; g_i <= unplanned_cnt; g_i++) {
    for (g_j = 1; g_j <= actual_cnt; g_j++) {
      if (actual_void[g_j] || actual_is_prev[g_j] || actual_used[g_j] || !actual_closed[g_j]) continue
      if (actual_title[g_j] != unplanned_title[g_i] || actual_marker[g_j] != unplanned_marker[g_i]) continue
      actual_used[g_j] = 1
      break
    }
  }

  # Pass 2: Only unmatched plans add ambiguity, even when manually checked.
  for (g_i = 1; g_i <= chk_cnt; g_i++) {
    if (chk_done[g_i]) continue
    chk_done[g_i] = match_fallback(chk_title[g_i], chk_marker[g_i], chk_mode[g_i], chk_target[g_i], chk_start[g_i], chk_end[g_i], 0)
    if (!chk_done[g_i] && chk_marker[g_i] == "") unmatched_title_cnt[chk_title[g_i]]++
  }
  for (g_i = 1; g_i <= cand_cnt; g_i++) {
    if (c_done[g_i]) continue
    c_done[g_i] = match_fallback(c_title[g_i], c_marker[g_i], c_mode[g_i], c_target[g_i], c_start[g_i], c_end[g_i], 0)
    if (!c_done[g_i] && c_marker[g_i] == "") unmatched_title_cnt[c_title[g_i]]++
  }

  # Pass 3: Cross hours only for the sole remaining unmarked task.
  for (g_i = 1; g_i <= cand_cnt; g_i++) {
    if (c_done[g_i] || c_marker[g_i] != "" || unmatched_title_cnt[c_title[g_i]] != 1) continue
    c_done[g_i] = match_fallback(c_title[g_i], c_marker[g_i], c_mode[g_i], c_target[g_i], c_start[g_i], c_end[g_i], 1)
  }

  for (g_i = 1; g_i <= cand_cnt; g_i++) {
    if (c_done[g_i] || c_lead[g_i] == NONE) continue
    g_t = c_title[g_i]; g_m = c_marker[g_i]; g_mode = c_mode[g_i]; g_targ = c_target[g_i]; g_lead = c_lead[g_i]
    g_trig = g_targ - g_lead
    if (g_trig < 0) g_trig = 0
    g_disp = (g_m != "" ? g_t g_m : g_t)
    g_base_id = TODAY "|" g_mode "|" fmt_hhmm(g_targ) "|" fmt_hhmm(g_trig) "|" g_disp
    if (g_base_id in dup) dup[g_base_id]++
    else dup[g_base_id] = 1
    g_rid = (dup[g_base_id] == 1 ? g_base_id : g_base_id "#" dup[g_base_id])
    printf "%d\t%d\t%s\t%s\t%s\n", g_trig, g_targ, g_mode, g_disp, g_rid
  }
}
' "$TODAY_FILE" | sort -t '	' -k1,1n -k2,2n -k5,5 > "$ITEMS_TMP"

# Partition into due items (now) and next trigger minute (future)
DUE_MSG=""
DUE_COUNT=0
NEXT_TRIG=-1
NEW_SENT=""

while IFS='	' read -r trig targ mode disp rid; do
  [ -n "$rid" ] || continue
  if [ -f "$SENT_FILE" ] && grep -F -x -q -- "$rid" "$SENT_FILE" 2>/dev/null; then
    continue
  fi
  latest_catchup=$(( trig + CATCHUP_GRACE ))
  if [ "$targ" -gt "$latest_catchup" ]; then
    latest_catchup="$targ"
  fi
  if [ "$trig" -le "$NOW_MIN" ] && [ "$NOW_MIN" -le "$latest_catchup" ]; then
    left=$(( targ - NOW_MIN ))
    hhmm_h=$(( targ / 60 ))
    hhmm_m=$(( targ % 60 ))
    targ_str="$(printf '%02d:%02d' "$hhmm_h" "$hhmm_m")"
    if [ "$mode" = "end" ]; then
      verb="截止"
    else
      verb="开始"
    fi
    if [ "$left" -gt 0 ]; then
      line_msg="「${disp}」将于 ${targ_str} ${verb}（还有 ${left} 分钟）"
    elif [ "$left" -eq 0 ]; then
      line_msg="「${disp}」已到 ${targ_str} ${verb}时间"
    else
      over=$(( -left ))
      line_msg="「${disp}」${targ_str} ${verb}时间已过 ${over} 分钟"
    fi
    if [ -n "$DUE_MSG" ]; then
      DUE_MSG="${DUE_MSG}
${line_msg}"
    else
      DUE_MSG="$line_msg"
    fi
    DUE_COUNT=$(( DUE_COUNT + 1 ))
    if [ -n "$NEW_SENT" ]; then
      NEW_SENT="${NEW_SENT}
${rid}"
    else
      NEW_SENT="$rid"
    fi
  elif [ "$trig" -gt "$NOW_MIN" ]; then
    if [ "$NEXT_TRIG" -lt 0 ] || [ "$trig" -lt "$NEXT_TRIG" ]; then
      NEXT_TRIG="$trig"
    fi
  fi
done < "$ITEMS_TMP"

WAIT_SEC=0
if [ "$NEXT_TRIG" -gt "$NOW_MIN" ]; then
  WAIT_SEC=$(( (NEXT_TRIG - NOW_MIN) * 60 - S_NUM ))
  if [ "$WAIT_SEC" -lt 1 ]; then
    WAIT_SEC=1
  fi
fi

NOTIFY_ID=0
if [ "$DUE_COUNT" -gt 0 ]; then
  cur_seq=7400
  if [ -f "$SEQ_FILE" ]; then
    raw_seq="$(cat "$SEQ_FILE" 2>/dev/null | tr -dc '0-9')"
    if [ -n "$raw_seq" ]; then
      cur_seq="$raw_seq"
    fi
  fi
  NOTIFY_ID=$(( cur_seq + 1 ))
  if [ "$NOTIFY_ID" -gt 7499 ]; then
    NOTIFY_ID=7401
  fi
fi

if [ "$DRY_RUN" -eq 1 ]; then
  esc_msg="$(printf '%s' "$DUE_MSG" | sed 's/\\/\\\\/g; s/"/\\"/g' | awk '{if(NR>1) printf "\\n"; printf "%s", $0}')"
  printf '{"date":"%s","nowMin":%d,"dueCount":%d,"waitSec":%d,"notifyId":%d,"msg":"%s"}\n' \
    "$TODAY" "$NOW_MIN" "$DUE_COUNT" "$WAIT_SEC" "$NOTIFY_ID" "$esc_msg"
  exit 0
fi

# Persist state atomically
printf '%s' "$CUR_STAMP" > "$STATE_DIR/last-stamp.txt"
if [ "$DUE_COUNT" -gt 0 ]; then
  printf '%s\n' "$NEW_SENT" >> "$SENT_FILE"
  printf '%s' "$NOTIFY_ID" > "$SEQ_FILE"
  printf '%s' "$DUE_MSG" > "$STATE_DIR/last-due-msg.txt"
  printf '%s' "$NOTIFY_ID" > "$STATE_DIR/last-due-id.txt"
else
  : > "$STATE_DIR/last-due-msg.txt"
  printf '0' > "$STATE_DIR/last-due-id.txt"
fi

# Output exact wait seconds (no trailing newline for MacroDroid integer parsing)
printf '%s' "$WAIT_SEC"
