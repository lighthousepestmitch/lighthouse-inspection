#!/usr/bin/env python3
"""
Refresh the Job Book's data from Xero.

    python3 tools/refresh_jobbook.py

Reads the newest Xero exports out of ~/Downloads:
  SalesInvoices_*.csv   invoices with line items  (Invoices -> Export, <=500 rows, so filter by date)
  Contacts.csv          phone numbers and emails  (Contacts -> Export)
and merges them into jobbook-data/*.json, keeping everything already there.

The customer files it writes (clients_N, properties_N, jobs_N, due_N, replies_N, review_asks)
are gitignored from now on and stay on this Mac. They reach the Job Book and Service Records through
the database, with "Upload from this Mac" on http://127.0.0.1:8942/jobbook.html (master login).
tools/confirmed_intervals.json (a client name and property id) is kept local the same way.
BUT the website repo is public and older copies of these files are still in its git history, so
they are still downloadable until the history is purged or the repo goes private. finish() says so.
settings.json, sync.json, chemicals.json, services.json and sds.json carry no customer data
(build_service_lists.py cuts addresses, proposal numbers and regos out of services.json and refuses to
write it if a street address is left) and are still served with the website.

Everything fiddly is in here on purpose, so a fresh chat never has to work it out again:
  - pulling the property address out of Mitch's "re: 43 Childe St" line-item notes
  - telling a real address from a job description ("Supply and install Greenzone...")
  - which Xero item code is which service, in everyday words
  - one property + one due date = one visit = one row = one message
  - default intervals per service (Mitch set these 2026-10-04)
  - dropping spreadsheet rows where a job description landed in the name column
"""
import csv, json, os, re, glob, sys, unicodedata, datetime as dt
from collections import defaultdict, Counter

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(REPO, "jobbook-data")
HERE_TOOLS = os.path.dirname(os.path.abspath(__file__))
DOWN = os.path.expanduser("~/Downloads")
# the files that hold customer data: kept out of commits from now on (see .gitignore)
PRIVATE_FILE = re.compile(r"^(?:(?:clients|properties|jobs|due|replies)_\d+|review_asks)\.json$")
TODAY = dt.date.today()

# ---------------------------------------------------------------- services
NON_SERVICE = {"B", ""}                      # "BANK DETAILS HAVE CHANGED" and bare address lines
SERVICE = {
 "CAS":"General Pest Treatment","CRI":"Cockroach Treatment","CA":"Cockroach & Ant Treatment",
 "ANT":"Ant Treatment","A":"Ant Treatment","ANTEXT":"Ant Treatment","SPE":"Spider Treatment",
 "TI":"Termite Inspection","TI - New Build":"Termite Inspection","TIC/MITE":"Termite Inspection",
 "PPI":"Pre-Purchase Inspection","PI":"Pre-Purchase Inspection",
 "RD":"Rodent Treatment","RDINS":"Rodent Treatment","RDBOX":"Rodent Boxes (supply)",
 "PC":"Pre-Construction Barrier","PCTB":"Post-Construction Barrier",
 "HGB":"Pre-Construction Barrier","HGDPC":"Pre-Construction Barrier","GZ":"Pre-Construction Barrier",
 "NEWRNEW":"Nemesis Renewal","Nemisis New":"Nemesis New",
 "TRELBAIT":"Trelona Baiting","TRELBASE":"Trelona Baiting","TRELMNT":"Trelona Baiting",
 "TRELSTAT":"Trelona Baiting","TERM-NEST":"Termite Treatment",
 "MOS":"Mosquito Treatment","WASP":"Wasp/Bee Treatment","BEE":"Wasp/Bee Treatment",
 "FL":"Flea Treatment","BB":"Bed Bug Treatment","BBI":"Bed Bug Treatment",
 "DF":"Drain Fly Treatment","Fly":"Drain Fly Treatment","CM":"Clothes Moth Treatment",
 "CO":"Carpet Beetle Treatment","LG":"Lawn Grub Treatment","LARV":"Lawn Grub Treatment",
 "ATCC":"Active Termite Colony Control","FLYB":"Fly Baiting",      # new Xero items (Mitch, 2026-12-12)
 "TT":"Termite Treatment","Dust":"Termite Treatment","Termite foaming":"Termite Treatment",
 "TDF":"Termite Treatment","AST":"Specialist Treatment","SPOTTREATMENT":"Specialist Treatment",
 "MTHSLV":"Specialist Treatment","OCINSP":"OC Site Assessment","MA":"Specialist Treatment",
 "CR-COMM":"Cockroach Treatment","TMB":"Specialist Treatment","FUN":"Specialist Treatment","BS":"Specialist Treatment",
 "CD":"Specialist Treatment","LA":"Specialist Treatment","SUPG":"Specialist Treatment",
}
# Mitch's sections (set 2026-10-04)
SECTION = {
 "General Pest Treatment":"Pest control","Cockroach Treatment":"Pest control",
 "Cockroach & Ant Treatment":"Pest control","Ant Treatment":"Pest control",
 "Spider Treatment":"Pest control","Rodent Treatment":"Pest control",
 "Termite Inspection":"Termite inspections",
 "Nemesis Renewal":"Baiting systems","Nemesis New":"Baiting systems","Trelona Baiting":"Baiting systems",
 "Pre-Construction Barrier":"Barrier work","Post-Construction Barrier":"Barrier work",
 "Barrier Follow-Up Inspection":"Barrier work",
}
# what comes back around, and how often by default (Mitch, 2026-10-04)
DEFAULT_INTERVAL = {
 "General Pest Treatment":"Biannual","Cockroach Treatment":"Biannual",
 "Cockroach & Ant Treatment":"Biannual","Ant Treatment":"Biannual","Spider Treatment":"Biannual",
 "Rodent Treatment":"Quarterly",
 "Termite Inspection":"Annual",
 "Nemesis Renewal":"Annual","Nemesis New":"Annual","Trelona Baiting":"Annual",
 "Barrier Follow-Up Inspection":"Biannual",
}
MONTHS = {"2 weeks":0.5,"4 weeks":1,"6 weeks":1.5,"8 weeks":2,"Quarterly":3,"4 months":4,"5 months":5,
          "Biannual":6,"9 months":9,"Annual":12,"2 years":24,"3 years":36,"4 years":48,"5 years":60}
LEGACY = {"3 months":"Quarterly","6 months":"Biannual","12 months":"Annual","1 year":"Annual",
          "one-off":"One-off","1 month":"Quarterly","2 months":"Quarterly"}
# installing a barrier is a one-off job; what repeats is the inspection of it (Mitch, 2026-10-04)
BARRIER_INSTALL = {"Pre-Construction Barrier","Post-Construction Barrier"}
FOLLOWUP = "Barrier Follow-Up Inspection"
RECURRING = set(DEFAULT_INTERVAL)

# invoice lines with no usable item code, matched on the wording instead (Mitch, 2026-10-17)
RECLASS = [(re.compile(r"^commercial cockroach", re.I), "Cockroach Treatment"),
           (re.compile(r"^installation of trelona", re.I), "Trelona Baiting")]
# service families the interval rules touch. Barriers and Nemesis/Trelona are left alone.
FAMILY = {"General Pest Treatment":"CAS","Cockroach Treatment":"CAS","Cockroach & Ant Treatment":"CAS",
          "Ant Treatment":"CAS","Spider Treatment":"CAS","Termite Inspection":"TI","Rodent Treatment":"ROD"}

def snap_gap(months):
    return "Quarterly" if months <= 4.5 else "Biannual" if months <= 8.5 else "Annual"

def slug(s):
    s = unicodedata.normalize("NFKD", s or "").encode("ascii","ignore").decode()
    return re.sub(r"[^a-z0-9]+","-",s.lower()).strip("-") or "unknown"
def norm_iv(v):
    v = (v or "").strip()
    return LEGACY.get(v.lower(), LEGACY.get(v, v)) or None
def add_months(d, m):
    x = dt.date.fromisoformat(d); return (x + dt.timedelta(days=int(round(m*30.44)))).isoformat()
def nph(p):
    d = re.sub(r"\D","",p or "")
    if d.startswith("61") and len(d) >= 11: d = "0"+d[2:]
    return d if 8 <= len(d) <= 12 else ""
def pdate(s):
    for f in ("%d/%m/%Y","%Y-%m-%d","%d/%m/%y","%d %b %Y"):
        try: return dt.datetime.strptime((s or "").strip(), f).date().isoformat()
        except ValueError: pass
    return None

# ------------------------------------------------- address out of a line item
RE_ADDR = re.compile(r'\b(?:re|ref)\b[:.\s]+(.{3,80})', re.I)
STREETY = re.compile(r'\b(st|street|rd|road|ave|avenue|dr|drive|ln|lane|cres|crescent|ct|court|'
  r'pl|place|way|pde|parade|cl|close|tce|terrace|hwy|highway|blvd|bvd|boulevard|cct|circuit|'
  r'esp|esplanade|grove|pkwy|row|ridge|vista|vsta|view|rise|bay|beach|hill|park)\b', re.I)
WORKWORDS = re.compile(r'\b(supply|install|instyall|treat|treatment|drill|perimeter|slab|chemical|'
  r'collar|penetration|foam|reo|rep-band|protectacote|homeguard|greenzone|per\s*l/m|'
  r'sections?|edge|cuts?|joint|houses?\s*@|ea\b|\$)', re.I)
SUBURBS = r"(byron bay|ballina|lennox head|bangalow|brunswick heads|mullumbimby|ocean shores|" \
          r"alstonville|suffolk park|ewingsdale|possum creek|tumbulgam|skinners shoot|nsw|australia)"

def addr_from(desc):
    """Mitch writes 're: 43 Childe St'. He also writes 're. Supply and install...'. Only take addresses."""
    m = RE_ADDR.search(desc or "")
    if not m: return None
    a = re.split(r'[\n]|\s+\(', m.group(1).strip(" .-\n"))[0].strip()
    a = re.split(r'\.\s|\.$', a)[0].strip(" .,-")
    a = re.sub(r'\s{2,}.*$','',a).strip()
    if not (4 <= len(a) <= 60) or not re.search(r'[A-Za-z]', a): return None
    numlead = bool(re.match(r'^(unit\s+|apt\s+|shop\s+|lot\s+)?\d+[a-z]?\s*(/\s*\d+[a-z]?)?\s+\S', a, re.I))
    if WORKWORDS.search(a) and not numlead: return None
    if numlead or STREETY.search(a) or re.search(SUBURBS, a, re.I): return a
    return None

def pkey(a):
    """Street number + first 5 letters of the street name. Merges '58 Ruskin' with '58 Ruskin St, Byron Bay'."""
    s = (a or "").lower()
    s = re.sub(r"\d{1,2}[/-]\d{1,2}[/-]\d{2,4}.*$"," ",s)
    s = re.sub(r"\(.*?\)"," ",s); s = re.sub(SUBURBS," ",s)
    s = re.sub(r"\b(street|st|road|rd|drive|dr|avenue|ave|lane|ln|crescent|cres|court|ct|place|pl|"
               r"way|parade|pde|close|cl|terrace|tce|highway|hwy)\b"," ",s)
    s = re.sub(r"[^a-z0-9/ ]"," ",s); s = re.sub(r"\s+"," ",s).strip()
    m = re.match(r"^([0-9]+[a-z]?(?:/[0-9]+[a-z]?)?)\s+(.*)$", s)
    if m:
        w = re.sub(r"[^a-z]","",(m.group(2) or "").split(" ")[0])
        k = m.group(1).replace(" ","") + (w[:5] if w else "")
    else:
        k = "".join(x[:5] for x in [x for x in s.split(" ") if x][:2]) or "main"
    return re.sub(r"[^A-Za-z0-9_\-.~:@+]","-",k)

# Invoices typed with no item code still count when the wording is real work (found 2026-12-07: four
# post-construction jobs and a bed bug job were never reaching the Job Book).
UNCODED = [(re.compile(r"bed ?bug", re.I), "Bed Bug Treatment"),
           (re.compile(r"post[- ]construction", re.I), "Post-Construction Barrier"),
           (re.compile(r"pre[- ]construction", re.I), "Pre-Construction Barrier"),
           (re.compile(r"termite inspection", re.I), "Termite Inspection"),
           (re.compile(r"cockroach|general pest", re.I), "General Pest Treatment"),
           (re.compile(r"\brodent|\brats?\b|\bmice\b", re.I), "Rodent Treatment")]
NOT_WORK = re.compile(r"rounding|overpayment|bank details|discount|deposit|surcharge|late fee|credit", re.I)

STREET_END = r"(?:st|street|rd|road|ave|avenue|av|dr|drive|ln|lane|ct|court|cl|close|pde|parade|pl|place|cres|crescent|cct|circuit|way|tce|terrace|hwy|highway|blvd|boulevard|grove|gr|esp|esplanade|row|walk|view|rise|link|loop)"

def addr_parts(label):
    """(unit, street number, street word). A "Shop 8" or "Suite 2" in front is wording, not a different place."""
    s = re.sub(r"[.,]", " ", (label or "").lower())
    s = re.sub(r"\b(?:shop|suite)\s*\w+\b", " ", s)
    unit = ""
    m = re.search(r"\b(?:unit|apt|apartment|villa|townhouse)\s*(\w+)\b", s)
    if m:
        unit = m.group(1); s = s[:m.start()] + " " + s[m.end():]
    m = re.search(r"\b(\d+[a-z]?)\s*/\s*(\d+[a-z]?)\b", s)
    if m:
        unit = unit or m.group(1); s = s[:m.start()] + " " + m.group(2) + " " + s[m.end():]
    m = re.search(r"\b(\d+[a-z]?)(?:\s*-\s*\d+)?\s+([a-z']+(?:\s+[a-z']+){0,3})", s)
    if not m:
        return unit, "", ""
    name = []
    for w in m.group(2).split():
        if re.fullmatch(STREET_END, w) and name: break
        name.append(w)
    return unit, m.group(1), re.sub(r"[^a-z]", "", "".join(name))[:6]

def same_place(cid, label, props):
    """The client's existing property at this address, if there is exactly one."""
    want = addr_parts(label)
    if not want[1] or not want[2]: return None
    hits = [pid for pid, p in props.items() if p.get("c") == cid and addr_parts(p.get("l")) == want]
    return hits[0] if len(hits) == 1 else None

# ------------------------------------------------- a yearly check after a termite treatment (Mitch, 2026-12-07)
# Also imported by ~/Dashboard/followups/build.py, so the Follow-ups page and the Job Book work off the same dates.
TREATED = {"Post-Construction Barrier", "Termite Treatment"}
AFTER_TREATMENT = "after termite treatment"

def is_yearly(d):
    """A reminder that already brings him back within a year: a termite inspection, or a short barrier follow-up."""
    if d["s"] == "Termite Inspection": return True
    m = MONTHS.get(norm_iv(d.get("iv")))
    return d["s"] == FOLLOWUP and bool(m) and m <= 12

def place_key(pid, props):
    """One house can sit under two property ids, so go by client, unit, number and street."""
    p = props.get(pid, {})
    unit, num, street = addr_parts(p.get("l"))
    return (p.get("c"), unit, num, street) if num and street else (p.get("c"), pid)

def suburb_of(pid, props, clients):
    p = props.get(pid, {})
    m = re.search(SUBURBS, p.get("l") or "", re.I)
    if m and m.group(1).lower() not in ("nsw", "australia"): return m.group(1).lower()
    a = clients.get(p.get("c"), {}).get("a") or ["", ""]
    return a[1].strip().lower() if len(a) > 1 and addr_parts(a[0]) == addr_parts(p.get("l")) else ""

def treated_places(due, props, jobs):
    """{place: {"pid": property of the latest treatment, "last": its date}}. Pre-construction is not in here."""
    hits = [(pid, j.get("d")) for pid, js in jobs.items() for j in js if any(x["s"] in TREATED for x in j["s"])]
    hits += [(d["p"], d.get("ld")) for d in due if d["s"] == FOLLOWUP and d.get("bt") == "post"]
    out = {}
    for pid, when in hits:
        if not when or pid not in props: continue
        k = place_key(pid, props)
        if k not in out or (when, pid) > (out[k]["last"], out[k]["pid"]): out[k] = {"pid": pid, "last": when}
    return out

def yearly_choice(pid, props, clients, rules, conf):
    """(interval, src, not before). Interval None = he wants no repeat. A client-confirmed one beats his named list,
    which beats the interval on the client."""
    cid = props.get(pid, {}).get("c")
    c = clients.get(cid, {})
    words = {k.lower(): k for k in MONTHS}
    iv, src, floor = "Annual", AFTER_TREATMENT, None
    own = (norm_iv(c.get("iv")) or "").lower()
    if own in ("one-off", "no follow-up"): iv = None
    elif own in words: iv = words[own]
    for rule in rules:
        if not isinstance(rule, dict) or not ("client" in rule or "cid" in rule): continue
        if "TI" not in set(rule.get("fam") or ["CAS", "TI", "ROD"]): continue
        if rule.get("cid"):
            if rule["cid"] != cid: continue
        elif rule["client"].lower() not in c.get("n", "").lower(): continue
        if rule.get("prop") and rule["prop"].lower() not in props.get(pid, {}).get("l", "").lower(): continue
        iv, src, floor = words.get(str(rule["iv"]).lower()), "your list", rule.get("from")
    said = conf.get(pid + "|Termite Inspection")
    if said: iv, src, floor = words.get(str(said["iv"]).lower()), "client confirmed " + said["on"], None
    return iv, src, floor

def yearly_after_treatment(due, props, jobs, clients, rules, conf):
    """The Termite Inspection lines to ADD for treated places that have no yearly line. Safe to run again and again:
    the only existing lines it touches are ones it made, moved on when the place has been treated since."""
    by_place, elsewhere = defaultdict(list), defaultdict(list)
    for d in due:
        if d["p"] not in props: continue
        by_place[place_key(d["p"], props)].append(d)
        a = addr_parts(props[d["p"]].get("l"))
        if is_yearly(d) and d.get("ld") and a[1] and a[2]:
            elsewhere[a].append((d["ld"], suburb_of(d["p"], props, clients)))
    has_one = {props[d["p"]]["c"] for d in due if d["p"] in props and is_yearly(d)}
    same_town = lambda x, y: not x or not y or x == y
    new = {}
    for key, t in sorted(treated_places(due, props, jobs).items(), key=lambda kv: (kv[1]["last"], kv[1]["pid"])):
        pid, last = t["pid"], t["last"]
        rows = by_place.get(key, [])
        mine = [d for d in rows if d.get("src") == AFTER_TREATMENT]
        if mine:
            for d in mine:
                if last > (d.get("ld") or ""): d["ld"], d["nd"] = last, add_months(last, MONTHS[d["iv"]])
            continue
        if any(is_yearly(d) for d in rows): continue
        label = props[pid].get("l") or ""
        if label in ("", "(address unknown)") and props[pid]["c"] in has_one: continue   # likely the same house
        a, town = addr_parts(label), suburb_of(pid, props, clients)
        real = bool(a[1] and a[2])
        # same address under another contact name (or a new owner) already checked since the treatment
        if real and any(ld >= last and same_town(town, s) for ld, s in elsewhere.get(a, [])): continue
        iv, src, floor = yearly_choice(pid, props, clients, rules, conf)
        if not iv: continue
        nd = add_months(last, MONTHS[iv])
        if floor and nd < floor: nd = floor
        # one line per house: a later treatment at the same address replaces an earlier one under another name
        k = (a, town) if real else key
        new[k] = {"p": pid, "s": "Termite Inspection", "ld": last, "iv": iv, "nd": nd, "src": src}
    return list(new.values())

def newest(pattern):
    hits = glob.glob(os.path.join(DOWN, pattern))
    return max(hits, key=os.path.getmtime) if hits else None

def load(name):
    p = os.path.join(DATA, name + ".json")
    return json.load(open(p)) if os.path.exists(p) else None

# also local only: has a client name and a property id in it, and the website would serve it from /tools/
LOCAL_ONLY = ["tools/confirmed_intervals.json", "tools/client_intervals.json", "tools/client_names.json"]
PRIVATE_GLOBS = ["jobbook-data/clients_*.json", "jobbook-data/properties_*.json", "jobbook-data/jobs_*.json",
                 "jobbook-data/due_*.json", "jobbook-data/replies_*.json", "jobbook-data/review_asks.json",
                 *LOCAL_ONLY]

def _git(*a):
    import subprocess
    return subprocess.run(["git", "-C", REPO, *a], capture_output=True, text=True)

def in_history():
    """How many commits (all branches) still hold a customer file. The repo is public, so those copies are
    downloadable from the old commits however the files are treated from now on. None = can't tell / no git."""
    try:
        if _git("rev-parse", "--is-inside-work-tree").stdout.strip() != "true": return None
        commits = _git("log", "--all", "--format=%h", "--", *PRIVATE_GLOBS).stdout.split()
    except OSError:
        return None
    return len(commits)

def private_guard():
    """The website repo is public. Say so if a customer file could still be committed:
    a file git already tracks (needs git rm --cached) or one .gitignore doesn't cover."""
    try:
        if _git("rev-parse", "--is-inside-work-tree").stdout.strip() != "true": return []
    except OSError:
        return []                                   # no git on this machine, nothing to check
    rel = [f"jobbook-data/{f}" for f in sorted(os.listdir(DATA)) if PRIVATE_FILE.match(f)]
    rel += [p for p in LOCAL_ONLY if os.path.exists(os.path.join(REPO, p))]
    if not rel: return []
    tracked = set(_git("ls-files", "--", *rel).stdout.split())
    problems = []
    if tracked:
        # --ignore-unmatch: plain git rm stops with "pathspec did not match" (and removes nothing) as soon as
        # one pattern has no tracked file, e.g. when only review_asks.json is tracked
        problems.append(f"{len(tracked)} customer files are still tracked by git, so a commit would publish any change to them. "
                        "Not yet: the database must hold the data first, or the Job Book and Service Records (both read it now) go blank "
                        "once the files are off the site. Order: 09_jobbook_files.sql in Supabase, Upload from this Mac, "
                        "check both pages show clients on this Mac, then run\n"
                        f"       git -C {REPO} rm --cached -q --ignore-unmatch -- " + " ".join(f"'{g}'" for g in PRIVATE_GLOBS)
                        + "\n       then commit and push. The new pages and the file removal go out in that one push (reload the phone pages afterwards).")
    loose = [r for r in rel if r not in tracked and _git("check-ignore", "-q", "--no-index", r).returncode != 0]
    if loose:
        problems.append(f"{len(loose)} customer files are NOT covered by .gitignore (first: {loose[0]}). Check {os.path.join(REPO, '.gitignore')}")
    return problems

def main():
    # optional: refresh_jobbook.py <invoices.csv> [contacts.csv] to add a one-off invoice that isn't in the last export yet
    inv_csv = sys.argv[1] if len(sys.argv) > 1 else newest("SalesInvoices_*.csv")
    con_csv = sys.argv[2] if len(sys.argv) > 2 else newest("Contacts*.csv")
    if not inv_csv:
        sys.exit("No SalesInvoices_*.csv in ~/Downloads. In Xero: Invoices -> Search (set a date range\n"
                 "so it's under 500) -> Export.")
    print(f"invoices : {os.path.basename(inv_csv)}")
    print(f"contacts : {os.path.basename(con_csv) if con_csv else '(none - phones/emails not refreshed)'}")

    settings = load("settings") or {}
    manifest = settings.get("manifest", {})
    # invoices Mitch has said to leave out of the Job Book (construction jobs): tools/skip_invoices.json, {"INV-1234": "why"}
    skip_path = os.path.join(HERE_TOOLS, "skip_invoices.json")
    SKIP_INV = set(json.load(open(skip_path))) if os.path.exists(skip_path) else set()

    alias_path = os.path.join(HERE_TOOLS, "property_aliases.json")
    ALIAS = json.load(open(alias_path)) if os.path.exists(alias_path) else {}

    clients, props, jobs, due = {}, {}, defaultdict(list), []
    for i in range(manifest.get("clients",0)):  clients.update((load(f"clients_{i}")  or {}).get("rows",{}))
    for i in range(manifest.get("properties",0)): props.update((load(f"properties_{i}") or {}).get("rows",{}))
    for i in range(manifest.get("jobs",0)):
        for pid, js in (load(f"jobs_{i}") or {}).get("rows",{}).items(): jobs[pid] += js
    for i in range(manifest.get("due",0)):      due += (load(f"due_{i}") or {}).get("rows",[])
    replies = {}
    for i in range(manifest.get("replies",0)):  replies.update((load(f"replies_{i}") or {}).get("rows",{}))
    before = (len(clients), len(props), sum(len(v) for v in jobs.values()))
    seen_inv = {j["i"] for v in jobs.values() for j in v if j.get("i")}

    # ---- group the export's line rows into invoices
    rows = list(csv.DictReader(open(inv_csv, encoding="utf-8-sig")))
    bundle = defaultdict(lambda: {"lines":[]})
    for r in rows:
        n = (r.get("InvoiceNumber") or "").strip()
        if not n: continue
        b = bundle[n]
        b.setdefault("date", pdate(r.get("InvoiceDate")))
        b.setdefault("contact", (r.get("ContactName") or "").strip())
        b.setdefault("status", (r.get("Status") or "").strip())
        b.setdefault("total", r.get("Total"))
        b.setdefault("sa", [(r.get("SAAddressLine1") or "").strip(), (r.get("SACity") or "").strip(),
                            (r.get("SARegion") or "").strip(), (r.get("SAPostalCode") or "").strip()])
        b["lines"].append({"code": (r.get("InventoryItemCode") or "").strip(),
                           "desc": (r.get("Description") or "").strip(),
                           "amt":  (r.get("LineAmount") or "").strip()})

    added_c = added_p = added_j = 0
    new_cids = []                                # clients created by this run, listed at the end so Mitch can set their interval
    newdue = []
    for n, v in sorted(bundle.items(), key=lambda kv: kv[1].get("date") or ""):
        if not v.get("date") or n in seen_inv or n in SKIP_INV: continue
        if n.upper().startswith("CN-"): continue                               # a credit note is not a job
        if v.get("status", "").lower() in ("voided", "deleted"): continue      # voided in Xero = the job never happened
        name = v["contact"]
        if not name: continue
        cid = slug(name)
        if cid not in clients:
            src = [x for x in v["sa"] if x]
            clients[cid] = {"n":name,"e":"","p":"","g":"active",
                            "a":[src[0] if src else "", src[1] if len(src)>1 else "",
                                 src[2] if len(src)>2 else "", src[3] if len(src)>3 else ""],
                            "iv":"","ic":0}
            added_c += 1
            new_cids.append(cid)
        clients[cid]["ic"] = clients[cid].get("ic",0) + 1

        svcs, marker = [], None
        for l in v["lines"]:
            a = addr_from(l["desc"])
            if a and not marker: marker = a
            if l["code"] in NON_SERVICE: continue
            svcs.append({"s": SERVICE.get(l["code"], "Other"), "d": l["desc"][:110]})
        if not svcs:
            for l in v["lines"]:
                try: amt = float(l["amt"] or 0)
                except ValueError: amt = 0
                if l["code"] or amt <= 0 or NOT_WORK.search((l["desc"] or "")[:30]): continue
                kind = next((name_ for rx, name_ in UNCODED if rx.search(l["desc"] or "")), "Other")
                svcs.append({"s": kind, "d": l["desc"][:110]})
        if not svcs: continue

        base = clients[cid]
        label = marker or (base["a"][0] if base["a"][0] else "")
        pid = cid + "::" + (pkey(label) if label else "main")
        pid = ALIAS.get(pid, pid)
        if pid not in props and label:
            pid = same_place(cid, label, props) or pid
        if pid not in props:
            props[pid] = {"c":cid, "l":label or "(address unknown)", "n":0}
            added_p += 1
        props[pid]["n"] = props[pid].get("n",0) + 1
        jobs[pid].insert(0, {"i":n, "d":v["date"], "t":v["total"], "s":svcs})
        added_j += 1

        for s in {x["s"] for x in svcs}:
            if s in BARRIER_INSTALL:
                # the install is one-off; book its inspection instead (Mitch, 2026-10-04)
                newdue.append({"p":pid, "s":FOLLOWUP, "ld":v["date"],
                               "iv":DEFAULT_INTERVAL[FOLLOWUP],
                               "nd":add_months(v["date"], MONTHS[DEFAULT_INTERVAL[FOLLOWUP]]),
                               "src":"after a barrier install",
                               "bt":"pre" if s == "Pre-Construction Barrier" else "post"})
            elif s in RECURRING:
                iv = norm_iv(clients[cid].get("iv")) or DEFAULT_INTERVAL[s]
                newdue.append({"p":pid, "s":s, "ld":v["date"], "iv":iv,
                               "nd":add_months(v["date"], MONTHS[iv]) if MONTHS.get(iv) else None,
                               "src":"default for this service"})

    # Lines with no item code that the wording gives away (commercial cockroach, Trelona installs)
    reclassed = 0
    for pid, js in jobs.items():
        for j in js:
            for sv in j["s"]:
                if sv["s"] != "Other": continue
                for rx, name in RECLASS:
                    if rx.search(sv["d"] or ""):
                        sv["s"] = name; reclassed += 1
                        if name in RECURRING and j.get("d"):
                            iv = DEFAULT_INTERVAL[name]
                            newdue.append({"p":pid, "s":name, "ld":j["d"], "iv":iv,
                                           "nd":add_months(j["d"], MONTHS[iv]), "src":"default for this service"})
                        break

    # Installing a barrier is a one-off. What repeats is the inspection of it.
    # Any barrier-install row (old seed data included) becomes a follow-up inspection.
    converted = 0
    rewritten = []
    for d in due:
        if d["s"] in BARRIER_INSTALL:
            converted += 1
            rewritten.append({"p":d["p"], "s":FOLLOWUP, "ld":d.get("ld"),
                              "iv":DEFAULT_INTERVAL[FOLLOWUP],
                              "nd":add_months(d["ld"], MONTHS[DEFAULT_INTERVAL[FOLLOWUP]]) if d.get("ld") else None,
                              "src":"after a barrier install",
                              "bt":"pre" if d["s"] == "Pre-Construction Barrier" else "post"})
        else:
            rewritten.append(d)
    due = rewritten

    # Anything still without a repeat gets the default for its service (Mitch's six answers).
    # Flagged as a default so the app can show it as one he can change.
    defaulted = 0
    for d in due:
        if not d.get("nd") and d.get("ld") and d["s"] in DEFAULT_INTERVAL:
            iv = DEFAULT_INTERVAL[d["s"]]
            d["iv"], d["nd"], d["src"] = iv, add_months(d["ld"], MONTHS[iv]), "default for this service"
            defaulted += 1

    # newest job per property+service wins
    merged = {}
    for d in due + newdue:
        k = (d["p"], d["s"])
        if k not in merged or (d.get("ld") or "") > (merged[k].get("ld") or ""): merged[k] = d
    due = list(merged.values())

    # ---- how often each repeat comes back (Mitch, 2026-10-17)
    # CAS and TI are 12 months unless he has said otherwise: tools/client_intervals.json (below), a client-confirmed
    # interval, or a change he makes in the app. No guessing from visit history (it set Sam Boyd to quarterly off two jobs).
    # Rodent keeps its own quarterly default. Barriers and Nemesis/Trelona are not touched.
    flat = 0
    for d in due:
        fam = FAMILY.get(d["s"])
        if fam not in ("CAS", "TI") or not d.get("ld"): continue
        if str(d.get("src","")).startswith("client confirmed") or d.get("src") == AFTER_TREATMENT: continue
        d["iv"], d["nd"], d["src"] = "Annual", add_months(d["ld"], MONTHS["Annual"]), "12 month default"; flat += 1
    ovr_path = os.path.join(HERE_TOOLS, "client_intervals.json")
    ovr = json.load(open(ovr_path)) if os.path.exists(ovr_path) else []
    named = 0
    for rule in ovr:
        if not isinstance(rule, dict) or not ("client" in rule or "cid" in rule): continue
        fams = set(rule.get("fam") or ["CAS", "TI", "ROD"])
        hit = 0
        for d in due:
            fam = FAMILY.get(d["s"])
            if fam not in fams or not d.get("ld"): continue
            cid_ = props.get(d["p"], {}).get("c")
            c = clients.get(cid_, {})
            # "cid" is an exact client id (used for new contacts, can't catch a similarly named client);
            # "client" is a name fragment (the original list)
            if rule.get("cid"):
                if rule["cid"] != cid_: continue
            elif rule["client"].lower() not in c.get("n", "").lower(): continue
            if rule.get("prop") and rule["prop"].lower() not in props[d["p"]].get("l", "").lower(): continue
            nd = add_months(d["ld"], MONTHS[rule["iv"]])
            # optional "from": the first one is never earlier than that date (Mitch 2026-11-11).
            # Once a job is done on or after it, last done + the interval is later, so the rule steps aside by itself.
            if rule.get("from") and nd < rule["from"]: nd = rule["from"]
            d["iv"], d["nd"], d["src"] = rule["iv"], nd, "your list"
            hit += 1
        named += hit
        if not hit: print(f"  NO MATCH for client rule: {rule}")
    print(f"  intervals: {flat} CAS/TI on 12 months, {named} from your named list")

    # barrier follow-ups: say whether the barrier was pre or post construction
    for d in due:
        if d["s"] != FOLLOWUP or d.get("bt"): continue
        bj = [j for j in jobs.get(d["p"], []) if any(x["s"] in BARRIER_INSTALL for x in j["s"])]
        near = [j for j in bj if j.get("d") == d.get("ld")] or [j for j in bj if (j.get("d") or "") <= (d.get("ld") or "9")]
        if near:
            near.sort(key=lambda j: j.get("d") or "", reverse=True)
            names = {x["s"] for x in near[0]["s"]}
            d["bt"] = "pre" if "Pre-Construction Barrier" in names and "Post-Construction Barrier" not in names else "post"

    # post-construction barriers come back every 5 years (Mitch, 2026-10-17). Pre-con keeps its 6 month check.
    # Only rows the script set itself; a client-confirmed or hand-picked date is never touched here.
    post5 = 0
    for d in due:
        if d["s"] == FOLLOWUP and d.get("bt") == "post" and d.get("src") == "after a barrier install" and d.get("ld"):
            d["iv"], d["nd"] = "5 years", add_months(d["ld"], MONTHS["5 years"]); post5 += 1
    print(f"  post-construction barriers set to 5 years: {post5}")

    # Intervals the client confirmed with Mitch beat every default (tools/confirmed_intervals.json)
    conf = json.load(open(os.path.join(HERE_TOOLS, "confirmed_intervals.json"))) \
        if os.path.exists(os.path.join(HERE_TOOLS, "confirmed_intervals.json")) else {}
    for d in due:
        c = conf.get(d["p"] + "|" + d["s"])
        if c and d.get("ld") and MONTHS.get(c["iv"]):
            d["iv"], d["nd"] = c["iv"], add_months(d["ld"], MONTHS[c["iv"]])
            d["src"] = "client confirmed " + c["on"]

    # a post-construction barrier or termite treatment also gets a yearly check (Mitch, 2026-12-07)
    after_treat = yearly_after_treatment(due, props, jobs, clients, ovr, conf)
    due += after_treat
    print(f"  yearly termite checks added after treatments: {len(after_treat)}")

    # ---- fill in phone / email / address from the contacts export
    filled = 0
    if con_csv:
        by_slug, by_em = {}, {}
        for r in csv.DictReader(open(con_csv, encoding="utf-8-sig")):
            nm = (r.get("*ContactName") or r.get("ContactName") or "").strip()
            fn = (r.get("FirstName") or "").strip().split(" ")[0].strip(".,")
            rec = {"f": fn if len(fn) > 1 else "",
                   "m": nph(r.get("MobileNumber") or ""),
                   "p": nph(r.get("MobileNumber") or r.get("PhoneNumber") or ""),
                   "e": (r.get("EmailAddress") or "").strip(),
                   "a": [(r.get("SAAddressLine1") or r.get("POAddressLine1") or "").strip(),
                         (r.get("SACity") or r.get("POCity") or "").strip().title(),
                         (r.get("SARegion") or r.get("PORegion") or "").strip(),
                         (r.get("SAPostalCode") or r.get("POPostalCode") or "").strip()]}
            if nm: by_slug[slug(nm)] = rec
            if rec["e"]: by_em.setdefault(rec["e"].lower(), rec)
        for cid, c in clients.items():
            r = by_slug.get(cid) or (by_em.get(c["e"].lower()) if c.get("e") else None)
            if not r: continue
            if r.get("f"): c["f"] = r["f"]          # the contact's first name in Xero, used for businesses
            if r["p"] and not c.get("p"): c["p"] = r["p"]; filled += 1
            elif r.get("m") and re.match(r"^04\d{8}$", r["m"]) and not re.match(r"^04\d{8}$", c.get("p","")):
                c["p"] = r["m"]; filled += 1        # Xero has a mobile and we only had a landline: texts need the mobile
            if r["e"] and not c.get("e"): c["e"] = r["e"]
            if r["a"][0] and not (c.get("a") or [""])[0]: c["a"] = r["a"]

    # first names Mitch has given for businesses (tools/client_names.json) beat what Xero has
    names_path = os.path.join(HERE_TOOLS, "client_names.json")
    if os.path.exists(names_path):
        for cid, nm in json.load(open(names_path)).items():
            if cid in clients and not cid.startswith("_") and nm: clients[cid]["f"] = nm

    # ---- rewrite the data files
    def chunk(obj, n, name, islist=False):
        items = list(enumerate(obj)) if islist else list(obj.items())
        cnt = 0
        for i in range(0, max(len(items),1), n):
            part = items[i:i+n]
            body = {"rows": [v for _, v in part]} if islist else {"rows": dict(part)}
            json.dump(body, open(os.path.join(DATA, f"{name}_{cnt}.json"), "w"), separators=(",",":"))
            cnt += 1
        for stale in glob.glob(os.path.join(DATA, f"{name}_*.json")):
            if int(re.search(r"_(\d+)\.json$", stale).group(1)) >= cnt: os.remove(stale)
        return cnt

    man = {"clients": chunk(clients,300,"clients"),
           "properties": chunk(props,400,"properties"),
           "jobs": chunk({k:sorted(v,key=lambda j:j.get("d") or "",reverse=True) for k,v in jobs.items()},220,"jobs"),
           "due": chunk(due,400,"due",islist=True),
           "replies": chunk(replies,140,"replies") if replies else 0}
    last = max((j["d"] for v in jobs.values() for j in v if j.get("d")), default=None)
    settings["manifest"] = man
    settings["seedDataEnds"] = last
    settings["refreshedOn"] = TODAY.isoformat()
    settings["sections"] = SECTION
    settings["defaultIntervals"] = DEFAULT_INTERVAL
    json.dump(settings, open(os.path.join(DATA,"settings.json"),"w"), separators=(",",":"))
    json.dump({"lastSyncedDate": last, "note": "refreshed from a Xero export",
               "made": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")},
              open(os.path.join(DATA,"sync.json"),"w"))

    live = [d for d in due if d.get("nd")]
    od = [d for d in live if d["nd"] < TODAY.isoformat()]
    age = lambda d: (TODAY - dt.date.fromisoformat(d["nd"])).days
    print(f"\n  new clients    {added_c:5}   (now {len(clients)}, was {before[0]})")
    print(f"  new properties {added_p:5}   (now {len(props)}, was {before[1]})")
    print(f"  new jobs       {added_j:5}   (now {before[2]+added_j}, was {before[2]})")
    print(f"  phones filled  {filled:5}")
    print(f"  barrier installs turned into follow-up inspections: {converted}")
    print(f"  blanks filled with your service defaults:            {defaulted}")
    print(f"  last job now   {last}")
    print(f"\n  ring today (<=3mo over) {sum(1 for d in od if age(d)<=92):5}")
    print(f"  well overdue            {sum(1 for d in od if 92<age(d)<=730):5}")
    print(f"  old barriers (2yr+)     {sum(1 for d in od if age(d)>730):5}")
    print(f"  needs an interval       {sum(1 for d in due if not d.get('nd')):5}")
    print(f"\n  files written to {DATA}")

    # ---- new contacts: one line per client created by this run, so Mitch can give each a repeat time
    if new_cids:
        print(f"\n  NEW CONTACTS ({len(new_cids)}). Ask Mitch each one's repeat time. Blank = the default shown.")
        for cid in new_cids:
            c = clients[cid]
            pids = [p for p, pr in props.items() if pr.get("c") == cid]
            where = "; ".join(sorted({props[p]["l"] for p in pids}))[:60]
            svc = sorted({sv["s"] for p in pids for j in jobs.get(p, []) for sv in j["s"]})
            reps = sorted({f"{d['s']} {d.get('iv') or '?'}" for d in due if d["p"] in pids})
            has = ("phone " if re.match(r"^0\d{8,9}$", c.get("p","")) else "NO PHONE ") + ("email" if c.get("e") else "NO EMAIL")
            print(f"   {cid}\n      {c['n']} | {where or '(address unknown)'} | {has}")
            print(f"      did: {', '.join(svc) or '-'}")
            print(f"      repeats: {', '.join(reps) or 'none (one-off)'}")

def finish():
    """Last thing printed, so it is the last thing Mitch reads."""
    print("  The customer files are gitignored, so new copies stay on this Mac. That does NOT undo what is already out there.")
    bad = private_guard()
    if bad:
        print("\n  !! CUSTOMER DATA COULD GO PUBLIC. Fix this before any commit:")
        for b in bad: print("     -", b)
    n = in_history()
    if n:
        print(f"\n  !! OLD COPIES ARE STILL PUBLIC. {n} commits in the website repo (github.com/lighthousepestmitch/lighthouse-inspection) still hold")
        print("     the client list, phone numbers, emails, addresses and reply texts. Anyone can fetch them from those old")
        print("     commits (raw.githubusercontent.com/<commit>/jobbook-data/clients_0.json) or by cloning the repo.")
        print("     Taking the files off the live site does not remove them from history. Pick one:")
        print("       1. Purge them from history: git filter-repo --invert-paths with a --path-glob for each pattern in .gitignore, then a force-push (you run it).")
        print("       2. Make the repo private (GitHub Pages on a private repo needs a paid plan).")
        print("       3. Move the website to a fresh repo that never had the files, and retire this one.")
    print("\n  Next step:")
    print("  Now open http://127.0.0.1:8942/jobbook.html on this Mac and tap Upload from this Mac.")
    print("  (Needs the local server:  python3 -m http.server 8942 --bind 127.0.0.1 --directory ~/lighthouse-inspection)")
    print("  settings.json, sync.json and services.json carry no customer data (services.json has addresses, proposal")
    print("  numbers and regos cut out, and the build refuses to write it if a street address is left), so they go out with a")
    print("  normal commit and  git -C ~/lighthouse-inspection push")

if __name__ == "__main__":
    main()
    import build_service_lists; build_service_lists.main()
    finish()
